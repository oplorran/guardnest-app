'use strict';

/**
 * Admin do BLAST via Resend (domínios novos em aquecimento).
 * Paralelo ao blast do AC — reusa a MESMA copy EN/ES (admin-blast) e respeita:
 *   - teto GLOBAL (blast-guard.budgetFor)   -> não estoura o limite diário somado
 *   - freq-cap GLOBAL (email_dispatch_log)  -> ninguém recebe AC + Resend no mesmo dia
 *   - higiene (email_validation.sendable)   -> só e-mails válidos
 *   - blocklist global + supressões Resend   -> protege a reputação nova
 *   - teto POR domínio (warmup)              -> dentro do resend-blast.sendBlast
 */

const express = require('express');
const router = express.Router();
const pool = require('../database');
const { authenticateToken } = require('../middleware');
const guard = require('../services/blast-guard');
const rb = require('../services/resend-blast');
const adminBlast = require('./admin-blast');

const SUBJECTS = adminBlast.SUBJECTS || { en: {}, es: {} };
const buildEmailHtml = adminBlast.buildEmailHtml || (() => '<p>%EMAIL%</p>');

// Estado do runner (um por idioma), no mesmo espírito do blast do AC.
const st = {
    en: emptyStatus('en'),
    es: emptyStatus('es'),
};
function emptyStatus(language) {
    return {
        running: false, language, emailNum: 1, total: 0, processed: 0,
        success: 0, failed: 0, skipped: 0, errors: [],
        startedAt: null, finishedAt: null, lastUpdate: null, batchId: null,
    };
}

// Variantes de idioma aceitas na coluna funnel_language.
function langVariants(language) {
    if (language === 'en') return ['en', 'en-US', 'en-us', 'english', ''];
    if (language === 'es') return ['es', 'es-ES', 'es-es', 'spanish', 'espanol'];
    return [language];
}

// Audiência para o Resend: não-compradores, não capados, não suprimidos,
// não bloqueados, que ainda não receberam ESTE caminho de blast.
//
// IMPORTANTE (domínios novos em aquecimento): aqui exigimos VALIDAÇÃO POSITIVA
// (email_validation.sendable = true). Diferente do hygieneClause global — que
// deixa e-mails ainda-não-validados passarem — na base fria recuperada do AC a
// maioria não foi validada, e enviar pra ela queima a reputação nova. Só sai
// e-mail que o MillionVerifier confirmou como enviável.
//
// `estrito` aperta mais um grau: exige status `valid`, deixando de fora
// catch-all e unknown. Vale enquanto nenhum domínio terminou o aquecimento —
// nos novos, o unknown dá 5,8% de bounce contra 0,8% do valid.
//
// ─────────────────────────────────────────────────────────────────────────────
// ORDEM E TETO DE IDADE: o que decide a abertura é a IDADE DO LEAD.
//
// Medido nos envios reais deste caminho, cortando só por idade no momento do
// disparo: 0-7 dias abre 44,0%, 7-15 abre 27,9%, 15-30 abre 16,8%, 30-45 abre
// 12,5%, 45-90 despenca pra 3,7% e acima de 90 fica em 2,6%. É o MESMO domínio,
// na mesma semana, com 99% de entrega, bounce de 0,3-1,5% e ZERO reclamação de
// spam — reputação não explica 44% contra 2,6%, quem explica é há quanto tempo
// a pessoa entrou. A receita conta a mesma história: 79,6% de tudo que o e-mail
// fatura vem de lead com menos de 7 dias.
//
// Antes esta consulta não tinha ORDER BY nenhum, então a ordem ficava por conta
// do plano do banco. Na prática o disparo foi comendo a base do mais novo pro
// mais velho: 14 dias de idade média em 29/ago (35,7% de abertura), 33 em
// 31/ago (21,6%), 44 em 1/set (2,7%), 103 em 3/set (0,9%). Isso travou o
// aquecimento num laço que se morde — a rampa sobe o teto, o teto obriga a
// cavar mais fundo, o lead velho não abre, a rampa lê "abertura 1,9%" e devolve
// o domínio pro piso de 50/dia (foi o que aconteceu com o myperfil, dia 4->0).
//
// Ordenando do mais novo pro mais velho, o teto de warmup passa a ser gasto
// sempre no lead que rende — e a rampa mede abertura de um público comparável
// em vez de um que envelhece a cada passo.
const MAX_LEAD_AGE_DAYS = parseInt(process.env.RESEND_BLAST_MAX_LEAD_AGE_DAYS || '45', 10);
async function getAudience(language, limit, { estrito = false } = {}) {
    const variants = langVariants(language);
    const ph = variants.map((_, i) => `$${i + 1}`).join(', ');
    const lim = Number.isFinite(+limit) && +limit > 0 ? `LIMIT ${Math.min(+limit, 200000)}` : '';
    const higiene = estrito
        ? `EXISTS (SELECT 1 FROM email_validation ev WHERE ev.email = p.email AND ev.status = 'valid')`
        : `EXISTS (SELECT 1 FROM email_validation ev WHERE ev.email = p.email AND ev.sendable = true)`;
    // Teto de idade: 0 desliga o corte (volta a considerar a base inteira, mas
    // ainda do mais novo pro mais velho). O default de 45 dias é o precipício
    // medido — depois dele a abertura cai pra 3,7% e não volta.
    const corteIdade = MAX_LEAD_AGE_DAYS > 0
        ? `AND l.created_at > NOW() - INTERVAL '${MAX_LEAD_AGE_DAYS} days'`
        : '';
    const sql = `
        WITH pool AS (
            SELECT LOWER(l.email) AS email, MAX(l.created_at) AS entrou
            FROM leads l
            WHERE l.email IS NOT NULL AND l.email <> '' AND l.funnel_language IN (${ph})
              ${corteIdade}
            GROUP BY 1
        )
        SELECT p.email
        FROM pool p
        WHERE NOT EXISTS (SELECT 1 FROM transactions t WHERE LOWER(t.email) = p.email AND t.status = 'approved')
          AND NOT EXISTS (SELECT 1 FROM resend_suppressions s WHERE s.email = p.email)
          AND ${higiene}
          AND ${guard.globalBlockClause('p.email')}
          AND ${guard.freqCapClause('p.email')}
        ORDER BY p.entrou DESC
        ${lim}`;
    const r = await pool.queryRetry(sql, variants);
    return r.rows.map((x) => x.email);
}

// Enquanto NENHUM domínio ativo terminou o aquecimento, a audiência inteira sai
// no modo rigoroso. Quando um domínio amadurecer, o pool volta a incluir
// catch-all/unknown e o sendBlast roteia esses só pelo maduro.
async function modoEstrito() {
    const doms = await rb.listDomains().catch(() => []);
    return !doms.some((d) => d.active && d.maturo && d.remaining_today > 0);
}

const TZ = process.env.APP_TZ || 'America/Sao_Paulo';
const EMAIL_RE = '([a-z0-9._%+-]+@[a-z0-9.-]+)';
const APPROVED_TX = `lower(status) IN ('approved','paid','completed')`;
const TX_VAL = `coalesce(NULLIF(regexp_replace(value,'[^0-9.]','','g'),'')::numeric,0)`;

// Visibilidade completa: quem recebeu, entrega/abertura/bounce por dia, compras
// atribuídas (comprou até 7d depois de receber), destinatários recentes e a
// projeção de volume dos próximos dias (warmup).
router.get('/api/admin/resend-blast/insights', authenticateToken, async (_req, res) => {
    try {
        const pd = await pool.query(`SELECT from_email FROM resend_blast_domains`).catch(() => ({ rows: [] }));
        const domainEmails = pd.rows.map((r) => r.from_email);
        const domArr = domainEmails.length ? domainEmails : ['__none__'];

        // 1) Enviados por dia (dispatch log)
        const sent = await pool.queryRetry(`
            SELECT (sent_at AT TIME ZONE $1)::date::text AS day, count(*)::int AS sent
            FROM email_dispatch_log
            WHERE category='blast_resend' AND status='sent' AND sent_at >= now() - interval '15 days'
            GROUP BY 1`, [TZ]).then((r) => r.rows).catch(() => []);

        // 2) Engajamento por dia (resend_events dos domínios do pool)
        const eng = await pool.queryRetry(`
            SELECT (created_at AT TIME ZONE $1)::date::text AS day,
                   count(*) FILTER (WHERE event_type='email.delivered')::int AS delivered,
                   count(*) FILTER (WHERE event_type='email.opened')::int AS opened,
                   count(*) FILTER (WHERE event_type='email.bounced')::int AS bounced,
                   count(*) FILTER (WHERE event_type='email.complained')::int AS complained
            FROM resend_events
            WHERE created_at >= now() - interval '15 days'
              AND substring(lower(raw->'data'->>'from') from '${EMAIL_RE}') = ANY($2::text[])
            GROUP BY 1`, [TZ, domArr]).then((r) => r.rows).catch(() => []);

        // 3) Compras atribuídas por dia de ENVIO (comprou até 7d depois de receber)
        const conv = await pool.queryRetry(`
            WITH recips AS (
                SELECT lower(email) AS email, min(sent_at) AS t
                FROM email_dispatch_log
                WHERE category='blast_resend' AND status='sent' AND sent_at >= now() - interval '15 days'
                GROUP BY lower(email)
            ), x AS (
                SELECT r.email, r.t,
                    (EXISTS (SELECT 1 FROM transactions tx WHERE lower(tx.email)=r.email AND ${APPROVED_TX}
                             AND tx.created_at BETWEEN r.t AND r.t + interval '7 days')
                     OR EXISTS (SELECT 1 FROM zapspy_recharges rc WHERE lower(rc.email)=r.email AND rc.status='approved'
                             AND rc.approved_at BETWEEN r.t AND r.t + interval '7 days')) AS bought,
                    (coalesce((SELECT sum(${TX_VAL}) FROM transactions tx WHERE lower(tx.email)=r.email AND ${APPROVED_TX}
                             AND tx.created_at BETWEEN r.t AND r.t + interval '7 days'), 0)
                     + coalesce((SELECT sum(amount_cents)/100.0 FROM zapspy_recharges rc WHERE lower(rc.email)=r.email AND rc.status='approved'
                             AND rc.approved_at BETWEEN r.t AND r.t + interval '7 days'), 0)) AS val
                FROM recips r
            )
            SELECT (t AT TIME ZONE $1)::date::text AS day,
                   count(*)::int AS recipients,
                   count(*) FILTER (WHERE bought)::int AS buyers,
                   round(coalesce(sum(val),0),2)::float AS revenue
            FROM x GROUP BY 1`, [TZ]).then((r) => r.rows).catch((e) => ({ error: e.message }));

        // 4) Destinatários recentes (com status do webhook + comprou?)
        const recipients = await pool.queryRetry(`
            SELECT d.email, d.sender, d.sent_at,
                   (EXISTS (SELECT 1 FROM transactions tx WHERE lower(tx.email)=lower(d.email) AND ${APPROVED_TX}
                            AND tx.created_at BETWEEN d.sent_at AND d.sent_at + interval '7 days')
                    OR EXISTS (SELECT 1 FROM zapspy_recharges rc WHERE lower(rc.email)=lower(d.email) AND rc.status='approved'
                            AND rc.approved_at BETWEEN d.sent_at AND d.sent_at + interval '7 days')) AS bought,
                   (SELECT string_agg(DISTINCT replace(e.event_type,'email.',''), ',')
                    FROM resend_events e WHERE lower(e.email_to)=lower(d.email)
                      AND e.created_at >= d.sent_at - interval '2 minutes') AS events
            FROM email_dispatch_log d
            WHERE d.category='blast_resend' AND d.status='sent'
            ORDER BY d.sent_at DESC LIMIT 100`).then((r) => r.rows).catch(() => []);

        // 5) Projeção: capacidade dos próximos 7 dias assumindo +1 passo/dia por
        //    domínio ativo (cenário "bounce limpo"). Mostra o que dá pra enviar.
        const doms = await rb.listDomains();
        const active = doms.filter((d) => d.active);
        const projection = [];
        for (let k = 0; k < 7; k++) {
            let cap = 0;
            for (const d of active) cap += rb.capForDay(Math.min(d.warmup_day + k, d.warmup_max));
            projection.push({ offset: k, cap });
        }

        // Merge diário
        const map = {};
        const put = (rows, keys) => { for (const r of (Array.isArray(rows) ? rows : [])) { map[r.day] = map[r.day] || { day: r.day }; for (const k of keys) map[r.day][k] = r[k]; } };
        put(sent, ['sent']);
        put(eng, ['delivered', 'opened', 'bounced', 'complained']);
        if (!conv.error) put(conv, ['recipients', 'buyers', 'revenue']);
        const daily = Object.values(map).sort((a, b) => a.day.localeCompare(b.day));

        res.json({ success: true, tz: TZ, daily, recipients, projection, convError: conv.error || null });
    } catch (e) {
        res.status(500).json({ success: false, error: e.message });
    }
});

router.get('/api/admin/resend-blast/status', authenticateToken, async (_req, res) => {
    try {
        const [configured, domains] = await Promise.all([rb.isConfigured(), rb.listDomains()]);
        const remainingToday = await rb.totalRemainingToday(domains);
        res.json({
            success: true,
            configured,
            hasApiKey: !!(process.env.RESEND_BLAST_API_KEY || process.env.RESEND_API_KEY),
            warmupSteps: rb.WARMUP_STEPS,
            globalCap: guard.dailyMax(),
            globalSent24h: await guard.sentLast24h().catch(() => null),
            remainingToday,
            domains,
            runners: { en: st.en, es: st.es },
        });
    } catch (e) {
        res.status(500).json({ success: false, error: e.message });
    }
});

router.post('/api/admin/resend-blast/domain', authenticateToken, express.json(), async (req, res) => {
    try {
        const { from_email, from_name } = req.body || {};
        const out = await rb.addDomain({ from_email, from_name });
        res.json({ success: true, ...out });
    } catch (e) {
        res.status(400).json({ success: false, error: e.message });
    }
});

router.post('/api/admin/resend-blast/domain/toggle', authenticateToken, express.json(), async (req, res) => {
    try {
        const { from_email, active } = req.body || {};
        await rb.setDomainActive(from_email, !!active);
        res.json({ success: true });
    } catch (e) {
        res.status(400).json({ success: false, error: e.message });
    }
});

router.get('/api/admin/resend-blast/audience-count', authenticateToken, async (req, res) => {
    try {
        const language = req.query.language;
        if (!['en', 'es'].includes(language)) return res.status(400).json({ error: 'language must be en or es' });
        const estrito = await modoEstrito();
        const rows = await getAudience(language, req.query.limit || null, { estrito });
        res.json({ success: true, language, audience: rows.length, estrito });
    } catch (e) {
        res.status(500).json({ success: false, error: e.message });
    }
});

router.post('/api/admin/resend-blast/start', authenticateToken, express.json(), async (req, res) => {
    try {
        const { language, dryRun = false, limit = null, emailNum = 1 } = req.body || {};
        if (!['en', 'es'].includes(language)) return res.status(400).json({ error: 'language must be en or es' });
        if (![1, 2, 3].includes(+emailNum)) return res.status(400).json({ error: 'emailNum must be 1, 2, or 3' });
        if (st[language].running) return res.status(409).json({ error: `já rodando (${language})`, status: st[language] });
        if (!dryRun && !(await rb.isConfigured())) {
            return res.status(412).json({ error: 'Resend blast não configurado: falta API key e/ou domínio ativo.' });
        }

        const audience = await getAudience(language, limit, { estrito: await modoEstrito() });
        if (!audience.length) return res.json({ success: true, message: 'sem audiência', audience: 0 });

        // A porta manual precisa obedecer o roteador igual ao cron. Sem isto ela
        // era um desvio completo da política: o auto-driver consulta decide() e
        // fica em espera, mas um clique no painel entrava direto e mandava base
        // fria pelo Resend. Foi assim que 14.299 e-mails saíram em 03/09 com o
        // RESEND_BLAST_AUTO já em 0, e foi esse salto que o antifraude pegou.
        //
        // Depois da reativação a conta está sob condição de consentimento, então
        // este caminho tem que barrar na mesma regra — senão a trava do frio no
        // email-router protege só metade das entradas.
        if (!dryRun) {
            const decisao = await require('../services/email-router').decide('blast_resend', audience.length);
            if (decisao.provedor !== 'resend') {
                return res.status(412).json({
                    error: `bloqueado pelo roteador: ${decisao.motivo}`,
                    classe: decisao.classe,
                    audiencia: audience.length,
                });
            }
        }

        const batchId = `rblast_e${emailNum}_${Date.now()}_${language}`;
        st[language] = {
            ...emptyStatus(language), running: true, emailNum: +emailNum,
            total: audience.length, startedAt: new Date().toISOString(),
            lastUpdate: new Date().toISOString(), batchId,
        };
        res.json({ success: true, started: true, language, emailNum: +emailNum, audience: audience.length, batchId, dryRun });

        runResendBlast(language, audience, +emailNum, batchId, dryRun).catch((err) => {
            console.error('runResendBlast error:', err);
            st[language].errors.push(err.message);
            st[language].running = false;
            st[language].finishedAt = new Date().toISOString();
        });
    } catch (e) {
        res.status(500).json({ success: false, error: e.message });
    }
});

router.post('/api/admin/resend-blast/stop', authenticateToken, express.json(), (req, res) => {
    const lang = req.body?.language;
    const langs = lang ? [lang] : ['en', 'es'];
    const out = {};
    for (const l of langs) {
        if (!st[l]?.running) { out[l] = 'not running'; continue; }
        st[l].running = false;
        st[l].finishedAt = new Date().toISOString();
        st[l].errors.push('manual_stop');
        out[l] = 'stop requested';
    }
    res.json({ success: true, result: out });
});

async function runResendBlast(language, audience, emailNum, batchId, dryRun) {
    const status = st[language];
    const subject = (SUBJECTS[language] && SUBJECTS[language][emailNum]) || 'ZapSpy.ai';
    const htmlTemplate = buildEmailHtml(language, emailNum);
    const CONCURRENCY = 3;
    let i = 0;

    // Orçamento POR DOMÍNIO controlado localmente (exato, sem corrida): parte da
    // sobra de hoje (cap de warmup − já enviado hoje) e decrementa a cada reserva.
    // É o ÚNICO limitador de volume aqui — o warmup dos domínios novos é separado
    // e aditivo, então NÃO passa pelo teto global (que é do domínio compartilhado
    // do AC). Assim o v4 do AC não faminta a recuperação nos domínios novos.
    const domainsState = await rb.listDomains();
    const budget = domainsState
        .filter((d) => d.active && d.remaining_today > 0)
        // `maturo` e `warmup_day` viajam junto: o sendBlast recusa endereço não
        // confirmado em domínio aquecendo, e hotmail/outlook em domínio jovem
        // demais. Sem esses campos ele não teria como saber.
        .map((d) => ({
            from_email: d.from_email, from_name: d.from_name, left: d.remaining_today,
            maturo: d.maturo, warmup_day: d.warmup_day,
        }));

    // Escolhe o domínio com mais sobra que POSSA receber este endereço e reserva
    // 1 (decrementa). Filtrar aqui, e não depois, evita queimar a tentativa num
    // domínio que o sendBlast ia recusar. null = ninguém pode receber.
    function reserveDomain(email) {
        const ms = rb.isMicrosoft(email);
        let best = null;
        for (const d of budget) {
            if (d.left <= 0) continue;
            if (ms && !rb.aceitaMicrosoft(d)) continue;
            if (!best || d.left > best.left) best = d;
        }
        if (!best) return null;
        best.left -= 1;
        return best;
    }

    async function worker() {
        while (status.running && i < audience.length) {
            const email = audience[i++];
            const dom = dryRun ? { from_email: 'dry@run', from_name: 'ZapSpy.ai' } : reserveDomain(email);
            if (!dom) {
                // Se ainda sobra teto em algum domínio, foi só ESTE endereço que
                // não coube (hotmail num domínio jovem): pula e segue. Parar aqui
                // jogaria fora o resto do orçamento do dia.
                if (budget.some((d) => d.left > 0)) { status.skipped++; status.processed++; continue; }
                status.running = false; status.errors.push('domínios sem orçamento hoje'); break;
            }
            try {
                if (dryRun) {
                    await new Promise((r) => setTimeout(r, 30));
                    status.success++;
                } else {
                    const html = htmlTemplate.replace(/%EMAIL%/g, encodeURIComponent(email));
                    const r = await rb.sendBlast({
                        to: email, subject, html, language, emailNum, forceDomain: dom, batchId,
                    });
                    if (r.sent) {
                        status.success++;
                    } else if (r.reason === 'suppressed') {
                        status.skipped++;
                        if (dom.left != null) dom.left += 1; // não gastou o teto: devolve
                    } else {
                        status.failed++;
                        if (dom.left != null) dom.left += 1; // falhou: devolve o teto
                        if (status.errors.length < 50) status.errors.push(`${email}: ${r.reason}${r.detail ? ' ' + r.detail : ''}`);
                    }
                }
            } catch (err) {
                status.failed++;
                if (dom && dom.left != null) dom.left += 1;
                if (status.errors.length < 50) status.errors.push(`${email}: ${err.message}`);
            } finally {
                status.processed++;
                status.lastUpdate = new Date().toISOString();
            }
            await new Promise((r) => setTimeout(r, 200));
        }
    }

    await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));
    status.running = false;
    status.finishedAt = new Date().toISOString();
    console.log(`[resend-blast] done lang=${language} e${emailNum} sent=${status.success} fail=${status.failed} skip=${status.skipped}`);
}

// ─────────────────────────────────────────────────────────────────────────
// Auto-driver: envia o blast de recuperação pelos domínios em aquecimento, sem
// intervenção manual. Respeita TUDO (teto por domínio/warmup, teto global,
// freq-cap, supressões, e a audiência VALIDADA). Auto-limita ao orçamento do
// dia: quando os domínios ficam sem budget, o worker para sozinho.
//
// No-op a menos que RESEND_BLAST_AUTO=1. Serializa EN depois ES para o orçamento
// compartilhado ser gasto na ordem. Idempotente: não inicia se já estiver rodando
// ou se não houver sobra de envio hoje.
async function autoDriveResendBlast() {
    if (process.env.RESEND_BLAST_AUTO !== '1') return;
    if (!(await rb.isConfigured())) return;
    if ((await rb.totalRemainingToday()) <= 0) return;

    // O blast frio só usa o que sobrar depois da reserva de alta intenção (ver
    // email-router.js). Sem esta trava ele era o motivo de a rampa não subir:
    // com o teto do dia 0 em 50 e-mails, este cron gastava os 50 com base fria
    // — abertura medida de 1,6% a 2,5% —, o avaliador via abertura abaixo do
    // piso e devolvia o domínio pro chão, todo dia. O `myperfil.com` chegou ao
    // dia 4, mandou ~800/dia de frio a 2% e voltou pro dia 0 assim.
    //
    // A mesma cota gasta com abandono de primeira semana abre numa faixa muito
    // maior, e é isso que faz a escada andar. Então enquanto o orçamento for
    // pequeno, o frio inteiro fica na AC — que é onde ele já estava e onde dá
    // conta — e volta pro Resend sozinho quando o teto passar da reserva.
    const decisao = await require('../services/email-router').decide('blast_resend', 1);
    if (decisao.provedor !== 'resend') {
        console.log(`[resend-blast] auto-driver em espera: ${decisao.motivo}`);
        return;
    }

    for (const language of ['en', 'es']) {
        if (st[language].running) continue;
        if ((await rb.totalRemainingToday()) <= 0) break;
        const audience = await getAudience(language, null, { estrito: await modoEstrito() });
        if (!audience.length) continue;
        const batchId = `rblast_auto_e1_${Date.now()}_${language}`;
        st[language] = {
            ...emptyStatus(language), running: true, emailNum: 1,
            total: audience.length, startedAt: new Date().toISOString(),
            lastUpdate: new Date().toISOString(), batchId,
        };
        console.log(`[resend-blast] auto-driver start lang=${language} audience=${audience.length}`);
        // Await para EN esvaziar o orçamento antes de ES tentar.
        await runResendBlast(language, audience, 1, batchId, false).catch((err) => {
            console.error('autoDriveResendBlast error:', err.message);
            st[language].running = false;
            st[language].finishedAt = new Date().toISOString();
        });
    }
}

module.exports = router;
module.exports.autoDriveResendBlast = autoDriveResendBlast;
