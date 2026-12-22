'use strict';

/**
 * Régua de ATIVAÇÃO de acesso.
 *
 * Problema: ~67% de quem compra nunca entra no console. O delivery-watchdog só
 * garante que o e-mail de acesso SAIU; o activation-nudge do console só alcança
 * quem JÁ criou conta. Ninguém persegue o comprador que pagou e nunca acessou.
 *
 * Este serviço faz isso: enquanto o comprador não tiver conta no console, manda
 * o link de acesso de novo — e de novo — num ritmo front-loaded, parando na
 * hora em que ele entra (cria a conta). Reusa a ação `resend_access` da ponte
 * funnel→console (mesma que o CRM usa): com conta vira login de 1 clique, sem
 * conta vira link de cadastro. Então um só caminho cobre os dois casos.
 *
 * Por que não é spam: para assim que a pessoa acessa; respeita teto de toques;
 * respeita janela (não insiste pra sempre); pula endereço que o validador
 * (MillionVerifier/ZeroBounce) já marcou como inválido no cache email_validation;
 * a supressão (bounce/spam) vive no mailer do console; e exclui quem pediu
 * reembolso ou deu chargeback.
 *
 * Config:
 *   ACCESS_ACTIVATION_ENABLED  '1' liga (default DESLIGADO — é e-mail em volume).
 *   ACCESS_ACTIVATION_MIN      intervalo do tick em minutos (default 30).
 *   ACCESS_ACTIVATION_MAX      teto de toques por comprador (default 6).
 *   ACCESS_ACTIVATION_JANELA   dias de compra pra trás que ainda valem (default 16).
 *   ACCESS_ACTIVATION_DAILY    piso de 350/dia no modo rápido.
 *   ACCESS_ACTIVATION_FAST     '0' desliga a cadência curta e volta aos gaps em dias.
 *   ACCESS_ACTIVATION_GAPS_HOURS  intervalos em horas (default "4,10,24,48,72,120").
 *
 * O follow-up sai pelo Resend transacional (DELIVERY_FROM), com texto novo a
 * cada toque. O link vem da ação access_link, que não dispara o e-mail genérico
 * do console. Se o Resend falhar, cai no resend_access antigo.
 */

const pool = require('../database');
const zapi = require('./zapi-sender');
const resendMailer = require('./resend-mailer');
const { fixEmailTypo } = require('../lib/email-typo');
const cadence = require('./access-activation-copy');

// Mensagem de acesso por WhatsApp (2º canal) — curta, com o link de 1 clique.
function waMensagem(lang, url) {
    const L = {
        pt: `✅ Seu acesso ao ZapSpy.ai está pronto!\n\nEntre com 1 clique:\n${url}\n\nSuas análises e relatórios estão te esperando no painel.`,
        es: `✅ ¡Tu acceso a ZapSpy.ai está listo!\n\nEntra con 1 clic:\n${url}\n\nTus análisis e informes te esperan en el panel.`,
        en: `✅ Your ZapSpy.ai access is ready!\n\nTap to log in:\n${url}\n\nYour analyses and reports are waiting in your dashboard.`,
        fr: `✅ Votre accès ZapSpy.ai est prêt !\n\nConnectez-vous en 1 clic :\n${url}\n\nVos analyses et rapports vous attendent dans le tableau de bord.`,
        it: `✅ Il tuo accesso a ZapSpy.ai è pronto!\n\nAccedi con 1 tocco:\n${url}\n\nLe tue analisi e i report ti aspettano nel pannello.`,
        de: `✅ Ihr ZapSpy.ai-Zugang ist bereit!\n\nMit 1 Klick einloggen:\n${url}\n\nIhre Analysen und Berichte warten im Dashboard.`,
    };
    return L[lang] || L.en;
}
function waToques() { const n = parseInt(process.env.ACCESS_ACTIVATION_WA_TOUCHES || '2', 10); return Number.isFinite(n) && n >= 0 ? n : 2; }
function smsToques() { const n = parseInt(process.env.ACCESS_ACTIVATION_SMS_TOUCHES || '1', 10); return Number.isFinite(n) && n >= 0 ? n : 1; }

// Produtos de ENTRADA (os mesmos do delivery-watchdog). Só comprador de front
// recebe link de acesso; crédito/boost/upsell têm entrega própria e vão pra
// quem já tem acesso — insistir com eles seria a mensagem errada.
const FRONT = new Set(['zapspy.ai', 'x ai monitor', 'gramscope', 'lovescope', 'gram detect', 'tinder detect', 'gram espião', 'gram espiao', 'whats spy']);
const FRONT_SQL = "('zapspy.ai','x ai monitor','gramscope','lovescope','gram detect','tinder detect','gram espião','gram espiao','whats spy')";

function ligado() { return process.env.ACCESS_ACTIVATION_ENABLED === '1'; }
function tickMin() { const n = parseInt(process.env.ACCESS_ACTIVATION_MIN || '30', 10); return Number.isFinite(n) && n >= 1 ? n : 30; }
function maxToques() {
    const n = parseInt(process.env.ACCESS_ACTIVATION_MAX || '6', 10);
    const base = Number.isFinite(n) && n >= 1 ? n : 6;
    if (!cadence.fast()) return base;
    return Math.max(base, 6);
}
function janelaDias() { const n = parseInt(process.env.ACCESS_ACTIVATION_JANELA || '16', 10); return Number.isFinite(n) && n >= 1 ? n : 16; }
function tetoDia() { return cadence.tetoDia(); }
function graceHoras() { return cadence.graceHoras(); }
const DELIVERY_FROM = (process.env.DELIVERY_FROM || '').trim() || undefined;

async function garanteTabela() {
    await pool.query(`
        CREATE TABLE IF NOT EXISTS access_activation (
            email      text PRIMARY KEY,
            touches    int  NOT NULL DEFAULT 0,
            first_at   timestamptz NOT NULL DEFAULT now(),
            last_at    timestamptz,
            done_at    timestamptz
        )
    `).catch((e) => console.error('[ativacao] tabela:', e.message));
    await pool.query(`
        CREATE TABLE IF NOT EXISTS access_activation_log (
            id      bigserial PRIMARY KEY,
            email   text NOT NULL,
            sent_at timestamptz NOT NULL DEFAULT now()
        )
    `).catch((e) => console.error('[ativacao] log:', e.message));
    await pool.query(`CREATE INDEX IF NOT EXISTS access_activation_log_sent ON access_activation_log (sent_at)`).catch(() => {});
}

// Ponte funnel→console (mesma usada pelo CRM). Inline pra o serviço ser auto-contido.
async function resendAccess(email, lang) {
    const url = (process.env.SUPPORT_ACTIONS_URL || '').trim();
    const tok = (process.env.SUPPORT_ACTIONS_TOKEN || '').trim();
    if (!url || !tok) return { ok: false, reason: 'nao_configurado' };
    try {
        const ctrl = new AbortController();
        const tm = setTimeout(() => ctrl.abort(), 15000);
        const r = await fetch(url, {
            method: 'POST',
            headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'resend_access', email, lang }),
            signal: ctrl.signal,
        });
        clearTimeout(tm);
        return await r.json().catch(() => ({ ok: false, reason: 'resposta_invalida' }));
    } catch (e) {
        return { ok: false, reason: e.name === 'AbortError' ? 'timeout' : e.message };
    }
}

// Link de 1 clique SEM disparar o e-mail genérico do console. O follow-up
// escreve o próprio texto, senão os 6 toques seriam a mesma mensagem.
async function accessLink(email, lang) {
    const url = (process.env.SUPPORT_ACTIONS_URL || '').trim();
    const tok = (process.env.SUPPORT_ACTIONS_TOKEN || '').trim();
    if (!url || !tok) return null;
    try {
        const ctrl = new AbortController();
        const tm = setTimeout(() => ctrl.abort(), 12000);
        const r = await fetch(url, {
            method: 'POST',
            headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'access_link', email, lang }),
            signal: ctrl.signal,
        });
        clearTimeout(tm);
        const j = await r.json().catch(() => ({}));
        return j && j.url ? j.url : null;
    } catch (_e) { return null; }
}

async function enviaFollowup(email, lang, touch, url) {
    if (!resendMailer.isConfigured() || !url) return { sent: false, reason: 'resend_indisponivel' };
    const msg = cadence.renderFollowup(lang || 'en', touch, url);
    return resendMailer.sendResendEmail({
        to: email,
        subject: msg.subject,
        html: msg.html,
        text: msg.text,
        from: DELIVERY_FROM,
    });
}

/**
 * Compradores de front que ainda NÃO acessaram (sem conta no console), dentro
 * da janela, que já passaram da carência inicial (ACCESS_ACTIVATION_GRACE_HOURS;
 * deixa o acesso normal rolar primeiro), sem reembolso/chargeback. Traz o estado
 * da régua pra decidir, em JS, quem está na hora do próximo toque (gap variável
 * não cabe bem em SQL).
 */
async function candidatos() {
    const r = await pool.query(`
        WITH b AS (
            SELECT DISTINCT ON (lower(t.email))
                   lower(t.email) AS email,
                   COALESCE(NULLIF(l.funnel_language, ''), 'en') AS lang,
                   NULLIF(regexp_replace(COALESCE(l.whatsapp, ''), '[^0-9]', '', 'g'), '') AS whatsapp,
                   t.created_at
              FROM transactions t
              LEFT JOIN leads l ON lower(l.email) = lower(t.email)
             WHERE t.status = 'approved'
               AND t.email IS NOT NULL AND t.email <> ''
               AND t.created_at > NOW() - ($1 || ' days')::interval
               AND t.created_at < NOW() - (${graceHoras()} || ' hours')::interval
               AND lower(t.product) IN ${FRONT_SQL}
             ORDER BY lower(t.email), t.created_at DESC
        )
        SELECT b.email, b.lang, b.whatsapp, a.touches, a.last_at, a.done_at
          FROM b
          LEFT JOIN zapspy_users u ON lower(u.email) = b.email
          LEFT JOIN access_activation a ON a.email = b.email
         WHERE u.id IS NULL
           AND COALESCE(a.done_at, NULL) IS NULL
           AND COALESCE(a.touches, 0) < $2
           AND NOT EXISTS (
                SELECT 1 FROM transactions x
                 WHERE lower(x.email) = b.email
                   AND x.status IN ('chargeback', 'refunded')
           )
           -- Higiene: pula quem o validador (MillionVerifier/ZeroBounce) já marcou
           -- como NÃO-enviável. O dado existe no cache; sem isto a régua queimava
           -- toque (e reputação) em endereço comprovadamente inválido. Não-validado
           -- passa normalmente (mesma regra dos blasts: blast-guard.hygieneClause).
           AND NOT EXISTS (
                SELECT 1 FROM email_validation ev
                 WHERE ev.email = b.email AND ev.sendable = false
           )
         ORDER BY COALESCE(a.touches, 0) ASC, b.created_at ASC
    `, [String(janelaDias()), maxToques()]).catch((e) => {
        console.error('[ativacao] consulta falhou:', e.message);
        return { rows: [] };
    });
    return r.rows;
}

function naHora(row, gapsMs) { return cadence.naHora(row, gapsMs); }

async function marcaConta(email) {
    // Quem acessou (criou conta) desde o último tick: fecha a régua.
    await pool.query(`
        UPDATE access_activation a SET done_at = now()
         WHERE a.done_at IS NULL
           AND EXISTS (SELECT 1 FROM zapspy_users u WHERE lower(u.email) = a.email)
    `).catch(() => {});
}

async function registraToque(email) {
    await pool.query(`
        INSERT INTO access_activation (email, touches, first_at, last_at)
             VALUES ($1, 1, now(), now())
        ON CONFLICT (email) DO UPDATE
                SET touches = access_activation.touches + 1,
                    last_at = now()
    `, [email]).catch((e) => console.error('[ativacao] registra:', e.message));
}

// Falha de envio (ex.: endereço suprimido): marca last_at SEM gastar toque, pra
// o recuo do gap valer e não ficarmos reavaliando o mesmo e-mail a cada tick.
async function registraFalha(email) {
    await pool.query(`
        INSERT INTO access_activation (email, touches, first_at, last_at)
             VALUES ($1, 0, now(), now())
        ON CONFLICT (email) DO UPDATE SET last_at = now()
    `, [email]).catch(() => {});
}

async function roda() {
    if (!ligado()) return { skipped: 'desligado' };
    await garanteTabela();
    await marcaConta(); // fecha quem já entrou

    const G = cadence.gapsMsList();
    // Teto de 24h conta e-mails de verdade. Com intervalo de 4h a mesma pessoa
    // pode receber mais de um, e contar last_at subestimaria o volume.
    const jaHoje = await pool.query(
        `SELECT count(*)::int n FROM access_activation_log WHERE sent_at > now() - interval '24 hours'`,
    ).then((r) => Number(r.rows[0]?.n || 0)).catch(() => 0);
    const teto = Math.max(0, tetoDia() - jaHoje);

    const linhas = (await candidatos()).filter((r) => naHora(r, G));
    if (!linhas.length) return { devidos: 0 };

    let enviados = 0, falhas = 0, pulados = 0, waEnviados = 0, smsEnviados = 0;
    const motivos = {};
    for (const l of linhas) {
        if (enviados >= teto) { pulados++; continue; } // teto de 24h: resto espera o próximo tick
        // Corrige typo óbvio no e-mail (gmail.co, .con, gmial…) ANTES de enviar:
        // comprador que errou o e-mail no checkout nunca recebeu o acesso. Só
        // correção segura de provedor grande; na dúvida, mantém o original.
        const sendEmail = fixEmailTypo(l.email) || l.email;
        const lang = l.lang || 'en';
        const touch = Number(l.touches || 0);
        let url = await accessLink(sendEmail, lang);
        let emailOk = false;
        let r = null;
        if (url) {
            const sent = await enviaFollowup(sendEmail, lang, touch, url);
            emailOk = !!sent.sent;
            if (!emailOk) r = { reason: sent.reason || 'resend' };
        }
        if (!emailOk) {
            r = await resendAccess(sendEmail, lang);
            emailOk = !!(r && (r.ok || r.sent));
            if (!url && r && r.url) url = r.url;
        }

        // 2º canal: WhatsApp pro número do PRÓPRIO comprador (leads.whatsapp), com
        // o MESMO link de 1 clique — INDEPENDENTE do e-mail: o WhatsApp é o backup
        // pra quem o e-mail não alcança (spam/bounce). O `url` volta mesmo quando
        // o e-mail falha. Só nos primeiros toques. Fail-open.
        let waOk = false;
        try {
            if (l.whatsapp && url && zapi.isEnabled() && Number(l.touches || 0) < waToques()) {
                const w = await zapi.sendText(l.whatsapp, waMensagem(l.lang || 'en', url));
                waOk = !!w.sent;
                if (w.sent) {
                    try { require('./zapi-log').recordSend({ messageId: w.id, phone: l.whatsapp, email: l.email, kind: 'access' }); } catch (_e) {}
                }
            }
        } catch (_e) { /* nunca derruba a régua */ }

        // SMS de acesso via AC (sem risco de ban) — só pra NÃO-acessor com número,
        // nos primeiros toques (controla custo). Fire dentro do mesmo toque.
        try {
            if (l.whatsapp && url && Number(l.touches || 0) < smsToques()) {
                const smsSvc = require('./access-sms-ac');
                if (smsSvc.enabled()) {
                    const sres = await smsSvc.sendAccessSms({ email: l.email, phone: l.whatsapp, link: url });
                    if (sres.sent) smsEnviados++;
                }
            }
        } catch (_e) { /* idem */ }

        if (emailOk || waOk) {
            await registraToque(l.email);
            if (emailOk) {
                enviados++;
                await pool.query(
                    `INSERT INTO access_activation_log (email, sent_at) VALUES ($1, now())`,
                    [l.email],
                ).catch(() => {});
            }
            if (waOk) waEnviados++;
        } else {
            await registraFalha(l.email);
            falhas++;
            const m = (r && r.reason) || 'desconhecido';
            motivos[m] = (motivos[m] || 0) + 1;
        }
    }

    if (enviados || falhas || waEnviados || smsEnviados) {
        const det = Object.keys(motivos).length
            ? ` motivos=[${Object.entries(motivos).map(([k, v]) => `${k}:${v}`).join(', ')}]` : '';
        console.log(`✉️ [ativacao] devidos=${linhas.length} enviados=${enviados}`
            + ` wa=${waEnviados} sms=${smsEnviados} falhas=${falhas} pulados_teto=${pulados}${det}`);
    }
    return { devidos: linhas.length, enviados, wa: waEnviados, sms: smsEnviados, falhas, pulados };
}

let rodando = false;
async function tick() {
    if (rodando) return;
    rodando = true;
    try { await roda(); }
    catch (e) { console.error('[ativacao] erro:', e.message); }
    finally { rodando = false; }
}

function startAutoDrive() {
    if (!ligado()) {
        console.log('[ativacao] desligado (defina ACCESS_ACTIVATION_ENABLED=1 pra ligar)');
        return;
    }
    const horas = cadence.gapsMsList().map((ms) => Math.round((ms / 3600000) * 10) / 10);
    console.log(`[ativacao] régua de acesso ativa: a cada ${tickMin()}min,`
        + ` carência ${graceHoras()}h, até ${maxToques()} toques, janela ${janelaDias()}d,`
        + ` gaps ${horas.join('/')}h, teto ${tetoDia()}/dia`);
    setInterval(tick, tickMin() * 60 * 1000);
    setTimeout(tick, 90 * 1000);
}

module.exports = { roda, tick, startAutoDrive, FRONT, graceHoras, naHora, renderFollowup: cadence.renderFollowup };
