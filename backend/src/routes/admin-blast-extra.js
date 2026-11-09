/**
 * Dois disparos extras:
 *  1) Cross-sell: comprou Gram Detect, NÃO comprou ZapSpy → funil Zap
 *  2) Clickers: veio de e-mail (utm blast) nos últimos 21d e não comprou
 *
 * Ciclo AC lista → envia → tira. Auto: BLAST_CROSS_ZAP_AUTO / BLAST_CLICKERS_AUTO
 * (ligados por padrão; =0 desliga).
 */

const express = require('express');
const router = express.Router();
const { authenticateToken } = require('../middleware');
const pool = require('../database');
const acService = require('../services/activecampaign');
const blastGuard = require('../services/blast-guard');
const appSettings = require('../services/app-settings');
const { BLAST_FROM_EMAIL } = require('../services/blast-sender');
const { AC_API_URL, AC_API_KEY } = require('../config');
const { baseLinks } = require('../lib/link-base');

// Antes do primeiro uso de proposito: os destinos de remarketing sao montados
// no topo do modulo, e `const` nao hoista valor — declarar depois quebra o load.
const TRACKING_BASE = baseLinks();

// Mesmo fuso do blast-guard: o teto do dia precisa virar no mesmo instante nos
// dois, senao um libera lote e o outro barra.
const TZ = process.env.APP_TZ || 'America/Sao_Paulo';

const AD_TOKEN = (process.env.UPSELL_AD_TOKEN || '').trim();
const PREVIEW_KEY = process.env.BLAST_V3_PREVIEW_KEY || 'preview-v3-2026';
const INSTA_TX = `(product ILIKE '%gram detect%' OR product ILIKE '%gram esp%')`;
const CREDITS_TX = `(product ILIKE '%credit%' OR product ILIKE '%crédit%' OR product ILIKE '%crédito%' OR product ILIKE '%crediti%')`;
// 'holdout' entra aqui porque quem foi retido no controle NAO pode reaparecer na
// audiencia do dia seguinte: se reaparecesse, receberia o e-mail e o grupo de
// controle se dissolveria sozinho, sem ninguem notar.
const TERMINAL = "('sent','invalid','skipped','error','holdout')";
const LANGS = ['en', 'es'];

const ZAP_URL = {
    en: `${TRACKING_BASE}/ingles/remarketing/offer/`,
    es: `${TRACKING_BASE}/espanhol/remarketing/offer/`,
};

function emptyStatus() {
    return {
        running: false, language: null, emailNum: 1, total: 0, processed: 0, success: 0, failed: 0,
        invalid: 0, skipped: 0, softFailed: 0,
        startedAt: null, finishedAt: null, lastUpdate: null, errors: [], batchId: null,
    };
}

async function parseAc(r) {
    const text = await r.text();
    if (!text) return { result_code: 0, result_message: 'empty' };
    try { return JSON.parse(text); } catch { return { result_code: 0, result_message: text.slice(0, 200) }; }
}
async function acGet(action, params = {}) {
    const qs = new URLSearchParams({ api_key: AC_API_KEY, api_action: action, api_output: 'json', ...params });
    return parseAc(await fetch(`${AC_API_URL}/admin/api.php?${qs}`));
}
async function acPost(action, formData) {
    const url = `${AC_API_URL}/admin/api.php?api_action=${action}&api_output=json`;
    const body = new URLSearchParams({ api_key: AC_API_KEY, ...formData });
    return parseAc(await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: body.toString() }));
}
function validEmail(email) {
    if (!email || typeof email !== 'string') return false;
    const e = email.trim();
    return e.length >= 6 && e.length <= 254 && /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(e) && !e.includes('..');
}
function permanentFail(msg) {
    return /not to receive|unsubscrib|does not exist|no longer|invalid email|hard bounce|bounce/i.test(msg || '');
}

function htmlShell(greeting, paragraphs, cta, href, signoff, pixel = '') {
    const ps = paragraphs.map(s => `<p>${s}</p>`).join('\n');
    return `<!DOCTYPE html><html><head><meta charset="utf-8"></head>
<body style="margin:0;padding:0;background:#f4f4f4;font-family:Arial,Helvetica,sans-serif;">
<table width="100%" style="background:#f4f4f4;"><tr><td align="center" style="padding:20px 10px;">
<table width="600" style="background:#fff;border-radius:4px;">
<tr><td style="padding:40px;color:#333;font-size:15px;line-height:1.6;">
<p>${greeting}</p>${ps}
<table cellpadding="0" cellspacing="0" style="margin:25px auto;"><tr><td style="background:#1a56db;border-radius:4px;">
<a href="${href}" style="display:inline-block;padding:14px 30px;color:#fff;text-decoration:none;font-weight:bold;">${cta}</a>
</td></tr></table>
<p>${signoff}</p>
</td></tr>
<tr><td style="padding:20px 40px 30px;color:#999;font-size:11px;text-align:center;">
<p>ZapSpy.ai, Av. Rivadavia 10219, C1408 Buenos Aires, AR</p>
<p><a href="%UNSUBSCRIBELINK%" style="color:#999;">Unsubscribe</a></p>
</td></tr></table></td></tr></table>${pixel}</body></html>`;
}

// Rastreio próprio: o do AC não chega no nosso banco, e sem isto não há como
// saber se o disparo funcionou nem realimentar os segmentos por engajamento.

function trackedHref(url, category, language) {
    const qs = new URLSearchParams({ e: '%EMAIL%', c: category, l: language, n: '1', url });
    return `${TRACKING_BASE}/t/click?${qs.toString().replace(/%25EMAIL%25/g, '%EMAIL%')}`;
}

function openPixel(category, language) {
    return `<img src="${TRACKING_BASE}/t/open?e=%EMAIL%&c=${category}&l=${language}&n=1" width="1" height="1" style="display:none;border:0;height:1px;width:1px;" alt="" />`;
}

function buildUrl(base, source, campaign, content) {
    const p = new URLSearchParams({
        email: '%EMAIL%', utm_source: source, utm_medium: 'email',
        utm_campaign: campaign, utm_content: content, src: source,
    });
    if (AD_TOKEN) p.set('utm_term', AD_TOKEN);
    return `${base}?${p.toString().replace(/%25EMAIL%25/g, '%EMAIL%')}`;
}

// ---------- CROSS ZAP ----------
const CROSS = {
    category: 'blast_cross_zap_v1',
    table: 'blast_assets_cross_zap',
    assets: { en: {}, es: {} },
    status: { en: emptyStatus(), es: emptyStatus() },
    copy: {
        en: {
            subject: 'You unlocked Instagram — the phone checker is waiting',
            greeting: 'Hi %FIRSTNAME%,',
            paragraphs: [
                `You already used Gram Detect. There's a second tool in your account you haven't opened: ZapSpy, the phone-number scan.`,
                `Same idea, different network — activity patterns on a number, saved to your account, covered by the same guarantee.`,
                `Takes under a minute. Tap below to run it.`,
            ],
            cta: 'Check A Number',
            signoff: '— The ZapSpy.ai Team',
        },
        es: {
            subject: 'Ya desbloqueaste Instagram — falta el checker de números',
            greeting: 'Hola %FIRSTNAME%,',
            paragraphs: [
                `Ya usaste Gram Detect. Hay una segunda herramienta en tu cuenta que no abriste: ZapSpy, el escaneo de números.`,
                `Misma idea, otra red — patrones de actividad de un número, guardado en tu cuenta, misma garantía.`,
                `Menos de un minuto. Toca abajo para correrlo.`,
            ],
            cta: 'Revisar Un Número',
            signoff: '— El equipo de ZapSpy.ai',
        },
    },
};

function crossHtml(lang) {
    const c = CROSS.copy[lang] || CROSS.copy.en;
    return htmlShell(c.greeting, c.paragraphs, c.cta, buildUrl(ZAP_URL[lang] || ZAP_URL.en, 'email_blast_cross_zap', 'cross_zap', 'cross_zap_1'), c.signoff);
}

// ---------- CROSS GRAM: a mesma cruzada, na direção que faltava ----------
//
// A cruzada acima (comprou Instagram → oferece WhatsApp) rendeu R$9.997 por mil
// enviados, o segundo melhor rendimento de todas as esteiras. A direção inversa
// nunca rodou — e é a que tem público: 7.151 compradores de WhatsApp sem o
// Instagram, contra 2.265 no sentido que já existia. Três vezes mais gente na
// direção que ninguém tinha construído.
//
// Nasce com grupo de controle porque comprador recompra sozinho: sem reter uma
// fatia, o rendimento medido seria a soma do e-mail com o que aconteceria de
// qualquer jeito, e a gente escalaria em cima de um número que não é nosso.
const GRAM_URL = {
    en: 'https://go.zappdetect.com/insta-en/',
    es: 'https://go.zappdetect.com/insta-es/',
};

const CROSS_GRAM = {
    category: 'blast_cross_gram_v1',
    table: 'blast_assets_cross_gram',
    assets: { en: {}, es: {} },
    status: { en: emptyStatus(), es: emptyStatus() },
    copy: {
        en: {
            subject: 'You checked the number — you never checked the account',
            greeting: 'Hi %FIRSTNAME%,',
            paragraphs: [
                `You already ran a number through ZapSpy. There's a second angle in your account you never opened: Gram Detect, the Instagram side.`,
                `It is usually where the other half sits — who they follow, who watches at odd hours, the accounts that come and go from the list.`,
                `Same idea, different network — activity patterns on a profile, saved to your account, covered by the same guarantee. Under a minute.`,
            ],
            cta: 'Check An Instagram',
            signoff: '— The ZapSpy.ai Team',
        },
        es: {
            subject: 'Ya revisaste el número — nunca revisaste la cuenta',
            greeting: 'Hola %FIRSTNAME%,',
            paragraphs: [
                `Ya pasaste un número por ZapSpy. Hay un segundo ángulo en tu cuenta que nunca abriste: Gram Detect, el lado de Instagram.`,
                `Ahí suele estar la otra mitad — a quién sigue, quién mira a horas raras, las cuentas que entran y salen de la lista.`,
                `Misma idea, otra red — patrones de actividad de un perfil, guardado en tu cuenta, misma garantía. Menos de un minuto.`,
            ],
            cta: 'Revisar Un Instagram',
            signoff: '— El equipo de ZapSpy.ai',
        },
    },
};

function crossGramHtml(lang) {
    const c = CROSS_GRAM.copy[lang] || CROSS_GRAM.copy.en;
    return htmlShell(c.greeting, c.paragraphs, c.cta, buildUrl(GRAM_URL[lang] || GRAM_URL.en, 'email_blast_cross_gram', 'cross_gram', 'cross_gram_1'), c.signoff);
}

async function ensureTable(name) {
    await pool.queryRetry(`
        CREATE TABLE IF NOT EXISTS ${name} (
            language VARCHAR(8) PRIMARY KEY,
            list_id INTEGER, message_id INTEGER, campaign_id INTEGER,
            created_at TIMESTAMP DEFAULT NOW(), updated_at TIMESTAMP DEFAULT NOW()
        );`);
}

async function loadAssets(spec) {
    await ensureTable(spec.table);
    const r = await pool.queryRetry(`SELECT language, list_id, message_id, campaign_id FROM ${spec.table}`);
    for (const l of LANGS) spec.assets[l] = {};
    for (const row of r.rows) spec.assets[row.language] = { listId: row.list_id, messageId: row.message_id, campaignId: row.campaign_id };
}

async function createAsset(spec, language, html, subject, listName) {
    await loadAssets(spec);
    if (spec.assets[language]?.campaignId) return spec.assets[language];
    const created = await acService.apiRequest('POST', 'lists', {
        list: {
            name: listName, stringid: listName.toLowerCase().replace(/[^a-z0-9]/g, '-'),
            sender_url: 'https://xaimonitor.com',
            sender_reminder: 'You signed up for ZapSpy monitoring.',
        },
    });
    const listId = created?.list?.id ? parseInt(created.list.id, 10) : null;
    if (!listId) throw new Error(`list create failed ${language}`);
    const msg = { format: 'html', subject, fromemail: BLAST_FROM_EMAIL, fromname: 'ZapSpy.ai', reply2: BLAST_FROM_EMAIL, html, textcopy: '', charset: 'utf-8', encoding: 'quoted-printable', priority: '0' };
    msg[`p[${listId}]`] = String(listId);
    const mr = await acPost('message_add', msg);
    if (!mr?.id) throw new Error(`message_add failed: ${mr?.result_message}`);
    const messageId = parseInt(mr.id, 10);
    const sdate = new Date().toISOString().slice(0, 19).replace('T', ' ');
    const cp = { type: 'single', name: `${listName} #1`, sdate, status: '0', public: '1', tracklinks: 'all', trackreads: '1', htmlunsub: '1', textunsub: '1' };
    cp[`p[${listId}]`] = String(listId);
    cp[`m[${messageId}]`] = '100';
    const cr = await acPost('campaign_create', cp);
    if (!cr?.id) throw new Error(`campaign_create failed: ${cr?.result_message}`);
    const campaignId = parseInt(cr.id, 10);
    await pool.queryRetry(`
        INSERT INTO ${spec.table} (language, list_id, message_id, campaign_id, updated_at)
        VALUES ($1,$2,$3,$4,NOW())
        ON CONFLICT (language) DO UPDATE SET list_id=$2, message_id=$3, campaign_id=$4, updated_at=NOW()
    `, [language, listId, messageId, campaignId]);
    spec.assets[language] = { listId, messageId, campaignId };
    return spec.assets[language];
}

async function audienceCross(language, limit) {
    const limitClause = limit ? `LIMIT ${parseInt(limit, 10)}` : '';
    const r = await pool.queryRetry(`
        WITH insta AS (
            SELECT LOWER(email) AS email, MAX(name) AS name, MAX(phone) AS phone, MAX(funnel_language) AS lang
            FROM transactions
            WHERE status='approved' AND email IS NOT NULL AND email <> '' AND ${INSTA_TX} AND NOT ${CREDITS_TX}
            GROUP BY 1
        ), zap AS (
            SELECT DISTINCT LOWER(email) AS email FROM transactions
            WHERE status='approved' AND email IS NOT NULL AND email <> '' AND NOT ${INSTA_TX} AND NOT ${CREDITS_TX}
        ), already AS (
            SELECT LOWER(email) AS email FROM email_dispatch_log
            WHERE category=$1 AND language=$2 AND email_num=1 AND status IN ${TERMINAL}
            GROUP BY 1
        )
        SELECT i.email, i.name, i.phone
        FROM insta i
        LEFT JOIN zap z ON z.email = i.email
        LEFT JOIN already a ON a.email = i.email
        WHERE z.email IS NULL AND a.email IS NULL
          AND ${blastGuard.freqCapClause('i.email')}
          AND ${blastGuard.hygieneClause('i.email')}
          AND (
            ($2 = 'en' AND COALESCE(i.lang,'en') NOT IN ('es','espanhol','spanish','mtz-es'))
            OR ($2 = 'es' AND COALESCE(i.lang,'') IN ('es','espanhol','spanish','mtz-es'))
          )
        ${limitClause}
    `, [CROSS.category, language]);
    return r.rows;
}

// Espelho da de cima: comprou WhatsApp, não comprou Instagram.
//
// O `NOT ${CREDITS_TX}` no lado de quem compra importa: quem só comprou crédito
// não é comprador de funil e não deve entrar como se fosse. Já no lado de quem
// EXCLUIR, crédito não entra na conta — comprar crédito não significa ter o
// Instagram.
async function audienceCrossGram(language, limit) {
    const limitClause = limit ? `LIMIT ${parseInt(limit, 10)}` : '';
    const r = await pool.queryRetry(`
        WITH zap AS (
            SELECT LOWER(email) AS email, MAX(name) AS name, MAX(phone) AS phone, MAX(funnel_language) AS lang
            FROM transactions
            WHERE status='approved' AND email IS NOT NULL AND email <> '' AND NOT ${INSTA_TX} AND NOT ${CREDITS_TX}
            GROUP BY 1
        ), insta AS (
            SELECT DISTINCT LOWER(email) AS email FROM transactions
            WHERE status='approved' AND email IS NOT NULL AND email <> '' AND ${INSTA_TX}
        ), already AS (
            SELECT LOWER(email) AS email FROM email_dispatch_log
            WHERE category=$1 AND language=$2 AND email_num=1 AND status IN ${TERMINAL}
            GROUP BY 1
        )
        SELECT z.email, z.name, z.phone
        FROM zap z
        LEFT JOIN insta i ON i.email = z.email
        LEFT JOIN already a ON a.email = z.email
        WHERE i.email IS NULL AND a.email IS NULL
          AND ${blastGuard.freqCapClause('z.email')}
          AND ${blastGuard.hygieneClause('z.email')}
          AND (
            ($2 = 'en' AND COALESCE(z.lang,'en') NOT IN ('es','espanhol','spanish','mtz-es'))
            OR ($2 = 'es' AND COALESCE(z.lang,'') IN ('es','espanhol','spanish','mtz-es'))
          )
        ${limitClause}
    `, [CROSS_GRAM.category, language]);

    // Retém o controle AQUI, e não no envio, por dois motivos: o `already`
    // acima passa a enxergar quem foi retido (holdout entra em TERMINAL), então
    // a pessoa não reaparece amanhã e acaba recebendo o que devia ser retido; e
    // o envio não precisa saber que existe experimento rodando.
    const retidos = r.rows.filter((l) => blastGuard.emControle(l.email, CROSS_GRAM.category));
    if (retidos.length) {
        await pool.queryRetry(`
            INSERT INTO email_dispatch_log (email, category, language, email_num, status, batch_id, dispatched_at)
            SELECT em, $1, $2, 1, 'holdout', $3, NOW() FROM UNNEST($4::text[]) AS em
            ON CONFLICT (email, category, language, email_num) DO NOTHING
        `, [CROSS_GRAM.category, language, `holdout_${CROSS_GRAM.category}_${Date.now()}`,
            retidos.map((l) => l.email)]).catch((e) => console.error(`[${CROSS_GRAM.category}] holdout:`, e.message));
        console.log(`[${CROSS_GRAM.category}] ${language}: ${retidos.length} retidos no controle, ${r.rows.length - retidos.length} pra enviar`);
    }
    return r.rows.filter((l) => !blastGuard.emControle(l.email, CROSS_GRAM.category));
}

// ---------- CLICKERS ----------
const CLICK = {
    category: 'blast_clickers_v1',
    table: 'blast_assets_clickers',
    assets: { en: {}, es: {} },
    status: { en: emptyStatus(), es: emptyStatus() },
    copy: {
        en: {
            subject: 'You opened the report — it is still unlocked for you',
            greeting: 'Hi %FIRSTNAME%,',
            paragraphs: [
                `You came back from our email and started looking at the report, but you never finished.`,
                `Everything we found is still saved. One tap and it opens — same price we already applied to your account.`,
                `If you were about to close the tab, this is the shortcut.`,
            ],
            cta: 'Finish Opening The Report',
            signoff: '— The ZapSpy.ai Team',
        },
        es: {
            subject: 'Abriste el reporte — sigue desbloqueado para ti',
            greeting: 'Hola %FIRSTNAME%,',
            paragraphs: [
                `Volviste desde nuestro correo y empezaste a mirar el reporte, pero no terminaste.`,
                `Todo lo que encontramos sigue guardado. Un toque y se abre — el mismo precio ya aplicado a tu cuenta.`,
                `Si ibas a cerrar la pestaña, este es el atajo.`,
            ],
            cta: 'Terminar De Abrir El Reporte',
            signoff: '— El equipo de ZapSpy.ai',
        },
    },
};

function clickHtml(lang) {
    const c = CLICK.copy[lang] || CLICK.copy.en;
    const page = lang === 'es'
        ? `${TRACKING_BASE}/espanhol/remarketing/lastchance/`
        : `${TRACKING_BASE}/ingles/remarketing/lastchance/`;
    return htmlShell(c.greeting, c.paragraphs, c.cta, buildUrl(page, 'email_blast_clickers', 'clickers', 'clickers_1'), c.signoff);
}

async function audienceClickers(language, limit) {
    const limitClause = limit ? `LIMIT ${parseInt(limit, 10)}` : '';
    const langs = language === 'es' ? ['es', 'espanhol', 'spanish', 'mtz-es'] : ['en', 'ingles', 'english', 'mtz-en'];
    const ph = langs.map((_, i) => `$${i + 3}`).join(', ');
    const r = await pool.queryRetry(`
        WITH from_events AS (
            SELECT LOWER(l.email) AS email, MAX(l.name) AS name, MAX(l.whatsapp) AS phone, MAX(fe.created_at) AS last_hit
            FROM funnel_events fe
            JOIN leads l ON l.visitor_id = fe.visitor_id AND fe.visitor_id IS NOT NULL
            WHERE l.email IS NOT NULL AND l.email <> ''
              AND l.funnel_language IN (${ph})
              AND fe.created_at > NOW() - INTERVAL '21 days'
              AND (
                fe.utm_source ILIKE 'email%'
                OR fe.utm_medium = 'email'
                OR COALESCE(fe.utm_campaign,'') ILIKE '%blast%'
                OR fe.page_url ILIKE '%utm_source=email%'
                OR fe.page_url ILIKE '%src=ac_blast%'
                OR fe.page_url ILIKE '%/remarketing/%'
                OR fe.page_url ILIKE '%/unlock/%'
              )
            GROUP BY 1
        ), from_lead_utm AS (
            SELECT LOWER(email) AS email, MAX(name) AS name, MAX(whatsapp) AS phone, MAX(created_at) AS last_hit
            FROM leads
            WHERE email IS NOT NULL AND email <> ''
              AND funnel_language IN (${ph})
              AND created_at > NOW() - INTERVAL '21 days'
              AND (
                utm_source ILIKE 'email%'
                OR utm_medium = 'email'
                OR COALESCE(utm_campaign,'') ILIKE '%blast%'
              )
            GROUP BY 1
        ), from_tracking AS (
            SELECT LOWER(t.email) AS email, MAX(l.name) AS name, MAX(l.whatsapp) AS phone, MAX(e.created_at) AS last_hit
            FROM email_tracking_events e
            JOIN email_tracking t ON t.track_id = e.track_id
            LEFT JOIN leads l ON LOWER(l.email) = LOWER(t.email)
            WHERE e.event_type = 'click'
              AND e.created_at > NOW() - INTERVAL '21 days'
              AND (t.category LIKE 'blast%' OR t.category LIKE '%abandon%' OR t.category LIKE '%cancelled%')
              -- sem isto, clicador em inglês cai na fila do espanhol
              AND t.language IN (${ph})
            GROUP BY 1
        ), visits AS (
            SELECT email, MAX(name) AS name, MAX(phone) AS phone, MAX(last_hit) AS last_hit
            FROM (
                SELECT * FROM from_events
                UNION ALL SELECT * FROM from_lead_utm
                UNION ALL SELECT * FROM from_tracking
            ) u
            GROUP BY 1
        ), buyers AS (
            SELECT DISTINCT LOWER(email) AS email FROM transactions
            WHERE status='approved' AND email IS NOT NULL AND email <> ''
        ), already AS (
            SELECT LOWER(email) AS email FROM email_dispatch_log
            WHERE category=$1 AND language=$2 AND email_num=1 AND status IN ${TERMINAL}
            GROUP BY 1
        )
        SELECT v.email, v.name, v.phone
        FROM visits v
        LEFT JOIN buyers b ON b.email = v.email
        LEFT JOIN already a ON a.email = v.email
        WHERE b.email IS NULL AND a.email IS NULL
          AND ${blastGuard.freqCapClause('v.email')}
          AND ${blastGuard.hygieneClause('v.email')}
        ORDER BY v.last_hit DESC
        ${limitClause}
    `, [CLICK.category, language, ...langs]);
    return r.rows;
}

// ---------- OPENERS: abriu e não clicou ----------
// Segmento mais quente que existe: leu o assunto, abriu e travou antes do
// clique. Só passou a ser visível quando o rastreio entrou. A oferta desce um
// degrau na escada de preço (EN 37 -> 27, ES 27 -> 18) e o link pula direto pra
// tela de desbloqueio, porque a hipótese é que a página longa é o atrito.
const OPEN = {
    category: 'blast_openers_v1',
    table: 'blast_assets_openers',
    assets: { en: {}, es: {} },
    status: { en: emptyStatus(), es: emptyStatus() },
    copy: {
        en: {
            subject: 'You opened it — here is the 1-tap version',
            greeting: 'Hi %FIRSTNAME%,',
            paragraphs: [
                `You opened our last email but never got to the report. That is usually the page, not you — it is long.`,
                `So here is the shortcut: the link below skips straight to the unlock screen, with the lower price already applied to your account.`,
                `The scan we ran on that number is still saved. Nothing to fill in again.`,
            ],
            cta: 'Open The Report',
            signoff: '— The ZapSpy.ai Team',
        },
        es: {
            subject: 'Lo abriste — aquí está la versión de un toque',
            greeting: 'Hola %FIRSTNAME%,',
            paragraphs: [
                `Abriste nuestro último correo pero no llegaste al reporte. Casi siempre es la página, no tú — es larga.`,
                `Este enlace va directo a la pantalla de desbloqueo, con el precio más bajo ya aplicado a tu cuenta.`,
                `El escaneo de ese número sigue guardado. No hay que llenar nada de nuevo.`,
            ],
            cta: 'Abrir El Reporte',
            signoff: '— El equipo de ZapSpy.ai',
        },
    },
};

function openersHtml(lang) {
    const c = OPEN.copy[lang] || OPEN.copy.en;
    // unlock só existe em inglês; em espanhol o degrau equivalente é lastchance.
    const page = lang === 'es'
        ? `${TRACKING_BASE}/espanhol/remarketing/lastchance/`
        : `${TRACKING_BASE}/ingles/remarketing/unlock/`;
    const href = buildUrl(page, 'email_blast_openers', 'openers', 'openers_1');
    return htmlShell(
        c.greeting, c.paragraphs, c.cta,
        trackedHref(href, OPEN.category, lang), c.signoff,
        openPixel(OPEN.category, lang)
    );
}

const OPENERS_WINDOW_DAYS = (() => {
    const n = parseInt(process.env.BLAST_OPENERS_WINDOW_DAYS || '14', 10);
    return Number.isFinite(n) && n >= 1 && n <= 90 ? n : 14;
})();
// Evita dois e-mails na mesma hora. Não dá pra esticar: como o blast roda
// contínuo e 92% das aberturas acontecem até 2h após o envio, medido na base,
// uma janela de 2h corta a audiência pra 28% e 6h zera.
const OPENERS_QUIET_HOURS = (() => {
    const n = parseInt(process.env.BLAST_OPENERS_QUIET_HOURS || '1', 10);
    return Number.isFinite(n) && n >= 0 && n <= 72 ? n : 1;
})();

async function audienceOpeners(language, limit) {
    const limitClause = limit ? `LIMIT ${parseInt(limit, 10)}` : '';
    const langs = language === 'es' ? ['es', 'espanhol', 'spanish', 'mtz-es'] : ['en', 'ingles', 'english', 'mtz-en'];
    const ph = langs.map((_, i) => `$${i + 3}`).join(', ');
    const r = await pool.queryRetry(`
        WITH abriu AS (
            SELECT LOWER(t.email) AS email, MAX(e.created_at) AS last_open
            FROM email_tracking_events e
            JOIN email_tracking t ON t.track_id = e.track_id
            WHERE e.event_type = 'open'
              AND e.created_at > NOW() - INTERVAL '${OPENERS_WINDOW_DAYS} days'
              AND t.language IN (${ph})
            GROUP BY 1
        ), clicou AS (
            SELECT DISTINCT LOWER(t.email) AS email
            FROM email_tracking_events e
            JOIN email_tracking t ON t.track_id = e.track_id
            WHERE e.event_type = 'click'
              AND e.created_at > NOW() - INTERVAL '90 days'
        ), buyers AS (
            SELECT DISTINCT LOWER(email) AS email FROM transactions
            WHERE status='approved' AND email IS NOT NULL AND email <> ''
        ), already AS (
            SELECT LOWER(email) AS email FROM email_dispatch_log
            WHERE category=$1 AND language=$2 AND email_num=1 AND status IN ${TERMINAL}
            GROUP BY 1
        ), recente AS (
            SELECT LOWER(email) AS email FROM email_dispatch_log
            WHERE status='sent' AND sent_at > NOW() - INTERVAL '${OPENERS_QUIET_HOURS} hours'
            GROUP BY 1
        )
        SELECT a.email, MAX(l.name) AS name, MAX(l.whatsapp) AS phone
        FROM abriu a
        LEFT JOIN clicou c ON c.email = a.email
        LEFT JOIN buyers b ON b.email = a.email
        LEFT JOIN already al ON al.email = a.email
        LEFT JOIN recente rc ON rc.email = a.email
        LEFT JOIN leads l ON LOWER(l.email) = a.email
        WHERE c.email IS NULL AND b.email IS NULL AND al.email IS NULL AND rc.email IS NULL
          AND ${blastGuard.freqCapClause('a.email')}
          AND ${blastGuard.hygieneClause('a.email')}
        GROUP BY a.email, a.last_open
        ORDER BY a.last_open DESC
        ${limitClause}
    `, [OPEN.category, language, ...langs]);
    return r.rows;
}

// ==================== FOLLOW-UP (toques 2 e 3) ====================
// Fundo de funil: quem já abriu (openers) ou clicou (clickers) e NÃO comprou é o
// dinheiro mais fácil da base — intenção comprovada e caixa de entrada boa (mailar
// engajado até melhora a reputação). Cada toque é uma campanha própria
// (blast_openers_2/3, blast_clickers_2/3) que reaproveita o padrão de um-toque já
// testado, com gate: recebeu o toque anterior há >= GAP horas, ainda não comprou,
// e — no caso openers — ainda não clicou.
const FOLLOWUP_GAP_HOURS = (() => {
    const n = parseInt(process.env.BLAST_FOLLOWUP_GAP_HOURS || '48', 10);
    return Number.isFinite(n) && n >= 12 && n <= 336 ? n : 48;
})();
const FOLLOWUP_QUIET_HOURS = (() => {
    const n = parseInt(process.env.BLAST_FOLLOWUP_QUIET_HOURS || '20', 10);
    return Number.isFinite(n) && n >= 0 && n <= 72 ? n : 20;
})();

const openPage = (lang) => lang === 'es'
    ? `${TRACKING_BASE}/espanhol/remarketing/lastchance/`
    : `${TRACKING_BASE}/ingles/remarketing/unlock/`;
const clickPage = (lang) => lang === 'es'
    ? `${TRACKING_BASE}/espanhol/remarketing/lastchance/`
    : `${TRACKING_BASE}/ingles/remarketing/lastchance/`;

const OPEN2 = {
    category: 'blast_openers_2', table: 'blast_assets_openers_2',
    assets: { en: {}, es: {} }, status: { en: emptyStatus(), es: emptyStatus() },
    copy: {
        en: {
            subject: 'That lower price on your number is still open',
            greeting: 'Hi %FIRSTNAME%,',
            paragraphs: [
                `A couple of days ago we opened your report at the reduced price. It is still on your account — but we do not hold these prices open for long.`,
                `Nothing new to do: the scan is saved and the link below drops you straight on the unlock screen.`,
                `If the number still matters to you, now is the moment.`,
            ],
            cta: 'Open My Report', signoff: '— The ZapSpy.ai Team',
        },
        es: {
            subject: 'El precio más bajo de tu número sigue abierto',
            greeting: 'Hola %FIRSTNAME%,',
            paragraphs: [
                `Hace un par de días abrimos tu reporte al precio reducido. Sigue en tu cuenta — pero no dejamos estos precios abiertos por mucho tiempo.`,
                `No hay nada nuevo que hacer: el escaneo está guardado y el enlace te lleva directo a la pantalla de desbloqueo.`,
                `Si ese número todavía te importa, este es el momento.`,
            ],
            cta: 'Abrir Mi Reporte', signoff: '— El equipo de ZapSpy.ai',
        },
    },
};
const OPEN3 = {
    category: 'blast_openers_3', table: 'blast_assets_openers_3',
    assets: { en: {}, es: {} }, status: { en: emptyStatus(), es: emptyStatus() },
    copy: {
        en: {
            subject: 'Last email about that number',
            greeting: 'Hi %FIRSTNAME%,',
            paragraphs: [
                `This is the last time we email you about this report. After today the reduced price comes off your account and the saved scan is cleared.`,
                `You opened our emails, so you were curious — this is the one-tap way to see what we found before it is gone.`,
                `No page to read, no form to fill. Just the report.`,
            ],
            cta: 'See It Before It Closes', signoff: '— The ZapSpy.ai Team',
        },
        es: {
            subject: 'Último correo sobre ese número',
            greeting: 'Hola %FIRSTNAME%,',
            paragraphs: [
                `Este es el último correo que te enviamos sobre este reporte. Después de hoy el precio reducido se retira de tu cuenta y el escaneo guardado se borra.`,
                `Abriste nuestros correos, así que tenías curiosidad — esta es la forma de un toque para ver lo que encontramos antes de que desaparezca.`,
                `Sin página que leer ni formulario que llenar. Solo el reporte.`,
            ],
            cta: 'Verlo Antes De Que Cierre', signoff: '— El equipo de ZapSpy.ai',
        },
    },
};
const CLICK2 = {
    category: 'blast_clickers_2', table: 'blast_assets_clickers_2',
    assets: { en: {}, es: {} }, status: { en: emptyStatus(), es: emptyStatus() },
    copy: {
        en: {
            subject: 'You were one tap away from the report',
            greeting: 'Hi %FIRSTNAME%,',
            paragraphs: [
                `You clicked through to your report but did not finish unlocking it. Whatever stopped you — price, a distraction, a slow page — it is all still exactly where you left it.`,
                `The price we applied to your account has not changed, and one tap picks up right where you were.`,
                `Takes less than a minute to finish.`,
            ],
            cta: 'Finish Unlocking', signoff: '— The ZapSpy.ai Team',
        },
        es: {
            subject: 'Estabas a un toque del reporte',
            greeting: 'Hola %FIRSTNAME%,',
            paragraphs: [
                `Hiciste clic hacia tu reporte pero no terminaste de desbloquearlo. Lo que te detuvo — precio, una distracción, una página lenta — sigue justo donde lo dejaste.`,
                `El precio que aplicamos a tu cuenta no cambió, y un toque retoma justo donde estabas.`,
                `Toma menos de un minuto terminar.`,
            ],
            cta: 'Terminar De Desbloquear', signoff: '— El equipo de ZapSpy.ai',
        },
    },
};
const CLICK3 = {
    category: 'blast_clickers_3', table: 'blast_assets_clickers_3',
    assets: { en: {}, es: {} }, status: { en: emptyStatus(), es: emptyStatus() },
    copy: {
        en: {
            subject: 'Closing your report soon',
            greeting: 'Hi %FIRSTNAME%,',
            paragraphs: [
                `You already clicked to open this report once, so we held it for you. We cannot hold it open much longer — after this the discount is removed.`,
                `This is the direct link back in, at the price still on your account.`,
                `If you want it, grab it now.`,
            ],
            cta: 'Reopen My Report', signoff: '— The ZapSpy.ai Team',
        },
        es: {
            subject: 'Cerramos tu reporte pronto',
            greeting: 'Hola %FIRSTNAME%,',
            paragraphs: [
                `Ya hiciste clic para abrir este reporte una vez, así que lo guardamos para ti. No podemos mantenerlo abierto mucho más — después de esto el descuento se retira.`,
                `Este es el enlace directo de vuelta, al precio que sigue en tu cuenta.`,
                `Si lo quieres, tómalo ahora.`,
            ],
            cta: 'Reabrir Mi Reporte', signoff: '— El equipo de ZapSpy.ai',
        },
    },
};

function followupHtml(spec, pageFor) {
    return function (lang) {
        const c = spec.copy[lang] || spec.copy.en;
        const href = buildUrl(pageFor(lang), `email_${spec.category}`, spec.category, `${spec.category}_1`);
        return htmlShell(c.greeting, c.paragraphs, c.cta, trackedHref(href, spec.category, lang), c.signoff, openPixel(spec.category, lang));
    };
}

// Gate do follow-up: recebeu o toque anterior (sent) há >= GAP horas, não comprou,
// não recebeu ESTE toque ainda, não recebeu nada nas últimas QUIET horas, e — se
// requireNoClick — não clicou nada rastreado (mantém o funil openers = "não clicou").
function followupAudience(thisCategory, prevCategory, requireNoClick) {
    return async function (language, limit) {
        const limitClause = limit ? `LIMIT ${parseInt(limit, 10)}` : '';
        const noClickCte = requireNoClick ? `, clicou AS (
            SELECT DISTINCT LOWER(t.email) AS email FROM email_tracking_events e
            JOIN email_tracking t ON t.track_id = e.track_id
            WHERE e.event_type='click' AND e.created_at > NOW() - INTERVAL '90 days'
        )` : '';
        const noClickJoin = requireNoClick ? `LEFT JOIN clicou cl ON cl.email = p.email` : '';
        const noClickWhere = requireNoClick ? `AND cl.email IS NULL` : '';
        const r = await pool.queryRetry(`
            WITH prev AS (
                SELECT LOWER(email) AS email, MAX(sent_at) AS sent_at FROM email_dispatch_log
                WHERE category=$3 AND language=$2 AND email_num=1 AND status='sent'
                  AND sent_at <= NOW() - INTERVAL '${FOLLOWUP_GAP_HOURS} hours'
                GROUP BY 1
            ), buyers AS (
                SELECT DISTINCT LOWER(email) AS email FROM transactions
                WHERE status='approved' AND email IS NOT NULL AND email <> ''
            ), already AS (
                SELECT LOWER(email) AS email FROM email_dispatch_log
                WHERE category=$1 AND language=$2 AND email_num=1 AND status IN ${TERMINAL}
                GROUP BY 1
            ), recente AS (
                SELECT LOWER(email) AS email FROM email_dispatch_log
                WHERE status='sent' AND sent_at > NOW() - INTERVAL '${FOLLOWUP_QUIET_HOURS} hours'
                GROUP BY 1
            )${noClickCte}
            SELECT p.email, MAX(l.name) AS name, MAX(l.whatsapp) AS phone
            FROM prev p
            LEFT JOIN buyers b ON b.email = p.email
            LEFT JOIN already a ON a.email = p.email
            LEFT JOIN recente rc ON rc.email = p.email
            ${noClickJoin}
            LEFT JOIN leads l ON LOWER(l.email) = p.email
            WHERE b.email IS NULL AND a.email IS NULL AND rc.email IS NULL ${noClickWhere}
              AND ${blastGuard.freqCapClause('p.email')}
              AND ${blastGuard.hygieneClause('p.email')}
            GROUP BY p.email, p.sent_at
            ORDER BY p.sent_at DESC
            ${limitClause}
        `, [thisCategory, language, prevCategory]);
        return r.rows;
    };
}

const audOpen2 = followupAudience('blast_openers_2', 'blast_openers_v1', true);
const audOpen3 = followupAudience('blast_openers_3', 'blast_openers_2', true);
const audClick2 = followupAudience('blast_clickers_2', 'blast_clickers_v1', false);
const audClick3 = followupAudience('blast_clickers_3', 'blast_clickers_2', false);

async function runSimple(spec, language, audience, batchId, dryRun, concurrency, htmlFn) {
    const status = spec.status[language];
    if (!dryRun && blastGuard.idiomaPausado(language, spec.category)) {
        status.running = false;
        status.errors.push(`idioma ${language} pausado (email_paused_languages)`);
        return;
    }
    let i = 0;
    const asset = spec.assets[language] || {};
    const campaignId = asset.campaignId;
    const listId = asset.listId;
    if (!campaignId && !dryRun) {
        status.running = false;
        status.errors.push('no campaign');
        return;
    }
    async function worker() {
        while (status.running && i < audience.length) {
            const lead = audience[i++];
            try {
                if (dryRun) { await new Promise(r => setTimeout(r, 30)); }
                else {
                    if (!validEmail(lead.email)) {
                        status.failed++;
                        await pool.queryRetry(`
                            INSERT INTO email_dispatch_log (email, category, language, email_num, status, batch_id, dispatched_at)
                            VALUES ($1,$2,$3,1,'invalid',$4,NOW())
                            ON CONFLICT (email, category, language, email_num) DO UPDATE SET status='invalid', batch_id=$4
                        `, [lead.email, spec.category, language, batchId]).catch(() => {});
                        continue;
                    }
                    const contactId = await acService.syncContact(lead.email, lead.name, lead.phone);
                    if (!contactId) { status.failed++; status.softFailed++; await new Promise(r => setTimeout(r, 400)); continue; }
                    if (listId) {
                        let ok = false;
                        for (let a = 1; a <= 3 && !ok; a++) {
                            ok = await acService.subscribeToList(contactId, listId);
                            if (!ok) await new Promise(r => setTimeout(r, 800 * a));
                        }
                        if (!ok) { status.failed++; status.softFailed++; continue; }
                    }
                    const sendRes = await acGet('campaign_send', { email: lead.email, campaignid: campaignId, messageid: 0, type: 'mime', action: 'send' });
                    if (sendRes.result_code !== 1) throw new Error(sendRes.result_message || 'send failed');
                    await acService.releaseAfterSend(contactId, listId, lead.email);
                }
                await pool.queryRetry(`
                    INSERT INTO email_dispatch_log (email, category, language, email_num, status, batch_id, dispatched_at, sent_at)
                    VALUES ($1,$2,$3,1,'sent',$4,NOW(),NOW())
                    ON CONFLICT (email, category, language, email_num) DO UPDATE SET status='sent', batch_id=$4, sent_at=NOW()
                `, [lead.email, spec.category, language, batchId]).catch(() => {});
                status.success++;
            } catch (err) {
                status.failed++;
                if (status.errors.length < 40) status.errors.push(`${lead.email}: ${err.message}`);
                if (permanentFail(err.message)) {
                    await pool.queryRetry(`
                        INSERT INTO email_dispatch_log (email, category, language, email_num, status, batch_id, dispatched_at)
                        VALUES ($1,$2,$3,1,'skipped',$4,NOW())
                        ON CONFLICT (email, category, language, email_num) DO UPDATE SET status='skipped', batch_id=$4
                    `, [lead.email, spec.category, language, batchId]).catch(() => {});
                } else status.softFailed++;
            } finally {
                status.processed++;
                status.lastUpdate = new Date().toISOString();
            }
            await new Promise(r => setTimeout(r, 400));
        }
    }
    await Promise.all(Array.from({ length: concurrency }, () => worker()));
    status.running = false;
    status.finishedAt = new Date().toISOString();
    console.log(`[${spec.category}] done ${language} sent=${status.success} failed=${status.failed}`);
}

function mount(spec, prefix, audienceFn, htmlFn, listNameFn) {
    router.post(`${prefix}/create-assets`, authenticateToken, async (req, res) => {
        try {
            const results = [];
            for (const lang of LANGS) {
                const c = spec.copy[lang];
                results.push({ language: lang, ...(await createAsset(spec, lang, htmlFn(lang), c.subject, listNameFn(lang))) });
            }
            res.json({ success: true, results });
        } catch (e) { res.status(500).json({ success: false, error: e.message }); }
    });
    router.get(`${prefix}/preview-public/:language`, (req, res) => {
        if (req.query.key !== PREVIEW_KEY) return res.status(403).send('Forbidden');
        const lang = LANGS.includes(req.params.language) ? req.params.language : 'en';
        res.set('Content-Type', 'text/html; charset=utf-8');
        res.send(htmlFn(lang));
    });
    router.get(`${prefix}/audience-count`, authenticateToken, async (req, res) => {
        try {
            const language = LANGS.includes(req.query.language) ? req.query.language : 'en';
            const rows = await audienceFn(language, null);
            res.json({ success: true, language, audience: rows.length });
        } catch (e) { res.status(500).json({ success: false, error: e.message }); }
    });
    router.get(`${prefix}/status`, authenticateToken, (_req, res) => {
        res.json({ success: true, status: spec.status });
    });
    router.post(`${prefix}/start`, authenticateToken, async (req, res) => {
        try {
            const language = LANGS.includes(req.body?.language) ? req.body.language : 'en';
            if (spec.status[language].running) return res.status(409).json({ error: 'running' });
            await loadAssets(spec);
            if (!spec.assets[language]?.campaignId) {
                const c = spec.copy[language];
                await createAsset(spec, language, htmlFn(language), c.subject, listNameFn(language));
            }
            const limit = req.body?.limit || null;
            const audience = await audienceFn(language, limit);
            if (!audience.length) return res.json({ success: true, audience: 0 });
            const batchId = `${spec.category}_${Date.now()}_${language}`;
            spec.status[language] = { ...emptyStatus(), running: true, language, total: audience.length, startedAt: new Date().toISOString(), lastUpdate: new Date().toISOString(), batchId };
            res.json({ success: true, started: true, audience: audience.length, batchId });
            runSimple(spec, language, audience, batchId, !!req.body?.dryRun, 2, htmlFn).catch(e => {
                spec.status[language].running = false;
                spec.status[language].errors.push(e.message);
            });
        } catch (e) { res.status(500).json({ success: false, error: e.message }); }
    });
    router.post(`${prefix}/stop`, authenticateToken, (req, res) => {
        const language = LANGS.includes(req.body?.language) ? req.body.language : 'en';
        spec.status[language].running = false;
        spec.status[language].errors.push('manual_stop');
        res.json({ success: true });
    });
}

// ==================== BASE FRIA, ÂNGULO NOVO (blast_base_v1) ====================
// Por que uma categoria nova em vez de um #7 na v4: a sequência 2–6 é fechada em
// abridor (`soAbridores` no piloto da v4), então quem não abriu o #1 nunca recebe
// continuação — são 137.830 pessoas, das 155.783 que receberam o #1. Elas não
// estão emperradas, foram cortadas de propósito, e o corte é certo enquanto a
// copy é a mesma. Categoria nova zera o filtro de "já recebeu" e alcança essa
// fila com outro ângulo, que é a única coisa que ainda não foi tentada com elas.
//
// A copy aqui NÃO afirma achado. A que existe hoje afirma, com número fixo igual
// pra todo mundo — "147 mensagens apagadas, 23 contatos ocultos" cravado no HTML
// de copy-esteiras.js. Não dá pra sustentar: 90,7% desta base é `recovered_ac`,
// importada, nunca passou pelo funil, nunca digitou número; alvo real existe pra
// 7,6%, e resultado de scan cruzável pra zero pessoa. Afirmar achado pra quem
// nunca pediu nada é o padrão que rende DBL 127.0.1.4 (phishing) — que é
// exatamente a listagem que o zappdetect.com carrega hoje, a mais severa das
// nossas. Então o gancho aqui é o fato verdadeiro que temos: a pessoa nunca
// rodou a checagem. E o corpo explica o que a checagem lê de verdade, que é dado
// público que o dono do número expôs.
//
// Expectativa honesta: `recovered_ac` rende US$114 por mil ao longo de toda a
// vida dela, contra US$7.086 por mil da coorte `login`. Isto aqui é volume de
// baixo rendimento por decisão do dono, não uma aposta que os números apoiem.
const BASE_URL_PG = {
    en: `${TRACKING_BASE}/ingles/remarketing/offer/`,
    es: `${TRACKING_BASE}/espanhol/remarketing/offer/`,
};

const BASE1 = {
    category: 'blast_base_v1', table: 'blast_assets_base_v1',
    assets: { en: {}, es: {} }, status: { en: emptyStatus(), es: emptyStatus() },
    copy: {
        en: {
            subject: 'You never actually ran your check',
            greeting: 'Hi %FIRSTNAME%,',
            paragraphs: [
                `You signed up to look up a WhatsApp number and then never ran the check. It is still open on your email, so this is me closing the loop.`,
                `Let me be straight about what the check does, because a lot of tools in this space are not: it reads what the number's owner has made public. Whether the profile has a photo, what the "about" line says, whether it is registered as a business account, and when that information last changed.`,
                `It does not read messages. Nobody can, and anyone telling you they found deleted conversations on a stranger's number is lying to you.`,
                `What it is good for is simple and it is usually enough: confirming a number is real, seeing who is actually behind it, and noticing when a profile that claimed to be one thing is quietly something else.`,
                `If that is what you wanted, the check takes about a minute.`,
            ],
            cta: 'Run My Check', signoff: '— The ZapSpy.ai Team',
        },
        es: {
            subject: 'Nunca llegaste a hacer tu consulta',
            greeting: 'Hola %FIRSTNAME%,',
            paragraphs: [
                `Te registraste para consultar un número de WhatsApp y nunca llegaste a hacerlo. Sigue disponible en tu correo, así que te escribo para cerrar el tema.`,
                `Te digo con claridad qué hace la consulta, porque muchas herramientas de este rubro no lo hacen: lee lo que el dueño del número dejó público. Si el perfil tiene foto, qué dice la línea de "info", si está registrado como cuenta de empresa y cuándo cambió esa información por última vez.`,
                `No lee mensajes. Nadie puede, y quien te diga que encontró conversaciones borradas en el número de otra persona te está mintiendo.`,
                `Para lo que sí sirve es sencillo y casi siempre alcanza: confirmar que un número es real, ver quién está detrás y notar cuándo un perfil que decía ser una cosa es otra.`,
                `Si era eso lo que buscabas, la consulta lleva un minuto.`,
            ],
            cta: 'Hacer Mi Consulta', signoff: '— El equipo de ZapSpy.ai',
        },
    },
};

// Assunto B: mesmo corpo, so o assunto muda — e' a linha que decide a abertura.
// A copy fica com uma unica fonte (spread de BASE1.copy) pra nunca divergir: se
// os corpos divergirem, o teste passa a medir corpo, nao assunto.
const BASE1B = {
    category: 'blast_base_v1_sb', table: 'blast_assets_base_v1_sb',
    assets: { en: {}, es: {} }, status: { en: emptyStatus(), es: emptyStatus() },
    copy: {
        en: { ...BASE1.copy.en, subject: 'Your check on that number is still open' },
        es: { ...BASE1.copy.es, subject: 'Tu consulta sobre ese número sigue disponible' },
    },
};

// Rastreio pela categoria do PROPRIO braco (ver o comentario do A/B acima): e' o
// que permite ler a abertura de cada assunto separadamente.
function baseHtmlFor(spec, lang) {
    const c = spec.copy[lang];
    const href = trackedHref(
        buildUrl(BASE_URL_PG[lang], 'email_ac', spec.category, `base1_${lang}`),
        spec.category, lang,
    );
    return htmlShell(c.greeting, c.paragraphs, c.cta, href, c.signoff, openPixel(spec.category, lang));
}
function baseHtml(lang) { return baseHtmlFor(BASE1, lang); }
function baseHtmlB(lang) { return baseHtmlFor(BASE1B, lang); }

// ============ BASE FRIA, WAVE 2 (blast_base_v2) — reabastecer o combustível ===
// O v1 já queimou 164.462 dos 190.536 endereços da base (86%): o `already` dele
// é a própria dupla v1/v1_sb, então quem recebeu não reentra e o volume caiu de
// ~42k/dia (13-15/set) pra ~9k. A base não morreu — a MENSAGEM esgotou. Uma
// categoria nova zera o filtro "já recebeu" e re-alcança a mesma fila com outro
// ângulo, que é a única coisa não tentada com ela.
//
// MESMAS TRAVAS: divide a cota fria com o v1 (baseCats() inclui as quatro, então
// baseConcede/teto-dia/teto-hora contam v1+v2 juntos — o aquecimento não é
// furado por existir uma wave a mais) e sai do sinal global do ramp (blast-guard
// exclui 'blast_base_%'). O `already` do v2 é SÓ a dupla v2, senão ele herdaria
// o corte do v1 e nasceria sem audiência.
//
// MESMA HONESTIDADE (ver bloco do v1): 90,7% da base é recovered_ac importada,
// nunca digitou número — então NADA de achado inventado ("147 msgs apagadas"),
// que é o padrão que joga o domínio na DBL de phishing. O gancho do v2 é o
// motivo REAL pelo qual a pessoa se cadastrou, e o corpo diz o que a checagem lê
// de verdade (dado público do dono do número), incluindo o que ela NÃO faz.
const BASE2 = {
    category: 'blast_base_v2', table: 'blast_assets_base_v2',
    assets: { en: {}, es: {} }, status: { en: emptyStatus(), es: emptyStatus() },
    copy: {
        en: {
            subject: 'The reason most people run this check',
            greeting: 'Hi %FIRSTNAME%,',
            paragraphs: [
                `You set up a WhatsApp lookup a while back and never ran it. It is still tied to your email, so here is a straight answer on what it is actually for.`,
                `People run it for one of three reasons: to confirm a number is real and active, to see who is actually behind it, or to catch a profile posing as something it is not — a "personal" number that is really a business, a photo that does not match the story.`,
                `It reads what the owner of that number made public: the profile photo, the "about" line, whether it is a business account, and when those last changed. It does not read messages — nobody can, and any tool claiming to pull deleted chats from a stranger's number is lying to you.`,
                `That is usually enough to settle the question that made you sign up. One payment, no subscription, and the same guarantee. The check takes about a minute.`,
            ],
            cta: 'Run My Check', signoff: '— The ZapSpy.ai Team',
        },
        es: {
            subject: 'La razón por la que la mayoría hace esta consulta',
            greeting: 'Hola %FIRSTNAME%,',
            paragraphs: [
                `Configuraste una consulta de número de WhatsApp hace un tiempo y nunca la hiciste. Sigue vinculada a tu correo, así que te doy una respuesta clara de para qué sirve.`,
                `La gente la hace por una de tres razones: confirmar que un número es real y está activo, ver quién está realmente detrás, o descubrir un perfil que aparenta ser algo que no es — un número "personal" que en realidad es de empresa, una foto que no coincide con la historia.`,
                `Lee lo que el dueño de ese número dejó público: la foto de perfil, la línea de "info", si es cuenta de empresa y cuándo cambió eso por última vez. No lee mensajes — nadie puede, y cualquier herramienta que diga sacar chats borrados del número de otra persona te está mintiendo.`,
                `Eso suele bastar para responder la duda que te hizo registrarte. Un solo pago, sin suscripción, y la misma garantía. La consulta lleva un minuto.`,
            ],
            cta: 'Hacer Mi Consulta', signoff: '— El equipo de ZapSpy.ai',
        },
    },
};

// Assunto B do v2: mesmo corpo (spread pra nunca divergir — se os corpos
// mudarem, o teste mede corpo e não assunto), só a linha de assunto muda,
// copiando uma frase que JÁ está no corpo, sem promessa nova.
const BASE2B = {
    category: 'blast_base_v2_sb', table: 'blast_assets_base_v2_sb',
    assets: { en: {}, es: {} }, status: { en: emptyStatus(), es: emptyStatus() },
    copy: {
        en: { ...BASE2.copy.en, subject: 'What a WhatsApp number actually shows' },
        es: { ...BASE2.copy.es, subject: 'Qué muestra realmente un número de WhatsApp' },
    },
};

function base2Html(lang) { return baseHtmlFor(BASE2, lang); }
function base2HtmlB(lang) { return baseHtmlFor(BASE2B, lang); }

// ===== FOLLOW-UP DA WAVE 2, SÓ PRO VÃO (toques 2 e 3 dos engajadores) =========
// Quem abre/clica a v2 e NUNCA passou pela cadeia genérica (openers/clickers)
// JÁ é capturado por ela sozinho — 164.347 pessoas. NÃO se duplica isso: seria
// dividir a mesma audiência e medir ruído em cima das esteiras que mais rendem
// (clickers_2 = US$86,87/mil).
//
// O vão real são ~15,8k que JÁ esgotaram openers_v1/clickers_v1 no tempo do v1:
// entraram no `already` da cadeia e não reentram, mesmo reabrindo agora com a
// v2. E quem abriu o v1 E o v2 é o lead mais quente que a base tem. Este
// follow-up pega exatamente essa fila, com gate anti-overlap: só entra quem já
// estava na cadeia genérica ANTES do envio da v2 (chain.first_at <= v2.sent_at),
// então o engajador fresco segue na cadeia genérica e ninguém leva as duas.
//
// Orçamento QUENTE (budgetFor, via autoDriveSpec) e não a cota fria: é gente que
// engajou, mesmo tratamento de openers/clickers. Copy honesta de base fria — sem
// "seu relatório/preço travado", que seria falso pra quem nunca rodou nada.
const V2_ENGAGE_CATS = [BASE2.category, BASE2B.category];
const V2_GENERIC_CHAIN = ['blast_openers_v1', 'blast_clickers_v1'];

const BASE2T2 = {
    category: 'blast_base_v2_2', table: 'blast_assets_base_v2_2',
    assets: { en: {}, es: {} }, status: { en: emptyStatus(), es: emptyStatus() },
    copy: {
        en: {
            subject: 'You keep opening these — but you never ran the check',
            greeting: 'Hi %FIRSTNAME%,',
            paragraphs: [
                `You have opened more than one of our notes about that WhatsApp number, so the curiosity is clearly there — you just never actually ran the check.`,
                `I am not going to invent a reason for you to: there is no secret report waiting and no price being "held" for you. What is true is simpler. The check takes about a minute, it is a single payment with no subscription, and it is covered by the guarantee.`,
                `It reads what the number's owner made public — the profile photo, the "about" line, whether it is a business account, and when those last changed. It does not read messages, and no honest tool will claim otherwise.`,
                `If you have kept opening these, here is the link that just runs it.`,
            ],
            cta: 'Run My Check', signoff: '— The ZapSpy.ai Team',
        },
        es: {
            subject: 'Sigues abriendo estos correos — pero nunca hiciste la consulta',
            greeting: 'Hola %FIRSTNAME%,',
            paragraphs: [
                `Abriste más de uno de nuestros correos sobre ese número de WhatsApp, así que la curiosidad claramente está ahí — solo que nunca llegaste a hacer la consulta.`,
                `No voy a inventarte un motivo: no hay un reporte secreto esperando ni un precio "reservado" para ti. Lo cierto es más simple. La consulta lleva un minuto, es un solo pago sin suscripción, y tiene garantía.`,
                `Lee lo que el dueño del número dejó público — la foto de perfil, la línea de "info", si es cuenta de empresa y cuándo cambió eso por última vez. No lee mensajes, y ninguna herramienta honesta dirá lo contrario.`,
                `Si has seguido abriendo estos correos, este es el enlace que simplemente la ejecuta.`,
            ],
            cta: 'Hacer Mi Consulta', signoff: '— El equipo de ZapSpy.ai',
        },
    },
};

const BASE2T3 = {
    category: 'blast_base_v2_3', table: 'blast_assets_base_v2_3',
    assets: { en: {}, es: {} }, status: { en: emptyStatus(), es: emptyStatus() },
    copy: {
        en: {
            subject: 'Last note about that number',
            greeting: 'Hi %FIRSTNAME%,',
            paragraphs: [
                `This is the last time I will write to you about running that check. You have opened these more than once, so instead of another note, here is the direct link.`,
                `One payment, no subscription, same guarantee. It reads only what the number's owner made public — never messages.`,
                `It takes about a minute. After this, I will stop emailing you about it.`,
            ],
            cta: 'Run My Check', signoff: '— The ZapSpy.ai Team',
        },
        es: {
            subject: 'Último correo sobre ese número',
            greeting: 'Hola %FIRSTNAME%,',
            paragraphs: [
                `Este es el último correo que te escribo sobre hacer esa consulta. Abriste estos correos más de una vez, así que en vez de otra nota, aquí va el enlace directo.`,
                `Un solo pago, sin suscripción, misma garantía. Lee solo lo que el dueño del número dejó público — nunca mensajes.`,
                `Lleva un minuto. Después de esto, dejo de escribirte al respecto.`,
            ],
            cta: 'Hacer Mi Consulta', signoff: '— El equipo de ZapSpy.ai',
        },
    },
};

// Toque 2: engajou na v2 (abriu/clicou) + já estava na cadeia genérica ANTES da
// v2 (o vão) + não comprou + recebeu a v2 há >= GAP + ainda não levou este toque.
async function audienceBaseV2T2(language, limit) {
    const limitClause = limit ? `LIMIT ${parseInt(limit, 10)}` : '';
    const r = await pool.queryRetry(`
        WITH sent_v2 AS (
            SELECT LOWER(email) AS email, MAX(sent_at) AS sent_at
            FROM email_dispatch_log
            WHERE category = ANY($3) AND language = $2 AND status = 'sent'
              AND sent_at <= NOW() - INTERVAL '${FOLLOWUP_GAP_HOURS} hours'
            GROUP BY 1
        ), eng AS (
            SELECT DISTINCT LOWER(t.email) AS email
            FROM email_tracking_events e
            JOIN email_tracking t ON t.track_id = e.track_id
            WHERE e.event_type IN ('open','click') AND t.category = ANY($3)
              AND t.language = $2 AND e.created_at > NOW() - INTERVAL '30 days'
        ), chain AS (
            SELECT LOWER(email) AS email, MIN(sent_at) AS first_at
            FROM email_dispatch_log
            WHERE category = ANY($4) AND status = 'sent'
            GROUP BY 1
        ), buyers AS (
            SELECT DISTINCT LOWER(email) AS email FROM transactions
            WHERE status='approved' AND email IS NOT NULL AND email <> ''
        ), already AS (
            SELECT LOWER(email) AS email FROM email_dispatch_log
            WHERE category=$1 AND language=$2 AND email_num=1 AND status IN ${TERMINAL}
            GROUP BY 1
        ), recente AS (
            SELECT LOWER(email) AS email FROM email_dispatch_log
            WHERE status='sent' AND sent_at > NOW() - INTERVAL '${FOLLOWUP_QUIET_HOURS} hours'
            GROUP BY 1
        )
        SELECT s.email, MAX(l.name) AS name, MAX(l.whatsapp) AS phone
        FROM sent_v2 s
        JOIN eng en ON en.email = s.email
        JOIN chain ch ON ch.email = s.email AND ch.first_at <= s.sent_at
        LEFT JOIN buyers b ON b.email = s.email
        LEFT JOIN already a ON a.email = s.email
        LEFT JOIN recente rc ON rc.email = s.email
        LEFT JOIN leads l ON LOWER(l.email) = s.email
        WHERE b.email IS NULL AND a.email IS NULL AND rc.email IS NULL
          AND ${blastGuard.freqCapClause('s.email')}
          AND ${blastGuard.hygieneClause('s.email')}
        GROUP BY s.email, s.sent_at
        ORDER BY s.sent_at DESC
        ${limitClause}
    `, [BASE2T2.category, language, V2_ENGAGE_CATS, V2_GENERIC_CHAIN]);
    return r.rows;
}

// Toque 3: recebeu o toque 2 há >= GAP, não comprou, não levou este toque. Não
// re-checa engajamento/cadeia — quem chegou no toque 2 já passou por esses gates.
async function audienceBaseV2T3(language, limit) {
    const limitClause = limit ? `LIMIT ${parseInt(limit, 10)}` : '';
    const r = await pool.queryRetry(`
        WITH prev AS (
            SELECT LOWER(email) AS email, MAX(sent_at) AS sent_at FROM email_dispatch_log
            WHERE category=$3 AND language=$2 AND email_num=1 AND status='sent'
              AND sent_at <= NOW() - INTERVAL '${FOLLOWUP_GAP_HOURS} hours'
            GROUP BY 1
        ), buyers AS (
            SELECT DISTINCT LOWER(email) AS email FROM transactions
            WHERE status='approved' AND email IS NOT NULL AND email <> ''
        ), already AS (
            SELECT LOWER(email) AS email FROM email_dispatch_log
            WHERE category=$1 AND language=$2 AND email_num=1 AND status IN ${TERMINAL}
            GROUP BY 1
        ), recente AS (
            SELECT LOWER(email) AS email FROM email_dispatch_log
            WHERE status='sent' AND sent_at > NOW() - INTERVAL '${FOLLOWUP_QUIET_HOURS} hours'
            GROUP BY 1
        )
        SELECT p.email, MAX(l.name) AS name, MAX(l.whatsapp) AS phone
        FROM prev p
        LEFT JOIN buyers b ON b.email = p.email
        LEFT JOIN already a ON a.email = p.email
        LEFT JOIN recente rc ON rc.email = p.email
        LEFT JOIN leads l ON LOWER(l.email) = p.email
        WHERE b.email IS NULL AND a.email IS NULL AND rc.email IS NULL
          AND ${blastGuard.freqCapClause('p.email')}
          AND ${blastGuard.hygieneClause('p.email')}
        GROUP BY p.email, p.sent_at
        ORDER BY p.sent_at DESC
        ${limitClause}
    `, [BASE2T3.category, language, BASE2T2.category]);
    return r.rows;
}

// Rampa própria, separada do teto global. O teto global (40k) é disputado por
// todos os motores e não sabe distinguir quem está aquecendo; esta esteira toca
// 133 mil pessoas que não recebem nada há tempo, e subir de uma vez é o que o
// Resend estranhou em 03/09. Os degraus são manuais de propósito: sobe-se a env
// depois de olhar a abertura do degrau anterior, não por relógio.
// Precedência igual à do teto global: app_settings.blast_base_daily >
// env BLAST_BASE_DAILY > 10000. Em app_settings porque o degrau é decisão de
// negócio e mudava só com deploy — e deploy no meio do dia é o que menos se
// quer numa esteira cujo teto conta por dia civil.
// Teto de 60000 é o mesmo DEFAULT_MAX do blast-guard: o degrau do frio nunca
// pode ser maior que o teto global, senão ele não é um degrau, é o teto todo.
function baseDaily() {
    const s = parseInt(appSettings.get('blast_base_daily', ''), 10);
    const n = parseInt(process.env.BLAST_BASE_DAILY || '10000', 10);
    const v = Number.isFinite(s) && s >= 0 ? s : n;
    return Number.isFinite(v) && v >= 0 && v <= 60000 ? v : 10000;
}

// ── A/B DE ASSUNTO NO DEGRAU 1 ──────────────────────────────────────────────
// O degrau 1 da base fria abre 1,7% contra 4,2% da recovery_v4 na MESMA base, e
// abertura e' o que o assunto decide. A diferenca de estrutura entre os dois:
//   v4  (4,2%): "Your scan on that number is ready"    -> existe algo seu, pronto
//   base (1,7%): "You never actually ran your check"   -> voce falhou
// O assunto B copia a estrutura do vencedor usando frase que JA esta no corpo
// ("It is still open on your email"), sem promessa nova.
//
// Por que uma esteira gemea em vez de um slot de variante: a tabela de assets e'
// chaveada por idioma, sem slot. Spec propria reaproveita loadAssets/runSimple
// sem migracao, e — de proposito, diferente do A/B da v4 — a variante carrega
// rastreio PROPRIO. No teste da v4 o corpo/rastreio sao identicos ao original,
// entao as aberturas dela sao gravadas na categoria do original e a abertura da
// variante mede 0,72% contra 3,50% enquanto a receita fica a 15% de distancia.
// Aquele teste nao consegue medir o que se propos a medir; este consegue.
const BASE_SB_PCT = (() => {
    const n = parseInt(process.env.BLAST_BASE_SB_PCT ?? '50', 10);
    return Number.isFinite(n) && n >= 0 && n <= 100 ? n : 50;
})();

// Coorte estavel por e-mail: a mesma pessoa cai sempre no mesmo braco, entao
// reenvio nao mistura os bracos e o resultado nao vira ruido. bit(28) em vez de
// bit(32) porque abs() do menor int estoura.
const COORTE_SQL = `(('x' || substr(md5('bsubj:' || LOWER(l.email)), 1, 7))::bit(28)::int % 100)`;

// Dia civil, nao janela rolante de 24h. Com a janela rolante o lote das 21h-23h
// de 09/09 (11.216, acima do teto) manteve o restante em zero por 10/09 inteiro:
// a esteira ficou muda o dia todo e so voltaria depois das 23h25. Pior, o horario
// escorregava pra mais tarde a cada dia, virando um lump noturno em vez de ritmo
// diario. Com data-TZ o teto zera a meia-noite e o degrau volta a ser por dia.
// Dentro de funcao de proposito: BASE1B e' declarado depois neste modulo, e o
// valor de `const` nao hoista. Chamada em runtime ja ve os dois.
// TODAS as waves da base fria dividem a MESMA cota diária/horária: o teto de
// aquecimento é da reputação do domínio, não de uma categoria. Somar v2 aqui é o
// que impede a wave nova de dobrar o volume frio do dia. (O `already` de cada
// wave é separado — ver audienceBase — pra o v2 re-alcançar quem recebeu o v1.)
function baseCats() { return [BASE1.category, BASE1B.category, BASE2.category, BASE2B.category]; }

// Reserva de curta duracao. O teto e' lido do banco a cada tick, mas os 4
// corredores do degrau 1 (2 idiomas x 2 assuntos) leem antes de qualquer um
// gravar, e cada um se acha sozinho — foi assim que ontem saiu 11.216 com teto
// de 10.000, e com o A/B seriam 4 leituras cegas em vez de 2. Cada concessao
// fica reservada por 10 min; depois disso as linhas ja estao no banco e a
// contagem real assume, entao a reserva nunca bloqueia de forma permanente.
// A reserva anterior vivia em memória do processo e expirava por relógio (10
// min). Os dois furos que ela tinha, medidos: o Render roda mais de um processo
// e a memória não atravessa processo; e um lote de ~1.000 leva ~9 min a 110/min,
// então a reserva morria junto com o envio e o corredor seguinte concedia de
// novo. Resultado: 10.894 com teto de 10.000 (11/09) e 11.216 (09/09).
// Aqui a concessão é um UPDATE atômico numa linha por dia civil: o Postgres
// serializa na chave, então quem ler depois já vê o concedido, em qualquer
// processo. Conta CONCESSÃO, não envio — mais conservador de propósito, porque
// pro teto de reputação é o que saiu pela porta que importa.
let _quotaPronta = false;
async function baseQuotaTabela() {
    if (_quotaPronta) return;
    await pool.query(`CREATE TABLE IF NOT EXISTS blast_base_quota (
        dia       DATE PRIMARY KEY,
        concedido INT NOT NULL DEFAULT 0,
        ultimo    INT NOT NULL DEFAULT 0,
        em        TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`);
    // Colunas do teto por hora, adicionadas depois: a tabela ja nasceu em
    // producao as 08:56 de 11/09 com 4 colunas.
    await pool.query(`ALTER TABLE blast_base_quota
        ADD COLUMN IF NOT EXISTS hora           INT NOT NULL DEFAULT -1,
        ADD COLUMN IF NOT EXISTS concedido_hora INT NOT NULL DEFAULT 0`);
    _quotaPronta = true;
}

// Teto por HORA, não só por dia. Sem ele o teto diário virava rajada: em 11/09 os
// 30.000 sairam em ~3 horas (10.894 na hora 00, 14.203 na hora 09, 1.580 na 10 e
// silencio no resto do dia), pico de 237 e-mails frios por minuto. Volume o
// filtro de spam tolera; taxa de subida ele nao — e a rajada nao rende mais,
// porque a fila de quem abre nao muda de tamanho por sair mais rapido.
// Padrao: espalha o teto do dia em 15 horas (30k -> 2.000/h), deixando 9 horas de
// folga pra um driver perdido ou um restart nao custarem o degrau do dia.
function baseHourly() {
    const s = parseInt(appSettings.get('blast_base_hourly', ''), 10);
    if (Number.isFinite(s) && s > 0) return s;
    const n = parseInt(process.env.BLAST_BASE_HOURLY || '', 10);
    if (Number.isFinite(n) && n > 0) return n;
    return Math.max(500, Math.ceil(baseDaily() / 15));
}

// Concede no máximo `quer`, respeitando o que falta pro teto do dia. Devolve
// quanto foi concedido (0 = degrau cumprido).
// A linha do dia nasce SEMEADA com o que já está no email_dispatch_log: sem
// isso, um deploy no meio do dia (ou a estreia desta tabela) zeraria a conta e
// liberaria um segundo teto inteiro no mesmo dia.
// `excluded.hora` carrega a hora corrente pro ramo do conflito sem subconsulta
// (subconsulta em ON CONFLICT DO UPDATE não é aceita em toda versão). Quando a
// hora virou, o gasto da hora anterior conta como zero — é assim que a janela
// deslizante nasce de uma linha só.
const HORA_GASTA = `(CASE WHEN blast_base_quota.hora = excluded.hora
                          THEN blast_base_quota.concedido_hora ELSE 0 END)`;
const CONCESSAO = `LEAST($3::int,
                         GREATEST(0, $4::int - blast_base_quota.concedido),
                         GREATEST(0, $5::int - ${HORA_GASTA}))`;

async function baseConcede(quer) {
    const n = Math.max(0, parseInt(quer, 10) || 0);
    if (!n) return 0;
    const teto = baseDaily();
    const tetoHora = baseHourly();
    try {
        await baseQuotaTabela();
        const r = await pool.queryRetry(`
            WITH alvo AS (
                SELECT (NOW() AT TIME ZONE $1)::date AS dia,
                       EXTRACT(HOUR FROM NOW() AT TIME ZONE $1)::int AS hora
            ), ja AS (
                SELECT COUNT(*)::int AS n FROM email_dispatch_log
                 WHERE category = ANY($2) AND status = 'sent'
                   AND (sent_at AT TIME ZONE $1)::date = (SELECT dia FROM alvo)
            )
            INSERT INTO blast_base_quota (dia, concedido, ultimo, hora, concedido_hora)
            SELECT alvo.dia,
                   ja.n + LEAST($3::int, GREATEST(0, $4::int - ja.n), $5::int),
                   LEAST($3::int, GREATEST(0, $4::int - ja.n), $5::int),
                   alvo.hora,
                   LEAST($3::int, GREATEST(0, $4::int - ja.n), $5::int)
              FROM alvo, ja
            ON CONFLICT (dia) DO UPDATE
               SET concedido      = blast_base_quota.concedido + ${CONCESSAO},
                   concedido_hora = ${HORA_GASTA} + ${CONCESSAO},
                   hora           = excluded.hora,
                   ultimo         = ${CONCESSAO},
                   em             = NOW()
            RETURNING ultimo`, [TZ, baseCats(), n, teto, tetoHora]);
        return r.rows[0]?.ultimo || 0;
    } catch (e) {
        // Degrada pra contagem do log em vez de parar a esteira: sem a cota o
        // teto volta a poder furar, mas furar é menos grave que não disparar. O
        // log grita pra isso não passar em silêncio. O freio por hora vale
        // também aqui — o caminho degradado é justamente quando não se quer uma
        // rajada por cima de um banco que já está com problema.
        console.error('[blast_base] cota atômica falhou, caindo pra contagem do log:', e.message);
        const r = await pool.queryRetry(
            `SELECT COUNT(*)::int AS dia_n,
                    COUNT(*) FILTER (WHERE date_trunc('hour', sent_at AT TIME ZONE $2)
                                         = date_trunc('hour', NOW() AT TIME ZONE $2))::int AS hora_n
               FROM email_dispatch_log
              WHERE category = ANY($1) AND status = 'sent'
                AND (sent_at AT TIME ZONE $2)::date = (NOW() AT TIME ZONE $2)::date`,
            [baseCats(), TZ],
        ).catch(() => ({ rows: [{ dia_n: 0, hora_n: 0 }] }));
        const { dia_n = 0, hora_n = 0 } = r.rows[0] || {};
        return Math.max(0, Math.min(n, teto - dia_n, tetoHora - hora_n));
    }
}

// Devolve o que foi concedido e não virou envio (fila menor que a concessão).
// Sem isto, um dia em que a fila seca cedo queimaria o resto do teto à toa.
async function baseDevolve(n) {
    const k = Math.max(0, parseInt(n, 10) || 0);
    if (!k) return;
    await pool.queryRetry(`
        UPDATE blast_base_quota
           SET concedido = GREATEST(0, concedido - $2::int),
               concedido_hora = CASE
                   WHEN hora = EXTRACT(HOUR FROM NOW() AT TIME ZONE $1)::int
                   THEN GREATEST(0, concedido_hora - $2::int)
                   ELSE concedido_hora END,
               em = NOW()
         WHERE dia = (NOW() AT TIME ZONE $1)::date`, [TZ, k]).catch(() => {});
}

// Só leitura, pra log e painel. Usa o MAIOR entre concedido e enviado: se a
// cota cair, o envio real ainda segura a conta.
async function baseRestanteHoje() {
    const r = await pool.queryRetry(`
        SELECT GREATEST(0, $3::int - GREATEST(
                   COALESCE((SELECT concedido FROM blast_base_quota
                              WHERE dia = (NOW() AT TIME ZONE $1)::date), 0),
                   (SELECT COUNT(*)::int FROM email_dispatch_log
                     WHERE category = ANY($2) AND status = 'sent'
                       AND (sent_at AT TIME ZONE $1)::date = (NOW() AT TIME ZONE $1)::date)
               ))::int AS n`, [TZ, baseCats(), baseDaily()],
    ).catch(() => ({ rows: [{ n: 0 }] }));
    return r.rows[0]?.n || 0;
}

// Ordem da fila importa mais aqui do que nas outras: quem deu alvo real converte
// a 5,94% contra 2,415% de quem não deu, e os endereços que devolvemos pra base
// em 1º/set medem 0,021% contra 0,108% do resto. Então alvo real primeiro,
// devolvido por último, e o lote do dia acaba antes de chegar no pior pedaço.
async function audienceBase(language, limit, variante = 'a', alreadyCats = null) {
    // `already` é POR-WAVE: quem recebeu o v1 tem que reentrar no v2 (o ponto do
    // re-blast), então cada wave só exclui quem recebeu ELA. A cota (baseConcede)
    // segue somando todas as waves — teto de aquecimento é compartilhado.
    const cats = alreadyCats || [BASE1.category, BASE1B.category];
    // O freio da rampa mora aqui, e não só no piloto, pra valer também no
    // disparo manual: nas outras esteiras o manual fura o gate de propósito,
    // mas aqui atrás do gate tem 133 mil pessoas frias e um clique errado no
    // painel repetiria 02/09.
    // Concede ANTES de montar a fila. A ordem é o conserto: antes a fila era
    // montada e só depois reservada, então dois corredores montavam 1.500 cada
    // achando que tinham o teto todo.
    const concedido = await baseConcede(parseInt(limit, 10) || baseDaily());
    if (concedido <= 0) {
        // Distingue os dois freios de propósito: "cumpriu o dia" e "esperando a
        // próxima hora" pedem reações opostas de quem lê o log.
        const resta = await baseRestanteHoje();
        console.log(`[${BASE1.category}] sem cota agora — ${resta > 0
            ? `freio da hora (${baseHourly()}/h), ainda faltam ${resta} no dia`
            : `degrau do dia cumprido (${baseDaily()})`}`);
        return [];
    }
    const limitClause = `LIMIT ${concedido}`;
    const langs = language === 'es'
        ? ['es', 'espanhol', 'spanish', 'mtz-es']
        : ['en', 'ingles', 'english', 'mtz-en'];
    const ph = langs.map((_, i) => `$${i + 2}`).join(', ');
    const r = await pool.queryRetry(`
        WITH buyers AS (
            SELECT DISTINCT LOWER(email) AS email FROM transactions
            WHERE status='approved' AND email IS NOT NULL AND email <> ''
        ), already AS (
            SELECT LOWER(email) AS email FROM email_dispatch_log
            WHERE category = ANY($1) AND status IN ${TERMINAL}
            GROUP BY 1
        ), recente AS (
            SELECT LOWER(email) AS email FROM email_dispatch_log
            WHERE status='sent' AND sent_at > NOW() - INTERVAL '20 hours'
            GROUP BY 1
        ), devolvido AS (
            SELECT LOWER(email) AS email FROM resend_suppressions_devolvidos
        )
        SELECT LOWER(l.email) AS email, MAX(l.name) AS name, MAX(l.whatsapp) AS phone,
               BOOL_OR(d.email IS NOT NULL) AS devolvido,
               BOOL_OR(l.target_phone IS NOT NULL AND l.target_phone <> '') AS com_alvo
        FROM leads l
        LEFT JOIN buyers b   ON b.email  = LOWER(l.email)
        LEFT JOIN already a  ON a.email  = LOWER(l.email)
        LEFT JOIN recente rc ON rc.email = LOWER(l.email)
        LEFT JOIN devolvido d ON d.email = LOWER(l.email)
        WHERE l.email IS NOT NULL AND l.email <> ''
          AND l.funnel_language IN (${ph})
          AND COALESCE(l.total_spent, 0) = 0
          AND b.email IS NULL AND a.email IS NULL AND rc.email IS NULL
          AND ${blastGuard.freqCapClause('LOWER(l.email)')}
          AND ${blastGuard.hygieneClause('LOWER(l.email)')}
          ${variante === 'b' ? `AND ${COORTE_SQL} < ${BASE_SB_PCT}` : `AND ${COORTE_SQL} >= ${BASE_SB_PCT}`}
        GROUP BY LOWER(l.email)
        ORDER BY devolvido ASC, com_alvo DESC
        ${limitClause}
    `, [cats, ...langs]);
    // Fila menor que a concessão (idioma esgotando): devolve a diferença, senão
    // o espanhol — que tem pool pequeno — queimaria teto do inglês à toa.
    if (r.rows.length < concedido) await baseDevolve(concedido - r.rows.length);
    return r.rows;
}

async function audienceBaseB(language, limit) { return audienceBase(language, limit, 'b', [BASE1.category, BASE1B.category]); }
// v2: mesmo motor, `already` só da dupla v2 (re-alcança quem recebeu o v1).
const BASE2_CATS = [BASE2.category, BASE2B.category];
async function audienceBase2(language, limit) { return audienceBase(language, limit, 'a', BASE2_CATS); }
async function audienceBase2B(language, limit) { return audienceBase(language, limit, 'b', BASE2_CATS); }

mount(BASE1, '/api/admin/dispatch/blast-base', audienceBase, baseHtml, (l) => `ZapSpy - Base v1 ${l.toUpperCase()}`);
mount(BASE1B, '/api/admin/dispatch/blast-base-sb', audienceBaseB, baseHtmlB, (l) => `ZapSpy - Base v1 SB ${l.toUpperCase()}`);
mount(BASE2, '/api/admin/dispatch/blast-base-v2', audienceBase2, base2Html, (l) => `ZapSpy - Base v2 ${l.toUpperCase()}`);
mount(BASE2B, '/api/admin/dispatch/blast-base-v2-sb', audienceBase2B, base2HtmlB, (l) => `ZapSpy - Base v2 SB ${l.toUpperCase()}`);
// Follow-up da v2 (toques 2 e 3 do vão de engajadores). Página de oferta da base
// — honesta pra quem nunca rodou nada (sem "unlock/relatório salvo").
const baseOffer = (l) => BASE_URL_PG[l] || BASE_URL_PG.en;
mount(BASE2T2, '/api/admin/dispatch/blast-base-v2-2', audienceBaseV2T2, followupHtml(BASE2T2, baseOffer), (l) => `ZapSpy - Base v2 T2 ${l.toUpperCase()}`);
mount(BASE2T3, '/api/admin/dispatch/blast-base-v2-3', audienceBaseV2T3, followupHtml(BASE2T3, baseOffer), (l) => `ZapSpy - Base v2 T3 ${l.toUpperCase()}`);

mount(CROSS, '/api/admin/dispatch/blast-cross-zap', audienceCross, crossHtml, (l) => `ZapSpy - Cross Zap ${l.toUpperCase()}`);
mount(CROSS_GRAM, '/api/admin/dispatch/blast-cross-gram', audienceCrossGram, crossGramHtml, (l) => `ZapSpy - Cross Gram ${l.toUpperCase()}`);
mount(CLICK, '/api/admin/dispatch/blast-clickers', audienceClickers, clickHtml, (l) => `ZapSpy - Clickers ${l.toUpperCase()}`);
mount(OPEN, '/api/admin/dispatch/blast-openers', audienceOpeners, openersHtml, (l) => `ZapSpy - Openers ${l.toUpperCase()}`);
mount(OPEN2, '/api/admin/dispatch/blast-openers-2', audOpen2, followupHtml(OPEN2, openPage), (l) => `ZapSpy - Openers 2 ${l.toUpperCase()}`);
mount(OPEN3, '/api/admin/dispatch/blast-openers-3', audOpen3, followupHtml(OPEN3, openPage), (l) => `ZapSpy - Openers 3 ${l.toUpperCase()}`);
mount(CLICK2, '/api/admin/dispatch/blast-clickers-2', audClick2, followupHtml(CLICK2, clickPage), (l) => `ZapSpy - Clickers 2 ${l.toUpperCase()}`);
mount(CLICK3, '/api/admin/dispatch/blast-clickers-3', audClick3, followupHtml(CLICK3, clickPage), (l) => `ZapSpy - Clickers 3 ${l.toUpperCase()}`);

// Reescreve o HTML da campanha AC já existente do spec pra injetar pixel/link
// rastreado. createAsset sai cedo quando a campanha já existe, então mensagens
// criadas antes do rastreio (clickers/cross) ficavam cegas. Uma vez por boot.
async function refreshSpecHtml(spec, htmlFn) {
    await loadAssets(spec);
    for (const lang of LANGS) {
        const asset = spec.assets[lang];
        if (!asset?.messageId) continue;
        try {
            const payload = {
                id: asset.messageId, format: 'html', subject: spec.copy[lang].subject,
                fromemail: BLAST_FROM_EMAIL, fromname: 'ZapSpy.ai', reply2: BLAST_FROM_EMAIL,
                charset: 'utf-8', encoding: 'quoted-printable', textcopy: '', html: htmlFn(lang),
            };
            if (asset.listId) payload[`p[${asset.listId}]`] = String(asset.listId);
            const r = await acPost('message_edit', payload);
            if (r?.result_code === 0) console.error(`[${spec.category}] message_edit ${lang} recusado: ${r.result_message}`);
            else console.log(`[${spec.category}] HTML ${lang} atualizado (rastreio)`);
        } catch (e) { console.error(`[${spec.category}] refresh ${lang} falhou: ${e.message}`); }
    }
}

async function autoDriveSpec(spec, envKey, audienceFn, htmlFn, listNameFn) {
    if (process.env[envKey] === '0') return;
    if (!spec._htmlRefreshed) {
        await refreshSpecHtml(spec, htmlFn).catch((e) => console.error(`[${spec.category}] refresh boot:`, e.message));
        spec._htmlRefreshed = true;
    }
    const batch = await blastGuard.budgetFor(
        Math.max(parseInt(process.env.BLAST_EXTRA_BATCH || '1500', 10), 50), spec.category);
    if (batch <= 0) return;
    for (const lang of LANGS) {
        if (spec.status[lang].running) continue;
        try {
            await loadAssets(spec);
            if (!spec.assets[lang]?.campaignId) {
                const c = spec.copy[lang];
                await createAsset(spec, lang, htmlFn(lang), c.subject, listNameFn(lang));
            }
            const audience = await audienceFn(lang, batch);
            if (!audience.length) {
                console.log(`[${spec.category}-auto] ${lang} audience=0`);
                continue;
            }
            const batchId = `auto_${spec.category}_${Date.now()}_${lang}`;
            spec.status[lang] = { ...emptyStatus(), running: true, language: lang, total: audience.length, startedAt: new Date().toISOString(), lastUpdate: new Date().toISOString(), batchId };
            console.log(`[${spec.category}-auto] ${lang} audience=${audience.length}`);
            runSimple(spec, lang, audience, batchId, false, 2).catch(e => {
                spec.status[lang].running = false;
                spec.status[lang].errors.push(e.message);
            });
        } catch (e) {
            console.error(`[${spec.category}-auto] ${lang}:`, e.message);
        }
    }
}

// Nasce DESLIGADA: BLAST_BASE_AUTO precisa valer '1'. As outras esteiras ligam
// por padrão e se desligam com '0', mas esta toca 133 mil endereços frios e o
// padrão seguro é o contrário — ninguém deve acordar com ela rodando por ter
// feito deploy.
async function autoDriveBase() {
    if (process.env.BLAST_BASE_AUTO !== '1') return;
    // A antes de B de proposito: a reserva de A ja desconta do teto que B le, e
    // o assunto conhecido tem prioridade se sobrar pouco no dia.
    await autoDriveSpec(BASE1, 'BLAST_BASE_AUTO', audienceBase, baseHtml, (l) => `ZapSpy - Base v1 ${l.toUpperCase()}`);
    if (BASE_SB_PCT > 0) {
        await autoDriveSpec(BASE1B, 'BLAST_BASE_AUTO', audienceBaseB, baseHtmlB, (l) => `ZapSpy - Base v1 SB ${l.toUpperCase()}`);
    }
    // Wave 2 (ângulo novo) DEPOIS do v1: o v1 está esgotado e devolve a cota que
    // não usou (audiência 0 → baseDevolve), então o v2 herda o teto frio do dia
    // inteiro. Interruptor próprio BLAST_BASE_V2_AUTO=0 desliga só o v2 sem mexer
    // no v1; sem ele, segue o BLAST_BASE_AUTO master.
    if (process.env.BLAST_BASE_V2_AUTO !== '0') {
        // ALTERNA A ORDEM A/B POR HORA. O teto frio é por HORA e é consumido em
        // sequência: quem roda primeiro (com en+es) come as ~2.000/h inteiras e
        // o segundo braço fica em 0. Medido: em 20/09 o A mandou 7.404 e o B
        // (blast_base_v2_sb) mandou ZERO o dia todo — ou seja, metade da base
        // (hash<50, 83.882 pessoas) parada e o A/B de assunto cego. Pior: no v1
        // o assunto B converteu 13 vendas contra 4 do A, então rodar só o A é
        // rodar só o pior assunto. Alternando por hora UTC, cada braço tem a
        // primeira mordida em horas intercaladas e os dois drenam ~50/50.
        const bPrimeiro = BASE_SB_PCT > 0 && Math.floor(Date.now() / 3600000) % 2 === 1;
        const rodaA = () => autoDriveSpec(BASE2, 'BLAST_BASE_AUTO', audienceBase2, base2Html, (l) => `ZapSpy - Base v2 ${l.toUpperCase()}`);
        const rodaB = () => autoDriveSpec(BASE2B, 'BLAST_BASE_AUTO', audienceBase2B, base2HtmlB, (l) => `ZapSpy - Base v2 SB ${l.toUpperCase()}`);
        if (bPrimeiro) { await rodaB(); await rodaA(); }
        else { await rodaA(); if (BASE_SB_PCT > 0) await rodaB(); }
    }
}

async function autoDriveCrossZap() {
    await autoDriveSpec(CROSS, 'BLAST_CROSS_ZAP_AUTO', audienceCross, crossHtml, (l) => `ZapSpy - Cross Zap ${l.toUpperCase()}`);
}
async function autoDriveCrossGram() {
    await autoDriveSpec(CROSS_GRAM, 'BLAST_CROSS_GRAM_AUTO', audienceCrossGram, crossGramHtml, (l) => `ZapSpy - Cross Gram ${l.toUpperCase()}`);
}
async function autoDriveClickers() {
    await autoDriveSpec(CLICK, 'BLAST_CLICKERS_AUTO', audienceClickers, clickHtml, (l) => `ZapSpy - Clickers ${l.toUpperCase()}`);
}
async function autoDriveOpeners() {
    await autoDriveSpec(OPEN, 'BLAST_OPENERS_AUTO', audienceOpeners, openersHtml, (l) => `ZapSpy - Openers ${l.toUpperCase()}`);
}

// Toques 2 e 3 de openers e clickers. BLAST_FOLLOWUPS_AUTO=0 derruba os quatro.
// Os toques de opener têm interruptor próprio (BLAST_OPENERS_FOLLOWUP_AUTO=0)
// porque medem muito pior que os de clicker e disputam o mesmo teto diário: em
// 3/set o openers_2 rendeu US$5,83/mil e o openers_3 US$0, contra US$86,87/mil
// do clickers_2 — desligar pelo gate comum levaria o clicker junto.
// Rodam em sequência: 2 antes de 3 pra o gate do 3 enxergar o 2 recém-enviado.
async function autoDriveFollowups() {
    if (process.env.BLAST_FOLLOWUPS_AUTO === '0') return;
    await autoDriveSpec(OPEN2, 'BLAST_OPENERS_FOLLOWUP_AUTO', audOpen2, followupHtml(OPEN2, openPage), (l) => `ZapSpy - Openers 2 ${l.toUpperCase()}`);
    await autoDriveSpec(CLICK2, 'BLAST_FOLLOWUPS_AUTO', audClick2, followupHtml(CLICK2, clickPage), (l) => `ZapSpy - Clickers 2 ${l.toUpperCase()}`);
    await autoDriveSpec(OPEN3, 'BLAST_OPENERS_FOLLOWUP_AUTO', audOpen3, followupHtml(OPEN3, openPage), (l) => `ZapSpy - Openers 3 ${l.toUpperCase()}`);
    await autoDriveSpec(CLICK3, 'BLAST_FOLLOWUPS_AUTO', audClick3, followupHtml(CLICK3, clickPage), (l) => `ZapSpy - Clickers 3 ${l.toUpperCase()}`);
    // Follow-up da base v2 (só o vão de ~15,8k engajadores fora da cadeia
    // genérica). Orçamento quente via budgetFor, igual openers/clickers. Toque 2
    // antes do 3 pra o gate do 3 enxergar o 2 recém-enviado. Interruptor próprio
    // BLAST_BASE_V2_FU_AUTO=0 desliga só isto.
    if (process.env.BLAST_BASE_V2_FU_AUTO !== '0') {
        await autoDriveSpec(BASE2T2, 'BLAST_BASE_V2_FU_AUTO', audienceBaseV2T2, followupHtml(BASE2T2, baseOffer), (l) => `ZapSpy - Base v2 T2 ${l.toUpperCase()}`);
        await autoDriveSpec(BASE2T3, 'BLAST_BASE_V2_FU_AUTO', audienceBaseV2T3, followupHtml(BASE2T3, baseOffer), (l) => `ZapSpy - Base v2 T3 ${l.toUpperCase()}`);
    }
}

module.exports = router;
module.exports.autoDriveBase = autoDriveBase;
module.exports.autoDriveCrossZap = autoDriveCrossZap;
module.exports.autoDriveCrossGram = autoDriveCrossGram;
module.exports.autoDriveClickers = autoDriveClickers;
module.exports.autoDriveOpeners = autoDriveOpeners;
module.exports.autoDriveFollowups = autoDriveFollowups;
