/**
 * Blast — Convite ao App/Console (stalker.xaimonitor.com) para a base de
 * COMPRADORES ÚNICOS do ZapSpy.
 *
 * Objetivo: colocar quem JÁ comprou dentro do painel novo (WhatsApp + Instagram
 * num só lugar) e monetizar via CRÉDITOS. Público quentíssimo — por isso a
 * audiência é só de compradores (transactions aprovadas), não a base fria.
 *
 * Categoria própria `blast_app_console_v1` (não colide com launch/recovery).
 * Envio via ActiveCampaign (abertura/clique nativos) + registro em
 * email_dispatch_log.
 *
 * Atribuição de vendas de CRÉDITO: o CTA leva pro /register com
 * ?utm_source=email_buyers&utm_campaign=app_console&src=blast_app; o console
 * grava isso em zapspy_users.acq_source/acq_campaign (first-touch) e o endpoint
 * /api/admin/acquisition do console mostra cadastros + receita de créditos.
 *
 * Buckets de idioma (partição limpa, sem envio duplicado):
 *   - es -> compradores com qualquer transação em espanhol
 *   - en -> demais compradores (template inglês; cobre en/pt/fr/de/null)
 *
 * Rotas (prefixo /api/admin/dispatch/blast-app/):
 *   POST /create-assets     -> cria/recupera list+message+campaign no AC (en+es)
 *   GET  /preview/:lang     -> renderiza HTML p/ QA
 *   POST /test              -> envia 1 email de teste
 *   GET  /audience-count    -> conta compradores elegíveis (en+es)
 *   GET  /metrics           -> entrega (AC) + enviados (log) por idioma
 *   POST /start             -> dispara em background (dryRun/limit/lang)
 *   GET  /status            -> progresso ao vivo
 *   POST /stop              -> aborta o run em curso
 */

const express = require('express');
const router = express.Router();
const { authenticateToken } = require('../middleware');
const pool = require('../database');
const acService = require('../services/activecampaign');
const { AC_API_URL, AC_API_KEY } = require('../config');
const blastGuard = require('../services/blast-guard');
const { estaQueimado } = require('../lib/link-base');

const BLAST_CATEGORY = 'blast_app_console_v1';
const AD_TOKEN = (process.env.UPSELL_AD_TOKEN || '').trim();
const LANGS = ['en', 'es'];

/**
 * Por onde o convite sai: `ac` (default) ou `resend`.
 *
 * Nasceu preferindo o Resend, e o argumento era bom — uma chamada em vez de
 * quatro, e o convite vai pra comprador, que é a lista mais limpa que temos.
 * Mas o convite é marketing em massa, e a conta do Resend foi reativada sob a
 * condição de enviar "apenas para destinatários que deram consentimento".
 * Comprador não deu consentimento de marketing: ele comprou um produto.
 *
 * O que fecha a decisão é o número: 6,6% de bounce nas últimas 12h (911 de
 * 13.808), acima do limite de 5%. Enfileirar 7.218 convites nessa conta agora
 * arrisca a suspensão definitiva, e com ela o e-mail de acesso pós-compra — que
 * é transacional e não tem substituto. Marketing na AC, transacional no Resend:
 * é a separação que o próprio Resend pediu.
 */
const BLAST_APP_VIA = (process.env.BLAST_APP_VIA || 'ac').trim().toLowerCase();
// O convite é o e-mail que mais vale do funil: ele leva o comprador pro console
// e é lá que sai a compra de crédito. Um default listado aqui não falha alto,
// entrega um link que o filtro derruba — e era o caso: a env em produção
// apontava pra `app.zappdetect.com` (DBL 127.0.1.4) e o default do código pra
// `stalker.xaimonitor.com` (127.0.1.2). Domínio limpo que serve o console hoje.
const CONSOLE_LIMPO = 'https://applovetrack.com/register';
const REGISTER_BASE = (() => {
    const v = String(process.env.CONSOLE_REGISTER_URL || '').trim();
    return (!v || estaQueimado(v)) ? CONSOLE_LIMPO : v;
})();

const BLAST_ASSETS = { en: { listId: null, messageId: null, campaignId: null }, es: { listId: null, messageId: null, campaignId: null } };

function emptyStatus() {
    return {
        running: false, language: null, total: 0, processed: 0, success: 0, failed: 0,
        startedAt: null, finishedAt: null, lastUpdate: null, errors: [], batchId: null, rate_per_min: 0,
    };
}
const blastStatus = { en: emptyStatus(), es: emptyStatus() };

// ==================== AC API helpers ====================

async function parseAcResponse(r) {
    const text = await r.text();
    if (!text) return { result_code: 0, result_message: 'empty response', _http: r.status };
    try { return JSON.parse(text); }
    catch (e) { return { result_code: 0, result_message: text.slice(0, 200), _http: r.status }; }
}

async function acApiV1Get(action, params = {}) {
    const qs = new URLSearchParams({ api_key: AC_API_KEY, api_action: action, api_output: 'json', ...params });
    const r = await fetch(`${AC_API_URL}/admin/api.php?${qs}`, { method: 'GET' });
    return parseAcResponse(r);
}

async function acApiV1Post(action, formData) {
    const url = `${AC_API_URL}/admin/api.php?api_action=${action}&api_output=json`;
    const body = new URLSearchParams({ api_key: AC_API_KEY, ...formData });
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: body.toString() });
    return parseAcResponse(r);
}

// ==================== EMAIL TEMPLATE ====================

function buildRegisterUrl(language) {
    const params = new URLSearchParams({
        email: '%EMAIL%',
        utm_source: 'email_buyers',
        utm_medium: 'email',
        utm_campaign: 'app_console',
        utm_content: `blast_app_${language}`,
        src: 'blast_app',
    });
    if (AD_TOKEN) params.set('utm_term', AD_TOKEN);
    return `${REGISTER_BASE}?${params.toString().replace(/%25EMAIL%25/g, '%EMAIL%')}`;
}

// O assunto antigo ('Your ZapSpy access just leveled up') não dizia nada que a
// pessoa pudesse querer: "melhorou" é promessa vaga e some na caixa de entrada.
// O novo lidera com o único fato concreto e verificável que temos — os 200
// créditos de boas-vindas (APP_WELCOME_CREDITS) que ficam presos até a conta ser
// ativada. Número específico e algo a perder, em vez de adjetivo.
const SUBJECTS = {
    en: '200 credits are waiting on your account',
    es: '200 créditos te están esperando',
};

const LIST_NAMES = { en: 'ZapSpy - App Console EN', es: 'ZapSpy - App Console ES' };
const CAMPAIGN_NAMES = { en: 'App Console Invite EN', es: 'App Console Invite ES' };

// Copy nova. A anterior vendia a novidade do painel ("early access", "everything
// in one place") pra quem já pagou — e novidade não move quem já comprou. Esta
// abre pelo que a pessoa tem parado na conta e diz, em créditos, o que aquilo
// compra. Os números são os reais do produto: 200 de boas-vindas, análise
// completa a 82, checagem de perfil entre 21 e 25, 10 por dia de bônus. Nenhum
// deles é arredondado pra cima, porque a pessoa vai conferir no painel.
const COPY = {
    en: {
        greeting: 'Hi,',
        paragraphs: [
            `You've already paid for ZapSpy — but your <strong>Intelligence Panel</strong> hasn't been activated yet, and there are <strong>200 credits</strong> sitting on it.`,
            `That covers a <strong>full analysis</strong> plus a few extra profile checks. From one dashboard you follow a number's <strong>WhatsApp <em>and</em> Instagram</strong>: profile photo changes, stories, online times, and who they interact with the most.`,
            `Every day your account is active you also get <strong>10 more credits, free</strong> — but they only start adding up after you activate.`,
            `It takes under a minute, and it stays <strong>100% discreet</strong>. The person is never notified.`,
        ],
        cta: 'Activate and use my 200 credits',
        signoff: `Enjoy,<br>The ZapSpy.ai Team`,
        help: 'Need Help?',
        helpBody: (email) => `If you have any questions, just reply or contact us: <a href="mailto:${email}" style="color:#d62976;">${email}</a>`,
        unsub: 'Unsubscribe',
        privacy: 'Privacy Policy',
    },
    es: {
        greeting: 'Hola,',
        paragraphs: [
            `Ya pagaste por ZapSpy — pero tu <strong>Panel de Inteligencia</strong> todavía no está activado, y tiene <strong>200 créditos</strong> disponibles.`,
            `Eso alcanza para un <strong>análisis completo</strong> más algunas verificaciones de perfil. Desde un solo panel sigues el <strong>WhatsApp <em>e</em> Instagram</strong> de un número: cambios de foto de perfil, historias, horarios de conexión y con quién interactúa más.`,
            `Además, cada día que tu cuenta está activa recibes <strong>10 créditos gratis</strong> — pero solo empiezan a acumularse después de que la actives.`,
            `Toma menos de un minuto y es <strong>100% discreto</strong>. La persona nunca es notificada.`,
        ],
        cta: 'Activar y usar mis 200 créditos',
        signoff: `Un saludo,<br>El equipo de ZapSpy.ai`,
        help: '¿Necesitas ayuda?',
        helpBody: (email) => `Si tienes alguna duda, responde este correo o escríbenos: <a href="mailto:${email}" style="color:#d62976;">${email}</a>`,
        unsub: 'Cancelar suscripción',
        privacy: 'Política de Privacidad',
    },
};

function buildEmailHtml(language = 'en') {
    const lang = COPY[language] ? language : 'en';
    const c = COPY[lang];
    const ctaHref = buildRegisterUrl(lang);
    const supportEmail = 'suportwhatsdetect@gmail.com';
    const address = 'ZapSpy.ai, Av. Rivadavia 10219, C1408 Buenos Aires, AR';
    const paragraphsHtml = c.paragraphs.map(s => `<p>${s}</p>`).join('\n');

    return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
</head>
<body style="margin:0; padding:0; background-color:#f4f4f4; font-family:Arial, Helvetica, sans-serif;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#f4f4f4;">
<tr><td align="center" style="padding:20px 10px;">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="background-color:#ffffff; border-radius:4px;">
<tr><td style="padding:40px 40px 30px 40px; color:#333333; font-size:15px; line-height:1.6;">

<p>${c.greeting}</p>

${paragraphsHtml}

<table role="presentation" cellpadding="0" cellspacing="0" style="margin:25px auto;">
<tr><td align="center" style="background:linear-gradient(90deg,#fa7e1e,#d62976,#4f5bd5); border-radius:6px;">
<a href="${ctaHref}" target="_blank" style="display:inline-block; padding:15px 34px; color:#ffffff; text-decoration:none; font-size:15px; font-weight:bold; letter-spacing:0.3px;">${c.cta}</a>
</td></tr>
</table>

<p>${c.signoff}</p>

</td></tr>
<tr><td style="padding:0 40px;"><hr style="border:none; border-top:1px solid #eeeeee;"></td></tr>
<tr><td style="padding:20px 40px 10px 40px; color:#333333; font-size:13px; line-height:1.5;">
<p><strong>${c.help}</strong></p>
<p>${c.helpBody(supportEmail)}</p>
</td></tr>
<tr><td style="padding:20px 40px 30px 40px; color:#999999; font-size:11px; line-height:1.4; text-align:center;">
<p>${address}</p>
<p><a href="%UNSUBSCRIBELINK%" style="color:#999999;">${c.unsub}</a> | <a href="https://zapspy.ai/privacy" style="color:#999999;">${c.privacy}</a></p>
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;
}

// ==================== ASSET PERSISTENCE ====================

async function ensureAssetsTable() {
    await pool.queryRetry(`
        CREATE TABLE IF NOT EXISTS blast_assets_app (
            language VARCHAR(8) PRIMARY KEY,
            list_id INTEGER,
            message_id INTEGER,
            campaign_id INTEGER,
            created_at TIMESTAMP DEFAULT NOW(),
            updated_at TIMESTAMP DEFAULT NOW()
        );
    `);
}

async function loadAssetsFromDb() {
    await ensureAssetsTable();
    const r = await pool.queryRetry(`SELECT language, list_id, message_id, campaign_id FROM blast_assets_app`);
    for (const row of r.rows) {
        BLAST_ASSETS[row.language] = { listId: row.list_id, messageId: row.message_id, campaignId: row.campaign_id };
    }
}

async function saveAssetsToDb(language, listId, messageId, campaignId) {
    await ensureAssetsTable();
    await pool.queryRetry(`
        INSERT INTO blast_assets_app (language, list_id, message_id, campaign_id, updated_at)
        VALUES ($1, $2, $3, $4, NOW())
        ON CONFLICT (language) DO UPDATE
        SET list_id = $2, message_id = $3, campaign_id = $4, updated_at = NOW()
    `, [language, listId, messageId, campaignId]);
}

loadAssetsFromDb().catch(err => console.error('blast-app: loadAssetsFromDb failed:', err.message));

// ==================== STEP 1: CREATE ASSETS ====================

async function createBlastAssetsForLanguage(language) {
    if (!LANGS.includes(language)) throw new Error(`Unsupported language: ${language}`);
    const out = { language };

    let listId = BLAST_ASSETS[language].listId;
    if (!listId) {
        const created = await acService.apiRequest('POST', 'lists', {
            list: {
                name: LIST_NAMES[language],
                stringid: LIST_NAMES[language].toLowerCase().replace(/[^a-z0-9]/g, '-'),
                sender_url: 'https://xaimonitor.com',
                sender_reminder: 'You are a ZapSpy customer.',
            },
        });
        listId = created?.list?.id;
        if (!listId) throw new Error(`Failed to create AC list for ${language}: ${JSON.stringify(created).slice(0, 300)}`);
    }
    out.listId = parseInt(listId, 10);

    const html = buildEmailHtml(language);
    const subject = SUBJECTS[language];

    const messagePayload = {
        format: 'html',
        htmlconstructor: 'editor',
        subject,
        fromemail: 'noreply@xaimonitor.com',
        fromname: 'ZapSpy.ai',
        reply2: 'noreply@xaimonitor.com',
        priority: '3',
        charset: 'utf-8',
        encoding: 'quoted-printable',
        html,
        textcopy: '',
    };
    messagePayload[`p[${out.listId}]`] = String(out.listId);

    const msgRes = await acApiV1Post('message_add', messagePayload);
    if (!msgRes || msgRes.result_code === 0 || !msgRes.id) {
        throw new Error(`message_add failed for ${language}: ${msgRes?.result_message || JSON.stringify(msgRes).slice(0, 300)}`);
    }
    out.messageId = parseInt(msgRes.id, 10);

    const now = new Date();
    const sdate = now.toISOString().slice(0, 19).replace('T', ' ');
    const campaignPayload = {
        type: 'single',
        name: CAMPAIGN_NAMES[language],
        sdate,
        status: '0',
        public: '1',
        tracklinks: 'all',
        tracklinksanalytics: '0',
        trackreads: '1',
        trackreadsanalytics: '0',
        htmlunsub: '1',
        textunsub: '1',
    };
    campaignPayload[`p[${out.listId}]`] = String(out.listId);
    campaignPayload[`m[${out.messageId}]`] = '100';

    const campRes = await acApiV1Post('campaign_create', campaignPayload);
    if (!campRes || campRes.result_code === 0 || !campRes.id) {
        throw new Error(`campaign_create failed for ${language}: ${campRes?.result_message || JSON.stringify(campRes).slice(0, 300)}`);
    }
    out.campaignId = parseInt(campRes.id, 10);

    BLAST_ASSETS[language] = { listId: out.listId, messageId: out.messageId, campaignId: out.campaignId };
    await saveAssetsToDb(language, out.listId, out.messageId, out.campaignId);
    return out;
}

router.post('/api/admin/dispatch/blast-app/create-assets', authenticateToken, async (req, res) => {
    try {
        const force = req.body?.force === true;
        const langs = (req.body?.language && LANGS.includes(req.body.language)) ? [req.body.language] : LANGS;
        const results = [];
        await loadAssetsFromDb();
        for (const lang of langs) {
            if (!force && BLAST_ASSETS[lang].campaignId && BLAST_ASSETS[lang].messageId) {
                results.push({ language: lang, status: 'skipped', reason: 'assets already exist (use force:true)' });
                continue;
            }
            if (force) BLAST_ASSETS[lang] = { listId: BLAST_ASSETS[lang].listId, messageId: null, campaignId: null };
            const out = await createBlastAssetsForLanguage(lang);
            results.push({ language: lang, status: 'created', result: out });
        }
        res.json({ success: true, assets: BLAST_ASSETS, results });
    } catch (error) {
        console.error('blast-app/create-assets error:', error);
        res.status(500).json({ success: false, error: error.message });
    }
});

router.get('/api/admin/dispatch/blast-app/assets', authenticateToken, async (_req, res) => {
    try {
        await loadAssetsFromDb();
        res.json({ success: true, assets: BLAST_ASSETS });
    } catch (e) {
        res.status(500).json({ success: false, error: e.message });
    }
});

// Preview HTML para QA
router.get('/api/admin/dispatch/blast-app/preview/:language', authenticateToken, (req, res) => {
    const lang = LANGS.includes(req.params.language) ? req.params.language : 'en';
    res.set('Content-Type', 'text/html; charset=utf-8');
    res.send(buildEmailHtml(lang));
});

router.get('/api/admin/dispatch/blast-app/preview-public/:language', (req, res) => {
    const expected = process.env.BLAST_V3_PREVIEW_KEY || 'preview-v3-2026';
    if (req.query.key !== expected) return res.status(403).send('Forbidden');
    const lang = LANGS.includes(req.params.language) ? req.params.language : 'en';
    res.set('Content-Type', 'text/html; charset=utf-8');
    res.send(buildEmailHtml(lang));
});

// ==================== STEP 2: TEST SEND ====================

router.post('/api/admin/dispatch/blast-app/test', authenticateToken, async (req, res) => {
    try {
        const { email } = req.body || {};
        const language = LANGS.includes(req.body?.language) ? req.body.language : 'en';
        if (!email) return res.status(400).json({ error: 'email is required' });

        await loadAssetsFromDb();
        const campaignId = BLAST_ASSETS[language].campaignId;
        const listId = BLAST_ASSETS[language].listId;
        if (!campaignId) return res.status(400).json({ error: `Sem campanha p/ ${language}. Rode create-assets primeiro.` });

        const contactId = await acService.syncContact(email);
        if (!contactId) throw new Error('syncContact failed (limite de contatos do AC ou 5xx)');

        if (listId) {
            let subOk = false;
            for (let a = 1; a <= 4 && !subOk; a++) {
                subOk = await acService.subscribeToList(contactId, listId);
                if (!subOk && a < 4) await new Promise(r => setTimeout(r, 1000 * a));
            }
            if (!subOk) throw new Error('subscribeToList falhou (AC 5xx)');
        }

        const sendRes = await acApiV1Get('campaign_send', {
            email, campaignid: campaignId, messageid: 0, type: 'mime', action: 'send',
        });

        res.json({
            success: sendRes && sendRes.result_code === 1,
            sentTo: email, language, subject: SUBJECTS[language], campaignId, ac_send: sendRes,
        });
    } catch (error) {
        console.error('blast-app/test error:', error);
        res.status(500).json({ success: false, error: error.message });
    }
});

// ==================== STEP 3: AUDIENCE (compradores únicos) ====================

function esVariants() { return ['es', 'espanhol', 'spanish', 'mtz-es']; }

const TERMINAL_STATUSES = "('sent','invalid','skipped','error')";

function isValidEmailFormat(email) {
    if (!email || typeof email !== 'string') return false;
    const e = email.trim();
    if (e.length < 6 || e.length > 254) return false;
    if (/[\s,"':;()\[\]\\]/.test(e)) return false;
    if (e.includes('..')) return false;
    const m = e.match(/^([^@]+)@([^@]+)$/);
    if (!m) return false;
    const domain = m[2];
    if (domain.startsWith('.') || domain.endsWith('.')) return false;
    if (!/\.[a-z]{2,}$/i.test(domain)) return false;
    return true;
}

function isPermanentSendFailure(message) {
    const msg = (message || '').toLowerCase();
    return /not to receive|unsubscrib|does not exist|no longer|invalid email|bad email|hard bounce|bounce/.test(msg);
}

// Audiência = COMPRADORES únicos (transactions aprovadas), particionados por
// idioma: es = quem tem qualquer transação em espanhol; en = os demais.
// Exclui quem já recebeu esta campanha (qualquer idioma) p/ não duplicar.
function buildAudienceSql(language, withLimit) {
    const es = esVariants();
    const esPh = es.map((_, i) => `$${i + 1}`).join(', ');
    // $1..$n = variantes es. O predicado de idioma muda por bucket.
    const langPredicate = language === 'es'
        ? `t.funnel_language IN (${esPh})`
        : `LOWER(t.email) NOT IN (
              SELECT LOWER(email) FROM transactions
              WHERE status='approved' AND email IS NOT NULL AND email<>'' AND funnel_language IN (${esPh})
           )`;
    const limitClause = withLimit ? `LIMIT ${parseInt(withLimit, 10)}` : '';
    return {
        params: es,
        sql: `
            WITH aud AS (
                SELECT LOWER(t.email) AS email, MAX(t.name) AS name, MAX(t.phone) AS phone,
                       MAX(t.created_at) AS comprou_em
                FROM transactions t
                WHERE t.status='approved' AND t.email IS NOT NULL AND t.email <> ''
                  AND ${langPredicate}
                GROUP BY LOWER(t.email)
            )
            SELECT email, MAX(name) AS name, MAX(phone) AS phone
            FROM aud
            WHERE NOT EXISTS (
                SELECT 1 FROM email_dispatch_log d
                WHERE LOWER(d.email) = aud.email
                  AND d.category = '${BLAST_CATEGORY}'
                  AND d.email_num = 1
                  AND d.status IN ${TERMINAL_STATUSES}
            )
            -- Higiene: não envia pra endereço que a validação já marcou como
            -- não-enviável, e respeita a blocklist global.
            --
            -- Esta cláusula é usada por todos os outros disparos; o convite era o
            -- único sem ela, e a conta chegou no primeiro lote grande: dos 10.323
            -- convites em inglês, 2.565 deram bounce DURO (24,85%) — e 2.483
            -- desses endereços já estavam gravados como inválidos pelo
            -- MillionVerifier na nossa própria tabela. Ou seja, 97% do dano era
            -- previsível com um dado que estava a um JOIN de distância. O lote em
            -- espanhol, que só tinha 21 inválidos, deu ZERO bounce duro — mesma
            -- copy, mesmo remetente, mesma hora.
            --
            -- Bounce duro em 25% não é ineficiência, é o tipo de número que
            -- restringe conta de envio. E como a AC é hoje o único caminho do
            -- marketing (o Resend está sob condição de consentimento), perder a
            -- AC seria perder o canal inteiro.
            --
            -- Endereço nunca validado continua passando, de propósito: bloquear
            -- por ausência de dado silenciaria a maior parte da base.
            AND ${require('../services/blast-guard').hygieneClause('aud.email')}
            -- Quem já tem conta no console não recebe convite pra criar conta.
            -- A audiência era "todo comprador aprovado", então as 1.940 contas
            -- existentes estavam na fila pra receber um e-mail dizendo que o
            -- painel "ainda não foi ativado" — texto falso pra quem entrou ontem
            -- e usou os créditos. Custo duplo: queima de confiança na base mais
            -- valiosa e envio gasto sem chance de conversão, porque o CTA leva
            -- pro /register de quem já é registrado.
            --
            -- Estes usuários têm oferta própria e diferente: quem está sem saldo
            -- precisa de recarga, não de convite (são 866 hoje, e o valor deles
            -- é R$ 9,62 de recarga por pessoa).
            AND NOT EXISTS (
                SELECT 1 FROM zapspy_users u WHERE LOWER(u.email) = aud.email
            )
            GROUP BY email
            -- Quem comprou mais recente primeiro. A fila tem 12.449 compradores
            -- nunca convidados e vai de ontem até 180+ dias atrás; sem ordem, o
            -- lote saía misturado. Importa por dois motivos: quem comprou esta
            -- semana lembra da marca e abre (endereço de 6 meses dá bounce, e
            -- bounce em domínio em aquecimento derruba a rampa), e o convite
            -- rende mais perto da compra. Foi a falta exata deste ORDER BY que
            -- travou o blast do Resend no dia 0 por 8 dias.
            ORDER BY MAX(comprou_em) DESC
            ${limitClause}
        `,
    };
}

async function getBlastAudience(language, limit = null) {
    const { sql, params } = buildAudienceSql(language, limit);
    const r = await pool.queryRetry(sql, params);
    return r.rows;
}

router.get('/api/admin/dispatch/blast-app/audience-count', authenticateToken, async (_req, res) => {
    try {
        const out = {};
        for (const lang of LANGS) {
            const { sql, params } = buildAudienceSql(lang, null);
            const countSql = `SELECT COUNT(*)::int AS count FROM (${sql}) x`;
            const r = await pool.queryRetry(countSql, params);
            out[lang] = r.rows[0]?.count ?? 0;
        }
        res.json({ success: true, audience: out, total: Object.values(out).reduce((a, b) => a + b, 0) });
    } catch (e) {
        console.error('blast-app/audience-count error:', e);
        res.status(500).json({ success: false, error: e.message });
    }
});

// ==================== METRICS ====================

router.get('/api/admin/dispatch/blast-app/metrics', authenticateToken, async (_req, res) => {
    try {
        await loadAssetsFromDb();
        const perLang = {};
        for (const lang of LANGS) {
            const campaignId = BLAST_ASSETS[lang].campaignId;
            let delivery = null;
            if (campaignId) {
                try {
                    const camp = await acService.apiV1Request('campaign_list', { ids: String(campaignId), full: 1 });
                    const c = camp && camp['0'] ? camp['0'] : null;
                    if (c) {
                        const n = (v) => parseInt(v || 0, 10) || 0;
                        const sent = n(c.send_amt) || n(c.total_amt);
                        const hard = n(c.hardbounces), soft = n(c.softbounces);
                        const opens = n(c.uniqueopens) || n(c.opens);
                        const clicks = n(c.uniquelinkclicks) || n(c.linkclicks);
                        delivery = {
                            sent, bounces: hard + soft,
                            bounce_rate: sent ? +(((hard + soft) / sent) * 100).toFixed(2) : 0,
                            opens, open_rate: sent ? +((opens / sent) * 100).toFixed(2) : 0,
                            clicks, click_rate: sent ? +((clicks / sent) * 100).toFixed(2) : 0,
                            unsubscribes: n(c.unsubscribes), campaign_id: campaignId,
                        };
                    }
                } catch (e) { /* entrega opcional */ }
            }
            const sentLog = await pool.queryRetry(`
                SELECT COUNT(*) FILTER (WHERE status='sent')::int AS sent,
                       COUNT(*) FILTER (WHERE status='invalid')::int AS invalid,
                       COUNT(*) FILTER (WHERE status='error')::int AS error
                FROM email_dispatch_log
                WHERE category = '${BLAST_CATEGORY}' AND language = $1
            `, [lang]);
            perLang[lang] = {
                delivery,
                dispatch: {
                    sent_total: sentLog.rows[0]?.sent ?? 0,
                    invalid: sentLog.rows[0]?.invalid ?? 0,
                    error: sentLog.rows[0]?.error ?? 0,
                },
                live: decorateStatus(blastStatus[lang]),
            };
        }
        res.json({
            success: true,
            perLang,
            note: 'Vendas de crédito atribuídas a este disparo ficam no console: GET /api/admin/acquisition (campaign=app_console).',
        });
    } catch (e) {
        console.error('blast-app/metrics error:', e);
        res.status(500).json({ success: false, error: e.message });
    }
});

// ==================== STEP 4: RUNNER ====================

function decorateStatus(s) {
    const elapsedMs = s.startedAt ? (Date.now() - new Date(s.startedAt).getTime()) : 0;
    const ratePerMin = elapsedMs > 0 ? Math.round((s.processed / elapsedMs) * 60000) : 0;
    const remaining = Math.max(0, (s.total || 0) - (s.processed || 0));
    const etaSec = ratePerMin > 0 ? Math.round((remaining / ratePerMin) * 60) : null;
    return { ...s, rate_per_min: ratePerMin, eta_seconds: etaSec, remaining };
}

router.get('/api/admin/dispatch/blast-app/status', authenticateToken, (_req, res) => {
    res.json({ success: true, status: { en: decorateStatus(blastStatus.en), es: decorateStatus(blastStatus.es) } });
});

router.post('/api/admin/dispatch/blast-app/start', authenticateToken, async (req, res) => {
    try {
        const language = LANGS.includes(req.body?.language) ? req.body.language : 'en';
        const { dryRun = false, limit = null } = req.body || {};
        const concurrency = Math.min(Math.max(parseInt(req.body?.concurrency, 10) || 2, 1), 4);
        if (blastStatus[language].running) return res.status(409).json({ error: `Blast app for ${language} already running`, status: blastStatus[language] });

        await loadAssetsFromDb();
        if (!BLAST_ASSETS[language].campaignId && !dryRun) {
            return res.status(400).json({ error: `No campaign asset for ${language}. Run create-assets first.` });
        }

        const audience = await getBlastAudience(language, limit);
        if (audience.length === 0) return res.json({ success: true, message: 'No buyers to send', audience: 0 });

        const batchId = `blast_app_${Date.now()}_${language}`;
        blastStatus[language] = {
            ...emptyStatus(), running: true, language, emailNum: 1,
            total: audience.length, startedAt: new Date().toISOString(),
            lastUpdate: new Date().toISOString(), batchId,
        };

        res.json({ success: true, started: true, language, audience: audience.length, batchId, dryRun, concurrency });

        runBlast(language, audience, batchId, dryRun, concurrency).catch(err => {
            console.error('runBlast app error:', err);
            blastStatus[language].errors.push(err.message);
            blastStatus[language].running = false;
            blastStatus[language].finishedAt = new Date().toISOString();
        });
    } catch (error) {
        console.error('blast-app/start error:', error);
        res.status(500).json({ success: false, error: error.message });
    }
});

router.post('/api/admin/dispatch/blast-app/stop', authenticateToken, (req, res) => {
    const language = LANGS.includes(req.body?.language) ? req.body.language : null;
    const targets = language ? [language] : LANGS;
    const stopped = [];
    for (const lang of targets) {
        if (blastStatus[lang].running) {
            blastStatus[lang].running = false;
            blastStatus[lang].finishedAt = new Date().toISOString();
            blastStatus[lang].errors.push('manual_stop');
            stopped.push(lang);
        }
    }
    res.json({ success: true, stopped });
});

async function runBlast(language, audience, batchId, dryRun, concurrency = 2) {
    console.log(`[blast-app] start lang=${language} audience=${audience.length} dryRun=${dryRun} concurrency=${concurrency}`);
    const status = blastStatus[language];
    let i = 0;

    let campaignId = BLAST_ASSETS[language].campaignId;
    let listId = BLAST_ASSETS[language].listId;
    // Sem campanha na AC o lote só é impossível se o Resend também não cobrir.
    // Antes esta porta abortava na largada olhando só pra AC, e como as
    // campanhas do convite nunca foram provisionadas o lote morria com 0
    // processados — a checagem por pessoa lá embaixo nunca chegava a rodar.
    // Era isso que fazia o cron logar "sending es batch=300" a cada 5 minutos e
    // não enviar nada, sem deixar rastro no email_dispatch_log.
    if (!campaignId && !dryRun) {
        let resendCobre = false;
        // Só faz sentido consultar a cota do Resend se o convite pode sair por
        // ele. Com BLAST_APP_VIA=ac a resposta é sempre não, e perguntar levaria
        // o lote a avançar sem campanha na AC pra depois pular pessoa por pessoa
        // em `status.skipped` — o mesmo desaparecimento silencioso que já custou
        // 8 dias de convite parado.
        if (BLAST_APP_VIA === 'resend') {
            try {
                const d = await require('../services/email-router').decide(BLAST_CATEGORY, audience.length || 1);
                resendCobre = d.provedor === 'resend' || d.provedor === 'parcial';
            } catch (_) { resendCobre = false; }
        }
        if (!resendCobre) {
            status.errors.push(`Sem campanha na AC para ${language} e sem cota no Resend — nada a fazer.`);
            status.running = false;
            status.finishedAt = new Date().toISOString();
            console.log(`[blast-app] abortado lang=${language}: sem campanha na AC e sem cota no Resend`);
            return;
        }
        console.log(`[blast-app] lang=${language} sem campanha na AC — seguindo 100% pelo Resend`);
    }

    async function syncWithRetry(lead, tries = 4) {
        for (let attempt = 1; attempt <= tries; attempt++) {
            const id = await acService.syncContact(lead.email, lead.name, lead.phone);
            if (id) return id;
            if (attempt < tries) await new Promise(r => setTimeout(r, 1200 * attempt));
        }
        return null;
    }

    async function resolveContactId(lead) {
        try {
            const c = await acService.findContactByEmail(lead.email);
            if (c && c.id) return c.id;
        } catch (_) { /* fall through */ }
        return await syncWithRetry(lead);
    }

    /**
     * Tenta pelo Resend. `false` = o chamador segue pela AC.
     *
     * Os placeholders %EMAIL% e %UNSUBSCRIBELINK% no HTML eram trocados pela
     * AC. Mandando por fora, quem troca é `aplicaPlaceholders` — e o
     * descadastro em particular não pode sumir, senão o e-mail vai sem opt-out
     * e a entrega do domínio cai junto.
     */
    async function enviaPeloResend(lead) {
        if (BLAST_APP_VIA !== 'resend') return false;
        try {
            const router = require('../services/email-router');
            const d = await router.decide(BLAST_CATEGORY, 1);
            if (d.provedor !== 'resend' && d.provedor !== 'parcial') {
                // Este ramo era o único que devolvia false sem dizer nada, e foi
                // exatamente onde o lote inteiro desapareceu: 300 pessoas
                // processadas, nenhuma linha no log e nenhuma pista. Caminho
                // silencioso em código de envio custa mais caro que o log.
                console.log(`📧 convite console: roteador mandou pra ${d.provedor} (${d.classe}) — ${d.motivo}`);
                return false;
            }

            const { aplicaPlaceholders } = require('../services/copy-esteiras');
            const dados = { email: lead.email, nome: lead.name };
            const unsub = require('./tinder-spy').unsubUrl(lead.email);
            const html = aplicaPlaceholders(buildEmailHtml(language), { ...dados, unsubUrl: unsub });

            const r = await require('../services/resend-blast').sendBlast({
                to: lead.email,
                subject: aplicaPlaceholders(SUBJECTS[language] || SUBJECTS.en, dados),
                html,
                language,
                emailNum: 1,
                category: BLAST_CATEGORY,
                headers: {
                    'List-Unsubscribe': `<${unsub}>`,
                    'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
                },
            });
            if (r.sent) return true;
            console.log(`📧 convite console ${lead.email}: Resend não enviou (${r.reason}) — indo pela AC`);
        } catch (err) {
            console.log(`📧 convite console ${lead.email}: roteador falhou (${err.message}) — indo pela AC`);
        }
        return false;
    }

    async function worker() {
        while (status.running && i < audience.length) {
            const idx = i++;
            const lead = audience[idx];
            try {
                if (dryRun) {
                    await new Promise(r => setTimeout(r, 50));
                } else {
                    if (!isValidEmailFormat(lead.email)) {
                        status.failed++;
                        status.invalid = (status.invalid || 0) + 1;
                        if (status.errors.length < 50) status.errors.push(`${lead.email}: invalid format (removed)`);
                        await pool.queryRetry(`
                            INSERT INTO email_dispatch_log (email, category, language, email_num, status, batch_id, dispatched_at)
                            VALUES ($1, '${BLAST_CATEGORY}', $2, 1, 'invalid', $3, NOW())
                            ON CONFLICT (email, category, language, email_num) DO UPDATE SET status='invalid', batch_id=$3
                        `, [lead.email, language, batchId]).catch(() => {});
                        continue;
                    }

                    // Higiene reconferida AGORA, não só quando a lista nasceu.
                    // A audiência sai sem LIMIT (12 mil compradores) e o lote
                    // leva horas pra drenar, então validação que chega no meio
                    // da corrida não alcança a fotografia. Em 05/09 chegou um
                    // lote do MillionVerifier às 06:00 e o envio das 08:00 foi
                    // pra 2.328 daqueles endereços — 37% do volume da hora, num
                    // dia que fechou 6,6% de bounce.
                    const veto = await blastGuard.bloqueado(lead.email);
                    if (veto) {
                        status.skipped++;
                        status.higiene = (status.higiene || 0) + 1;
                        await pool.queryRetry(`
                            INSERT INTO email_dispatch_log (email, category, language, email_num, status, batch_id, dispatched_at)
                            VALUES ($1, '${BLAST_CATEGORY}', $2, 1, 'invalid', $3, NOW())
                            ON CONFLICT (email, category, language, email_num) DO UPDATE SET status='invalid', batch_id=$3
                        `, [lead.email, language, batchId]).catch(() => {});
                        continue;
                    }

                    // Resend primeiro (ver email-router.js). O convite é alta
                    // intenção — vai pra quem JÁ comprou — então ele tem
                    // prioridade na cota do aquecimento, à frente do blast
                    // frio. Só cai na AC se o Resend não enviar, e aí o
                    // caminho abaixo segue igual ao que sempre foi.
                    //
                    // Vale pelo caminho mais curto também: pela AC cada convite
                    // custa sincronizar contato, inscrever em lista, disparar
                    // campanha e desinscrever — quatro chamadas que podem dar
                    // 5xx e derrubar o envio. Pelo Resend é uma.
                    if (await enviaPeloResend(lead)) {
                        await pool.queryRetry(`
                            INSERT INTO email_dispatch_log (email, category, language, email_num, status, batch_id, dispatched_at, sent_at)
                            VALUES ($1, '${BLAST_CATEGORY}', $2, 1, 'sent', $3, NOW(), NOW())
                            ON CONFLICT (email, category, language, email_num) DO UPDATE
                            SET status='sent', batch_id=$3, sent_at=NOW()
                        `, [lead.email, language, batchId]).catch(() => {});
                        status.success++;
                        status.viaResend = (status.viaResend || 0) + 1;
                        continue;
                    }

                    // Resend não pegou e não há campanha na AC pra cair: deixa
                    // a pessoa na fila em vez de contar erro. Acontece quando a
                    // cota do aquecimento acaba no meio do lote — sem esta
                    // saída, o resto do lote viraria uma sequência de
                    // campaign_send falhando por campaignId ausente.
                    if (!BLAST_ASSETS[language]?.campaignId) {
                        status.skipped = (status.skipped || 0) + 1;
                        continue;
                    }

                    const contactId = await resolveContactId(lead);
                    if (!contactId) {
                        status.failed++;
                        status.softFailed = (status.softFailed || 0) + 1;
                        if (status.errors.length < 50) status.errors.push(`${lead.email}: AC sync 5xx (left in audience)`);
                        await new Promise(r => setTimeout(r, 400));
                        continue;
                    }

                    if (listId) {
                        let subOk = false;
                        for (let a = 1; a <= 4 && !subOk; a++) {
                            subOk = await acService.subscribeToList(contactId, listId);
                            if (!subOk && a < 4) await new Promise(r => setTimeout(r, 1200 * a));
                        }
                        if (!subOk) {
                            status.failed++;
                            status.softFailed = (status.softFailed || 0) + 1;
                            if (status.errors.length < 50) status.errors.push(`${lead.email}: AC subscribe 5xx (left in audience)`);
                            await new Promise(r => setTimeout(r, 400));
                            continue;
                        }
                    }

                    const sendRes = await acApiV1Get('campaign_send', {
                        email: lead.email, campaignid: campaignId, messageid: 0, type: 'mime', action: 'send',
                    });
                    if (sendRes.result_code !== 1) throw new Error(sendRes.result_message || 'campaign_send failed');
                    if (listId) await acService.unsubscribeFromList(contactId, listId);
                    else await acService.unsubscribeOnlyByEmail(lead.email);
                }

                await pool.queryRetry(`
                    INSERT INTO email_dispatch_log (email, category, language, email_num, status, batch_id, dispatched_at, sent_at)
                    VALUES ($1, '${BLAST_CATEGORY}', $2, 1, 'sent', $3, NOW(), NOW())
                    ON CONFLICT (email, category, language, email_num) DO UPDATE
                    SET status='sent', batch_id=$3, sent_at=NOW()
                `, [lead.email, language, batchId]).catch(() => {});

                status.success++;
            } catch (err) {
                status.failed++;
                if (status.errors.length < 50) status.errors.push(`${lead.email}: ${err.message}`);
                if (isPermanentSendFailure(err.message)) {
                    status.skipped = (status.skipped || 0) + 1;
                    await pool.queryRetry(`
                        INSERT INTO email_dispatch_log (email, category, language, email_num, status, batch_id, dispatched_at)
                        VALUES ($1, '${BLAST_CATEGORY}', $2, 1, 'skipped', $3, NOW())
                        ON CONFLICT (email, category, language, email_num) DO UPDATE SET status='skipped', batch_id=$3
                    `, [lead.email, language, batchId]).catch(() => {});
                } else {
                    status.softFailed = (status.softFailed || 0) + 1;
                }
            } finally {
                status.processed++;
                status.lastUpdate = new Date().toISOString();
            }
            await new Promise(r => setTimeout(r, 400));
        }
    }

    const workers = Array.from({ length: concurrency }, () => worker());
    await Promise.all(workers);

    status.running = false;
    status.finishedAt = new Date().toISOString();
    console.log(`[blast-app] done lang=${language} sent=${status.success} failed=${status.failed}`
        + ` pulados=${status.skipped || 0} viaResend=${status.viaResend || 0} processados=${status.processed || 0}/${audience.length}`);
}

// ==================== AUTO-DRIVER (cron) ====================

async function lastSentAt(language) {
    const r = await pool.queryRetry(
        `SELECT MAX(sent_at) AS last FROM email_dispatch_log
         WHERE category = $1 AND language = $2 AND status = 'sent'`,
        [BLAST_CATEGORY, language]
    );
    return r.rows[0]?.last ? new Date(r.rows[0].last) : null;
}

// Cron: retoma o disparo p/ compradores em LOTES ESPAÇADOS (proteger a
// entregabilidade da base mais valiosa). No-op a menos de BLAST_APP_AUTO=1.
// Processa es primeiro, depois en. Ex.: 800 a cada 120min => ~9,6k/dia.
async function autoDriveApp() {
    if (process.env.BLAST_APP_AUTO !== '1') return;
    try {
        await loadAssetsFromDb();
        const gapMin = Math.max(parseInt(process.env.BLAST_APP_GAP_MIN || '120', 10), 1);
        const batchLimit = Math.max(parseInt(process.env.BLAST_APP_BATCH || '800', 10), 50);
        const concurrency = Math.min(Math.max(parseInt(process.env.BLAST_APP_CONCURRENCY || '2', 10), 1), 4);

        // O Resend não precisa de nada provisionado na AC: a copy é montada
        // aqui (buildEmailHtml) e o envio é uma chamada só. A AC precisa de
        // lista, mensagem e campanha criadas antes.
        const resendCobre = BLAST_APP_VIA !== 'resend' ? false : await require('../services/email-router')
            .decide(BLAST_CATEGORY, 1)
            .then(d => d.provedor === 'resend' || d.provedor === 'parcial')
            .catch(() => false);

        for (const lang of ['es', 'en']) {
            if (blastStatus[lang].running) continue;
            // Este `continue` é o motivo real de o convite nunca ter saído: a
            // tabela `blast_assets_app` está vazia (a campanha na AC nunca foi
            // provisionada), então os dois idiomas eram pulados — mesmo com
            // BLAST_APP_AUTO=1, ligar a env não mandava nada. Agora a exigência
            // vale só pro caminho da AC, que é quem depende do campaignId.
            if (!BLAST_ASSETS[lang]?.campaignId && !resendCobre) {
                console.log(`[blast-app-auto] ${lang} sem campanha na AC e sem cota no Resend — aguardando`);
                continue;
            }
            const last = await lastSentAt(lang);
            if (last && (Date.now() - last.getTime()) < gapMin * 60 * 1000) continue; // throttle global (qualquer idioma reinicia o relógio)
            const audience = await getBlastAudience(lang, batchLimit);
            if (!audience.length) continue;

            const batchId = `blast_app_auto_${Date.now()}_${lang}`;
            blastStatus[lang] = {
                ...emptyStatus(), running: true, language: lang, emailNum: 1,
                total: audience.length, startedAt: new Date().toISOString(),
                lastUpdate: new Date().toISOString(), batchId,
            };
            console.log(`[blast-app-auto] sending ${lang} batch=${audience.length}`);
            await runBlast(lang, audience, batchId, false, concurrency);
            return; // um lote por tick p/ respeitar o gap
        }
    } catch (e) {
        console.error('[blast-app-auto] error:', e.message);
    }
}

module.exports = router;
module.exports.autoDriveApp = autoDriveApp;
