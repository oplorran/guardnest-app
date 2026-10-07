'use strict';
// ── DC-REVIEW (SHADOW / MEDIÇÃO) ────────────────────────────────────────────
// NÃO bloqueia e NÃO muda nenhuma decisão do cloaker. Só REGISTRA os bloqueios
// por motivo 'datacenter' que JÁ TINHAM sinal de anúncio (fbclid/atk), pra a
// gente medir quantos parecem HUMANO REAL (webview do app Instagram/Facebook no
// celular) vs ROBÔ/revisor (UA genérico, headless, desktop).
//
// Objetivo: responder com NÚMERO — "datacenter/VPN pode ser comprador real?" —
// antes de mexer em qualquer bloqueio. Depois de ~1 dia, consultar:
//   SELECT ua_class, count(*) n, count(distinct ip) ips
//   FROM cloaking_dc_samples GROUP BY 1 ORDER BY 2 DESC;
//
// Liga/desliga por CLOAKING_DC_REVIEW (default ligado). Fire-and-forget: nunca
// derruba o request.

const pool = require('../database');

let ensured = false;
async function ensureTable() {
    if (ensured) return;
    await pool.query(`CREATE TABLE IF NOT EXISTS cloaking_dc_samples (
        id BIGSERIAL PRIMARY KEY,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        host TEXT,
        path TEXT,
        ip TEXT,
        ua_class TEXT,
        mobile BOOLEAN,
        inapp BOOLEAN,
        ua TEXT
    )`);
    // Colunas do detector de IP (org/isp/flags/fonte) — pra curar com precisão
    // quais serviços de privacidade liberar. ADD IF NOT EXISTS: idempotente.
    await pool.query(`ALTER TABLE cloaking_dc_samples
        ADD COLUMN IF NOT EXISTS vpn_org TEXT,
        ADD COLUMN IF NOT EXISTS vpn_isp TEXT,
        ADD COLUMN IF NOT EXISTS vpn_hosting BOOLEAN,
        ADD COLUMN IF NOT EXISTS vpn_proxy BOOLEAN,
        ADD COLUMN IF NOT EXISTS vpn_relay BOOLEAN,
        ADD COLUMN IF NOT EXISTS vpn_source TEXT`);
    ensured = true;
}

// Classifica o User-Agent em: inapp (webview do app social = humano real),
// mobile_browser (celular, navegador normal), desktop, ou bot (headless/genérico).
function classify(ua) {
    const s = String(ua || '');
    const bot = !s || /bot|crawl|spider|headless|phantom|puppeteer|playwright|python|curl|wget|node-fetch|go-http|java\/|okhttp|facebookexternalhit|preview|scrap|monitor|uptime|lighthouse|electron/i.test(s);
    const inapp = /Instagram|FBAN|FBAV|FB_IAB|FBIOS|FBSV|\[FB|Line\/|musical_ly|TikTok|Bytedance|Snapchat|Pinterest/i.test(s);
    const mobile = /iPhone|iPad|iPod|Android|Mobile|iOS|Windows Phone/i.test(s);
    let ua_class;
    if (bot) ua_class = 'bot';
    else if (inapp) ua_class = 'inapp';
    else if (mobile) ua_class = 'mobile_browser';
    else ua_class = 'desktop';
    return { ua_class, mobile: !!mobile, inapp: !!inapp };
}

// opts: { host, path, ip, ua, vpnInfo }
function observe(opts) {
    if ((process.env.CLOAKING_DC_REVIEW || 'true').toLowerCase() === 'false') return;
    const o = opts || {};
    const v = o.vpnInfo || {};
    setImmediate(async () => {
        try {
            await ensureTable();
            const { ua_class, mobile, inapp } = classify(o.ua);
            await pool.query(
                `INSERT INTO cloaking_dc_samples
                   (host, path, ip, ua_class, mobile, inapp, ua,
                    vpn_org, vpn_isp, vpn_hosting, vpn_proxy, vpn_relay, vpn_source)
                 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
                [o.host || null, o.path || null, o.ip || null, ua_class, mobile, inapp, String(o.ua || '').slice(0, 300),
                 v.org || null, v.isp || null, (typeof v.hosting === 'boolean' ? v.hosting : null),
                 (typeof v.proxy === 'boolean' ? v.proxy : null), (typeof v.relay === 'boolean' ? v.relay : null), v.source || null]
            );
        } catch (e) { /* nunca derruba o request */ }
    });
}

// ── HEADERS-REVIEW (SHADOW / MEDIÇÃO) ───────────────────────────────────────
// Mesma ideia do DC-REVIEW, mas pro bucket 'headers' (bloqueio por ausência de
// Accept E Accept-Language). Registra UA + indicadores de navegador real
// (sec-ch-ua, sec-fetch-mode) pra decidir se são bots (correto) ou navegador
// real com headers estranhos (falso-positivo a corrigir).
let ensuredH = false;
async function ensureHeadersTable() {
    if (ensuredH) return;
    await pool.query(`CREATE TABLE IF NOT EXISTS cloaking_headers_samples (
        id BIGSERIAL PRIMARY KEY,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        host TEXT, path TEXT, ip TEXT,
        ua_class TEXT, has_sec_ch_ua BOOLEAN, has_sec_fetch BOOLEAN,
        sec_ch_ua TEXT, referer TEXT, ua TEXT
    )`);
    ensuredH = true;
}

// opts: { host, path, ip, ua, secChUa, secFetchMode, referer }
function observeHeaders(opts) {
    if ((process.env.CLOAKING_HEADERS_REVIEW || 'true').toLowerCase() === 'false') return;
    const o = opts || {};
    setImmediate(async () => {
        try {
            await ensureHeadersTable();
            const { ua_class } = classify(o.ua);
            await pool.query(
                `INSERT INTO cloaking_headers_samples
                   (host, path, ip, ua_class, has_sec_ch_ua, has_sec_fetch, sec_ch_ua, referer, ua)
                 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
                [o.host || null, o.path || null, o.ip || null, ua_class,
                 !!o.secChUa, !!o.secFetchMode, String(o.secChUa || '').slice(0, 120),
                 String(o.referer || '').slice(0, 120), String(o.ua || '').slice(0, 300)]
            );
        } catch (e) { /* nunca derruba o request */ }
    });
}

// ── LOST-REVIEW genérico (SHADOW / MEDIÇÃO) ─────────────────────────────────
// Registra, por motivo, bloqueios que PODERIAM ser lead real (ex.: 'sticky_stuck'
// = clique com sinal que caiu num cookie cloak_seen=w; 'desktop' = desktop com
// sinal). Só mede, não muda nada. Desliga com CLOAKING_LOST_REVIEW=false.
let ensuredG = false;
async function ensureGenericTable() {
    if (ensuredG) return;
    await pool.query(`CREATE TABLE IF NOT EXISTS cloaking_lost_samples (
        id BIGSERIAL PRIMARY KEY,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        reason TEXT, host TEXT, path TEXT, ip TEXT,
        ua_class TEXT, mobile BOOLEAN, inapp BOOLEAN,
        has_sec_ch_ua BOOLEAN, referer TEXT, ua TEXT
    )`);
    ensuredG = true;
}

// observeLost(reason, { host, path, ip, ua, secChUa, referer })
function observeLost(reason, opts) {
    if ((process.env.CLOAKING_LOST_REVIEW || 'true').toLowerCase() === 'false') return;
    const o = opts || {};
    setImmediate(async () => {
        try {
            await ensureGenericTable();
            const { ua_class, mobile, inapp } = classify(o.ua);
            await pool.query(
                `INSERT INTO cloaking_lost_samples
                   (reason, host, path, ip, ua_class, mobile, inapp, has_sec_ch_ua, referer, ua)
                 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
                [String(reason || '').slice(0, 30), o.host || null, o.path || null, o.ip || null,
                 ua_class, mobile, inapp, !!o.secChUa, String(o.referer || '').slice(0, 120), String(o.ua || '').slice(0, 300)]
            );
        } catch (e) { /* nunca derruba o request */ }
    });
}

module.exports = { observe, observeHeaders, observeLost, classify };
