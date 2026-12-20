/**
 * Adaptador Express do funil Cash Club (csc).
 *
 * O app Next é exportado como HTML estático e servido por express.static, então
 * as rotas de API que existiam como route handlers do Next viram estas rotas.
 * Tabelas têm prefixo `mymoney_` pra não colidir com as do guard (a `leads` do
 * guard exige `whatsapp` NOT NULL, schema diferente).
 *
 * Envs:
 *   DATABASE_URL            Postgres (herdado do guard)
 *   FB_PIXEL_ID/_2          + FB_CAPI_TOKEN/_2   CAPI
 *   FB_API_VERSION, FB_TEST_EVENT_CODE           opcionais
 *   PAGGINS_WEBHOOK_SECRET  assinatura HMAC do webhook
 *   RESEND_API_KEY, RESEND_FROM                  entrega de acesso
 *   INWORLD_API_KEY                              TTS do nome
 *   MYMONEY_ADMIN_KEY       painel de leads/cloaker (default: CLOAK_ADMIN_KEY)
 *   MYMONEY_PUBLIC_URL      base pública dos links em e-mail (default: PUBLIC_URL)
 */
const { createHash, createHmac, timingSafeEqual } = require("crypto");
const pool = require("../database");

const TTS_ENDPOINT = "https://api.inworld.ai/tts/v1/voice";
const TTS_VOICE = "Nate";
const TTS_MODEL = "inworld-tts-2";
const TTS_SAMPLE_RATE = 48000;
const TTS_BIT_RATE = 64000;
const TTS_MAX_CHARS = 40;
const TTS_TIMEOUT = 12000;
const TTS_CACHE = new Map();
const TTS_CACHE_MAX = 400;

/** Base pública das URLs que saem em e-mail/metadata. Sem domínio fixo. */
function publicBase() {
    return (
        process.env.MYMONEY_PUBLIC_URL ||
        process.env.PUBLIC_URL ||
        "https://cashclub.site"
    ).replace(/\/+$/, "");
}

let schemaReady = false;
async function ensureSchema() {
    if (schemaReady) return true;
    if (!process.env.DATABASE_URL) return false;
    await pool.query(`
        CREATE TABLE IF NOT EXISTS mymoney_leads (
            id SERIAL PRIMARY KEY,
            email VARCHAR(255) NOT NULL,
            first_name VARCHAR(120),
            funnel VARCHAR(60),
            event VARCHAR(60),
            utm_source VARCHAR(120),
            utm_medium VARCHAR(120),
            utm_campaign VARCHAR(160),
            utm_content VARCHAR(160),
            utm_term VARCHAR(160),
            fbc VARCHAR(255),
            fbp VARCHAR(255),
            fbclid VARCHAR(255),
            visitor_id VARCHAR(120),
            ip VARCHAR(64),
            user_agent TEXT,
            page_url TEXT,
            created_at TIMESTAMPTZ DEFAULT NOW()
        )`);
    // Coluna criada depois: ADD COLUMN porque a tabela pode já existir.
    await pool.query(`ALTER TABLE mymoney_leads ADD COLUMN IF NOT EXISTS visitor_id VARCHAR(120)`);
    await pool.query(`CREATE INDEX IF NOT EXISTS idx_mymoney_leads_visitor ON mymoney_leads (visitor_id)`);
    await pool.query(`CREATE INDEX IF NOT EXISTS idx_mymoney_leads_created ON mymoney_leads (created_at DESC)`);
    await pool.query(`
        CREATE TABLE IF NOT EXISTS mymoney_access_sent (
            email VARCHAR(255) PRIMARY KEY,
            tx_id VARCHAR(120),
            value NUMERIC,
            created_at TIMESTAMPTZ DEFAULT NOW()
        )`);
    await pool.query(`
        CREATE TABLE IF NOT EXISTS mymoney_cloak_daily (
            date DATE NOT NULL,
            outcome VARCHAR(10) NOT NULL,
            reason VARCHAR(30) NOT NULL DEFAULT '-',
            country VARCHAR(4) NOT NULL DEFAULT '?',
            device VARCHAR(10) NOT NULL DEFAULT '?',
            n BIGINT NOT NULL DEFAULT 0,
            PRIMARY KEY (date, outcome, reason, country, device)
        )`);
    await pool.query(`CREATE INDEX IF NOT EXISTS idx_mymoney_cloak_date ON mymoney_cloak_daily (date DESC)`);
    await pool.query(`
        CREATE TABLE IF NOT EXISTS mymoney_cloak_lost (
            id SERIAL PRIMARY KEY,
            reason VARCHAR(30),
            country VARCHAR(4),
            ip VARCHAR(64),
            ua TEXT,
            path TEXT,
            fbclid BOOLEAN DEFAULT FALSE,
            created_at TIMESTAMPTZ DEFAULT NOW()
        )`);
    await pool.query(`CREATE INDEX IF NOT EXISTS idx_mymoney_cloak_lost ON mymoney_cloak_lost (created_at DESC)`);
    await pool.query(`
        CREATE TABLE IF NOT EXISTS mymoney_buyer_fp (
            id SERIAL PRIMARY KEY,
            country VARCHAR(4),
            device VARCHAR(10),
            hour_utc SMALLINT,
            utm_source VARCHAR(120),
            created_at TIMESTAMPTZ DEFAULT NOW()
        )`);
    // URL de entrada do funil, gravada sem e-mail. Serve para ver como a
    // pessoa chegou, inclusive quando ela sai antes de deixar contato.
    await pool.query(`
        CREATE TABLE IF NOT EXISTS mymoney_visits (
            id SERIAL PRIMARY KEY,
            page_url TEXT NOT NULL,
            host VARCHAR(180),
            ref VARCHAR(80),
            utm_source VARCHAR(120),
            utm_medium VARCHAR(120),
            utm_campaign VARCHAR(160),
            utm_content VARCHAR(160),
            utm_term VARCHAR(160),
            atk VARCHAR(180),
            fbclid VARCHAR(255),
            created_at TIMESTAMPTZ DEFAULT NOW()
        )`);
    await pool.query(`CREATE INDEX IF NOT EXISTS idx_mymoney_visits_created ON mymoney_visits (created_at DESC)`);
    schemaReady = true;
    return true;
}

const sha256 = (v) => {
    if (!v) return undefined;
    const n = String(v).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
    return n ? createHash("sha256").update(n).digest("hex") : undefined;
};
const hashPhone = (v) => {
    if (!v) return undefined;
    const d = String(v).replace(/\D/g, "");
    return d.length >= 8 ? createHash("sha256").update(d).digest("hex") : undefined;
};
const clientIp = (req) =>
    (req.headers["x-forwarded-for"] || "").split(",")[0].trim() || req.headers["x-real-ip"] || req.ip || undefined;

function adminKey() {
    return process.env.MYMONEY_ADMIN_KEY || process.env.CLOAK_ADMIN_KEY || process.env.LEADS_ADMIN_KEY || "cupula2026";
}

/* ── Meta CAPI ─────────────────────────────────────────────────────────── */

// req opcional: o pixel do DOMÍNIO (afiliado_dominio) entra na frente dos da
// env. O /csc não passa pelo gestorCheckout, então sem isso o Lead/Purchase
// sairia no pixel padrão do processo, e não no do domínio que serviu a página.
function metaPixels(req) {
    const out = [];
    try {
        const host = String((req && (req.headers["x-forwarded-host"] || req.hostname)) || "")
            .split(",")[0].trim();
        const dom = require("../services/afiliado-dominio").pixelPara(host);
        if (dom && dom.id && dom.token) out.push({ pixel: dom.id, token: dom.token });
    } catch (_e) { /* fail-open */ }
    if (process.env.FB_PIXEL_ID && process.env.FB_CAPI_TOKEN) {
        out.push({ pixel: process.env.FB_PIXEL_ID, token: process.env.FB_CAPI_TOKEN });
    }
    if (process.env.FB_PIXEL_ID_2 && process.env.FB_CAPI_TOKEN_2) {
        out.push({ pixel: process.env.FB_PIXEL_ID_2, token: process.env.FB_CAPI_TOKEN_2 });
    }
    // Dedupe por pixel: entrada repetida (domínio igual à env) manda uma vez só.
    return out.filter((p, i) => out.findIndex((q) => q.pixel === p.pixel) === i);
}

async function sendCapi(event, pixelsIn) {
    const pixels = pixelsIn || metaPixels();
    if (!pixels.length) return { ok: false, sent: 0, total: 0 };
    const payload = { data: [event] };
    if (process.env.FB_TEST_EVENT_CODE) payload.test_event_code = process.env.FB_TEST_EVENT_CODE;
    const body = JSON.stringify(payload);
    const version = process.env.FB_API_VERSION || "v21.0";
    const results = await Promise.all(
        pixels.map(({ pixel, token }) =>
            fetch(`https://graph.facebook.com/${version}/${pixel}/events?access_token=${encodeURIComponent(token)}`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body,
            }).then((r) => r.ok).catch(() => false),
        ),
    );
    const sent = results.filter(Boolean).length;
    return { ok: sent > 0, sent, total: pixels.length };
}

/* ── Email de acesso (Resend) ──────────────────────────────────────────── */

function accessEmailHtml(firstName) {
    const hi = firstName ? `Hi ${firstName},` : "Hi,";
    const login = `${publicBase()}/csc/app/login/`;
    return `<!doctype html><html><body style="margin:0;background:#090909;font-family:Arial,Helvetica,sans-serif;color:#eaeaea">
  <div style="max-width:520px;margin:0 auto;padding:32px 22px">
    <div style="text-align:center;margin-bottom:22px">
      <span style="display:inline-block;background:#a8ff16;color:#090909;font-weight:900;font-size:18px;padding:10px 16px;border-radius:12px">Cash Club</span>
    </div>
    <div style="background:#111;border:1px solid #262626;border-radius:18px;padding:26px 22px">
      <h1 style="color:#fff;font-size:21px;margin:0 0 10px">&#9989; Your access is ready</h1>
      <p style="color:#b8b8b8;font-size:14px;line-height:1.6;margin:0 0 18px">${hi}<br>Your purchase is confirmed and your Cash Club account is active. Tap below to open your app and start using the AI.</p>
      <a href="${login}" style="display:block;text-align:center;background:#a8ff16;color:#090909;font-weight:800;font-size:16px;text-decoration:none;padding:15px;border-radius:14px;margin:0 0 16px">Access my account &rarr;</a>
      <p style="color:#888;font-size:13px;line-height:1.6;margin:0">Sign in with <b style="color:#eaeaea">the same e-mail you used at checkout</b>. No password needed.</p>
    </div>
  </div></body></html>`;
}

async function sendAccessEmail(to, firstName) {
    const key = process.env.RESEND_API_KEY;
    const from = process.env.RESEND_FROM || "Cash Club <onboarding@resend.dev>";
    if (!key) return { sent: false, reason: "resend_not_configured" };
    if (!/^[^\s@]+@[^\s@]+\.[a-z]{2,24}$/i.test(to)) return { sent: false, reason: "invalid_email" };
    try {
        const r = await fetch("https://api.resend.com/emails", {
            method: "POST",
            headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
            body: JSON.stringify({ from, to: [to], subject: "\u2705 Your Cash Club access is ready", html: accessEmailHtml(firstName) }),
        });
        if (r.ok) return { sent: true };
        const err = await r.text().catch(() => "");
        return { sent: false, reason: `resend_${r.status}: ${err.slice(0, 120)}` };
    } catch (e) {
        return { sent: false, reason: e.message };
    }
}

/* ── Stats do cloaker ─────────────────────────────────────────────────── */

async function recordCloak({ outcome, reason, country, device, lost }) {
    if (!process.env.DATABASE_URL) return;
    try {
        await ensureSchema();
        const r = (reason || "-").slice(0, 30);
        const cc = (country || "?").slice(0, 4).toUpperCase();
        const dv = (device || "?").slice(0, 10);
        await pool.query(
            `INSERT INTO mymoney_cloak_daily (date, outcome, reason, country, device, n)
             VALUES (CURRENT_DATE, $1, $2, $3, $4, 1)
             ON CONFLICT (date, outcome, reason, country, device)
             DO UPDATE SET n = mymoney_cloak_daily.n + 1`,
            [outcome, r, cc, dv],
        );
        if (lost) {
            await pool.query(
                `INSERT INTO mymoney_cloak_lost (reason, country, ip, ua, path, fbclid) VALUES ($1,$2,$3,$4,$5,$6)`,
                [r, cc, (lost.ip || "").slice(0, 64), (lost.ua || "").slice(0, 400), (lost.path || "").slice(0, 200), !!lost.fbclid],
            );
        }
    } catch (_) { /* stats nunca derrubam o request */ }
}

/* ── Handlers ─────────────────────────────────────────────────────────── */

const FUNNEL_VISIT_RE = /^\/pv1[1-4](\/|$)/;

function queryOf(originalUrl) {
    const i = String(originalUrl || "").indexOf("?");
    return new URLSearchParams(i >= 0 ? String(originalUrl).slice(i + 1) : "");
}

/** UTM do corpo do lead; se vier vazio, lê da URL salva. */
function utmDoLead(b) {
    let q = new URLSearchParams();
    try { q = new URL(String(b.page_url || ""), "https://local.invalid").searchParams; } catch (_) { /* URL ausente */ }
    const pega = (chave, max) => {
        const v = String(b[chave] || q.get(chave) || "").trim();
        return v ? v.slice(0, max) : null;
    };
    return {
        utm_source: pega("utm_source", 255),
        utm_medium: pega("utm_medium", 255),
        utm_campaign: pega("utm_campaign", 500),
        utm_content: pega("utm_content", 500),
        utm_term: pega("utm_term", 255),
    };
}

/** Grava a URL com que a pessoa entrou no funil. Sem e-mail, sem IP. */
exports.recordVisit = function recordVisit(req) {
    if (!req || req.method !== "GET") return;
    const p = req.path || "";
    if (!(p === "/" || p === "" || FUNNEL_VISIT_RE.test(p))) return;
    if (/\.[a-z0-9]+$/i.test(p)) return;
    const original = String(req.originalUrl || "");
    if (!original.startsWith("/csc")) return;
    const host = String(req.headers["x-forwarded-host"] || req.headers.host || "")
        .split(",")[0].trim().slice(0, 180);
    const proto = String(req.headers["x-forwarded-proto"] || "https").split(",")[0].trim() || "https";
    const pageUrl = `${proto}://${host}${original}`.slice(0, 2000);
    const q = queryOf(original);
    const clip = (v, n) => {
        const s = String(v || "").trim();
        return s ? s.slice(0, n) : null;
    };
    const ref = clip(q.get("ref") || q.get("src") || q.get("aff"), 80);
    setImmediate(() => {
        ensureSchema().then((ok) => {
            if (!ok) return;
            return pool.query(
                `INSERT INTO mymoney_visits
                    (page_url, host, ref, utm_source, utm_medium, utm_campaign, utm_content, utm_term, atk, fbclid)
                 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
                [pageUrl, host || null, ref,
                 clip(q.get("utm_source"), 120), clip(q.get("utm_medium"), 120),
                 clip(q.get("utm_campaign"), 160), clip(q.get("utm_content"), 160),
                 clip(q.get("utm_term"), 160), clip(q.get("atk"), 180), clip(q.get("fbclid"), 255)],
            );
        }).catch((e) => console.error("[csc/visit]", e.message));
    });
};

exports.lead = async (req, res) => {
    const b = req.body || {};
    const email = String(b.email || "").trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[a-z]{2,24}$/i.test(email)) {
        return res.status(400).json({ ok: false, error: "invalid_email" });
    }
    const firstName = (b.firstName || "").trim().slice(0, 120) || null;
    const ua = req.headers["user-agent"] || null;
    const ip = clientIp(req) || null;

    const visitorId = (b.sck || b.visitor_id || "").toString().trim().slice(0, 120) || null;
    const utm = utmDoLead(b);

    try {
        if (await ensureSchema()) {
            await pool.query(
                `INSERT INTO mymoney_leads (email, first_name, funnel, event, utm_source, utm_medium, utm_campaign,
                    utm_content, utm_term, fbc, fbp, fbclid, visitor_id, ip, user_agent, page_url)
                 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
                [email, firstName, b.funnel || null, b.event || null, utm.utm_source, utm.utm_medium,
                 utm.utm_campaign, utm.utm_content, utm.utm_term, b.fbc || null, b.fbp || null,
                 b.fbclid || null, visitorId, ip, ua, b.page_url || null],
            );
        }
    } catch (e) {
        console.error("[csc/lead] db error (non-blocking):", e.message);
    }

    // Espelha na tabela principal `leads` — o postback da PerfectPay procura
    // fbc/fbp/IP/UA aqui para enriquecer o Purchase CAPI.
    // Atualiza se já existe (nunca sobrescreve com vazio).
    try {
        const existingLead = await pool.query(
            `SELECT id FROM leads WHERE LOWER(email) = LOWER($1) LIMIT 1`, [email]);
        if (existingLead.rows.length > 0) {
            await pool.query(`
                UPDATE leads SET
                    fbc = COALESCE(fbc, $2),
                    fbp = COALESCE(fbp, $3),
                    utm_source = COALESCE(utm_source, $4),
                    utm_medium = COALESCE(utm_medium, $5),
                    utm_campaign = COALESCE(utm_campaign, $6),
                    utm_content = COALESCE(utm_content, $7),
                    utm_term = COALESCE(utm_term, $8),
                    visitor_id = COALESCE(visitor_id, $9),
                    ip_address = COALESCE(ip_address, $10),
                    user_agent = COALESCE(user_agent, $11),
                    landing_url = COALESCE(landing_url, $12),
                    updated_at = NOW()
                WHERE id = $1
            `, [existingLead.rows[0].id, b.fbc || null, b.fbp || null,
                utm.utm_source, utm.utm_medium, utm.utm_campaign, utm.utm_content, utm.utm_term,
                visitorId, ip, ua, b.page_url || null]);
        } else {
            await pool.query(`
                INSERT INTO leads (email, name, whatsapp, status, funnel_source, funnel_language,
                    fbc, fbp, utm_source, utm_medium, utm_campaign, utm_content, utm_term, visitor_id,
                    ip_address, user_agent, landing_url, created_at, updated_at)
                VALUES (LOWER($1), $2, '', 'lead', 'cashclub', 'en',
                    $3, $4, $5, $6, $7, $8, $9, $10,
                    $11, $12, $13, NOW(), NOW())
            `, [email, firstName, b.fbc || null, b.fbp || null,
                utm.utm_source, utm.utm_medium, utm.utm_campaign, utm.utm_content, utm.utm_term, visitorId,
                ip, ua, b.page_url || null]);
        }
    } catch (e) {
        console.error("[csc/lead] mirror to leads (non-blocking):", e.message);
    }

    const pixelsLead = metaPixels(req);
    if (pixelsLead.length) {
        try {
            const user_data = { client_ip_address: ip || undefined, client_user_agent: ua || undefined };
            const em = sha256(email);
            if (em) { user_data.em = [em]; user_data.external_id = [em]; }
            const fn = sha256(firstName);
            if (fn) user_data.fn = [fn];
            if (b.fbc) user_data.fbc = b.fbc;
            if (b.fbp) user_data.fbp = b.fbp;
            await sendCapi({
                event_name: "Lead",
                event_time: Math.floor(Date.now() / 1000),
                action_source: "website",
                event_id: b.event_id || `lead_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
                event_source_url: b.page_url || req.headers["referer"] || undefined,
                user_data,
            }, pixelsLead).catch(() => {});
        } catch (_) { /* não bloqueia */ }
    }
    res.json({ ok: true });
};

exports.leadStats = async (_req, res) => {
    try {
        if (!(await ensureSchema())) return res.json({ ok: false, db: "no_database_url" });
        const r = await pool.query("SELECT COUNT(*)::int AS n, MAX(created_at) AS last FROM mymoney_leads");
        res.json({ ok: true, leads: r.rows[0].n, last: r.rows[0].last });
    } catch (e) {
        res.json({ ok: false, error: e.message });
    }
};

exports.leadList = async (req, res) => {
    const key = req.query.key || req.headers["x-admin-key"] || "";
    const expected = adminKey();
    if (!key || key !== expected) return res.status(401).json({ ok: false, error: "unauthorized" });
    try {
        if (!(await ensureSchema())) return res.json({ ok: false, error: "no_database_url" });
        const limit = Math.min(5000, Math.max(1, Number(req.query.limit) || 1000));
        const r = await pool.query(
            `SELECT id, email, first_name, funnel, event, utm_source, utm_campaign, ip, created_at
             FROM mymoney_leads ORDER BY id DESC LIMIT $1`, [limit],
        );
        const total = await pool.query("SELECT COUNT(*)::int AS n FROM mymoney_leads");
        if (req.query.format === "csv") {
            const head = "id,email,first_name,funnel,event,utm_source,utm_campaign,ip,created_at";
            const rows = r.rows.map((x) =>
                [x.id, x.email, x.first_name, x.funnel, x.event, x.utm_source, x.utm_campaign, x.ip, x.created_at]
                    .map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`).join(","),
            );
            res.set("Content-Type", "text/csv; charset=utf-8");
            res.set("Content-Disposition", 'attachment; filename="leads.csv"');
            return res.send([head, ...rows].join("\n"));
        }
        res.json({ ok: true, total: total.rows[0].n, count: r.rows.length, leads: r.rows });
    } catch (e) {
        res.status(500).json({ ok: false, error: e.message });
    }
};

exports.capi = async (req, res) => {
    const pixels = metaPixels(req);
    if (!pixels.length) return res.json({ ok: false, error: "capi_not_configured" });
    const b = req.body || {};
    const user_data = {
        client_ip_address: clientIp(req),
        client_user_agent: req.headers["user-agent"] || undefined,
    };
    const em = sha256(b.email);
    if (em) user_data.em = [em];
    const ph = hashPhone(b.phone);
    if (ph) user_data.ph = [ph];
    const fn = sha256(b.firstName);
    if (fn) user_data.fn = [fn];
    const ln = sha256(b.lastName);
    if (ln) user_data.ln = [ln];
    const co = sha256(b.country);
    if (co) user_data.country = [co];
    const ex = sha256(b.external_id != null ? String(b.external_id) : undefined);
    if (ex) user_data.external_id = [ex];
    if (b.fbc) user_data.fbc = b.fbc;
    if (b.fbp) user_data.fbp = b.fbp;

    const custom_data = {};
    if (b.value != null && !Number.isNaN(Number(b.value))) custom_data.value = Number(b.value);
    if (b.currency) custom_data.currency = b.currency;
    if (b.content_name) custom_data.content_name = b.content_name;
    if (b.content_ids) custom_data.content_ids = b.content_ids;

    const event = {
        event_name: b.event_name || "PageView",
        event_time: Math.floor(Date.now() / 1000),
        action_source: "website",
        user_data,
    };
    if (b.event_id) event.event_id = b.event_id;
    const esu = b.event_source_url || req.headers["referer"];
    if (esu) event.event_source_url = esu;
    if (Object.keys(custom_data).length) event.custom_data = custom_data;

    try {
        const r = await sendCapi(event, pixels);
        res.json({ ok: r.ok, sent: r.sent, total: r.total });
    } catch (e) {
        res.json({ ok: false, error: e.message });
    }
};

exports.cloakLog = async (req, res) => {
    const b = req.body || {};
    await recordCloak({
        outcome: b.outcome === "allowed" ? "allowed" : "blocked",
        reason: b.reason,
        country: b.country,
        device: b.device,
        lost: b.lost || undefined,
    });
    res.json({ ok: true });
};

exports.cloakFp = async (req, res) => {
    const b = req.body || {};
    if (b && b.flagged) await recordCloak({ outcome: "blocked", reason: "fp_headless", device: "js" });
    res.json({ ok: true });
};

exports.cloakStats = async (req, res) => {
    const key = req.query.key || "";
    if (key !== adminKey()) return res.status(401).json({ error: "unauthorized" });
    if (!process.env.DATABASE_URL) return res.status(500).json({ error: "no_db" });
    await ensureSchema();
    const days = Math.min(30, Math.max(1, parseInt(req.query.days || "7", 10)));
    const win = `CURRENT_DATE - ($1::int - 1)`;
    const [byDay, byReason, byCountry, byDevice, lost, lostCount] = await Promise.all([
        pool.query(`SELECT date, SUM(n) FILTER (WHERE outcome='allowed') AS allowed,
                           SUM(n) FILTER (WHERE outcome='blocked') AS blocked
                    FROM mymoney_cloak_daily WHERE date >= ${win} GROUP BY date ORDER BY date DESC`, [days]),
        pool.query(`SELECT reason, SUM(n) AS n FROM mymoney_cloak_daily
                    WHERE outcome='blocked' AND date >= ${win} GROUP BY reason ORDER BY n DESC`, [days]),
        pool.query(`SELECT country, SUM(n) FILTER (WHERE outcome='allowed') AS allowed,
                           SUM(n) FILTER (WHERE outcome='blocked') AS blocked
                    FROM mymoney_cloak_daily WHERE date >= ${win} AND country <> '?'
                    GROUP BY country ORDER BY allowed DESC NULLS LAST LIMIT 20`, [days]),
        pool.query(`SELECT device, SUM(n) FILTER (WHERE outcome='allowed') AS allowed,
                           SUM(n) FILTER (WHERE outcome='blocked') AS blocked
                    FROM mymoney_cloak_daily WHERE date >= ${win}
                    GROUP BY device ORDER BY allowed DESC NULLS LAST`, [days]),
        pool.query(`SELECT reason, country, ip, ua, path, fbclid, created_at
                    FROM mymoney_cloak_lost ORDER BY created_at DESC LIMIT 30`),
        pool.query(`SELECT COUNT(*)::int AS n FROM mymoney_cloak_lost
                    WHERE created_at >= NOW() - ($1 || ' days')::interval`, [days]),
    ]);
    res.json({
        days,
        byDay: byDay.rows,
        byReason: byReason.rows,
        byCountry: byCountry.rows,
        byDevice: byDevice.rows,
        lost: lost.rows,
        lostCount: lostCount.rows[0]?.n || 0,
    });
};

exports.cloakReset = async (req, res) => {
    const key = req.query.key || "";
    if (key !== adminKey()) return res.status(401).json({ error: "unauthorized" });
    if (!process.env.DATABASE_URL) return res.status(500).json({ error: "no_db" });
    try {
        await ensureSchema();
        await pool.query("TRUNCATE mymoney_cloak_daily");
        await pool.query("TRUNCATE mymoney_cloak_lost");
        res.json({ ok: true, reset: ["mymoney_cloak_daily", "mymoney_cloak_lost"] });
    } catch (e) {
        res.json({ ok: false, error: e.message });
    }
};

/* ── Webhook Paggins ──────────────────────────────────────────────────── */

function verifySignature(raw, header, secret) {
    if (!secret) return "no_secret";
    if (!header) return "no_header";
    try {
        const parts = {};
        header.split(",").forEach((kv) => {
            const i = kv.indexOf("=");
            if (i > 0) parts[kv.slice(0, i).trim()] = kv.slice(i + 1).trim();
        });
        const { t, v1 } = parts;
        if (!t || !v1) return "malformed";
        const expected = createHmac("sha256", secret).update(`${t}.${raw}`).digest("hex");
        const a = Buffer.from(expected);
        const b = Buffer.from(v1);
        return a.length === b.length && timingSafeEqual(a, b) ? "valid" : "invalid";
    } catch {
        return "malformed";
    }
}

function deepFind(obj, rx, depth = 0) {
    if (!obj || typeof obj !== "object" || depth > 6) return undefined;
    for (const [k, v] of Object.entries(obj)) {
        if (rx.test(k) && (typeof v === "string" || typeof v === "number")) return v;
        if (v && typeof v === "object") {
            const r = deepFind(v, rx, depth + 1);
            if (r !== undefined) return r;
        }
    }
    return undefined;
}

exports.pagginsWebhook = async (req, res) => {
    const raw = Buffer.isBuffer(req.body) ? req.body.toString("utf8") : "";
    if (!raw) return res.json({ ok: true, skipped: "no_body" });

    const secret = process.env.PAGGINS_WEBHOOK_SECRET;
    const sig = verifySignature(raw, req.headers["x-paggins-signature"] || req.headers["paggins-signature"], secret);
    if (secret && sig !== "valid") {
        console.warn(`[csc/paggins] assinatura ${sig}`);
        return res.status(401).json({ ok: false, error: "bad_signature", sig });
    }

    let payload = {};
    try { payload = JSON.parse(raw); } catch { return res.json({ ok: true, skipped: "bad_json" }); }

    const status = String(deepFind(payload, /^(status|payment_?status|order_?status|situacao)$/i) ?? "").toLowerCase();
    if (!/approv|paid|pago|completed|complete|confirmed|succeeded|success|aprovad/.test(status)) {
        return res.json({ ok: true, skipped: "not_approved" });
    }
    // Webhook é server-to-server: o host do funil vem no payload/referer.
    const hostCompra = (() => {
        const bruto = deepFind(payload, /^(page_?url|event_?source_?url|url|checkout_?url)$/i) || req.headers["referer"] || "";
        try { return new URL(String(bruto)).hostname; } catch (_e) { return ""; }
    })();
    const pixelsCompra = metaPixels({ hostname: hostCompra || undefined, headers: {} });
    if (!pixelsCompra.length) return res.json({ ok: false, error: "capi_not_configured" });

    const data = payload.data || payload;
    const email = String(deepFind(data, /^(email|e_?mail|customer_?email|buyer_?email)$/i) ?? "");
    const phone = String(deepFind(data, /^(phone|telefone|celular|whatsapp|customer_?phone)$/i) ?? "");
    const name = String(deepFind(data, /^(name|full_?name|customer_?name|nome)$/i) ?? "");
    const rawVal = deepFind(data, /^(amount|value|total|price|valor|order_?value|net_?amount|charged_?amount)$/i);
    const value = rawVal != null ? Number(String(rawVal).replace(/[^\d.,-]/g, "").replace(",", ".")) : undefined;
    const currency = (String(deepFind(data, /^(currency|moeda)$/i) ?? "USD").toUpperCase().slice(0, 3)) || "USD";
    const txId = String(deepFind(data, /^(transaction_?id|order_?id|sale_?code|id|code|reference)$/i) ?? "");
    const product = String(deepFind(data, /^(product_?name|product|plan_?name|item_?name)$/i) ?? "CashClub");
    const first = name.split(/\s+/)[0] || undefined;
    const last = name.split(/\s+/).slice(1).join(" ") || undefined;

    if (email) {
        try {
            let send = true;
            if (await ensureSchema()) {
                const dup = await pool.query("SELECT 1 FROM mymoney_access_sent WHERE LOWER(email)=LOWER($1)", [email]);
                send = dup.rows.length === 0;
                if (send) {
                    const r = await sendAccessEmail(email, first);
                    if (r.sent) {
                        await pool.query(
                            `INSERT INTO mymoney_access_sent (email, tx_id, value) VALUES ($1,$2,$3) ON CONFLICT (email) DO NOTHING`,
                            [email, txId || null, value ?? null],
                        );
                    }
                    console.log(`[csc/paggins] access email ${email} sent=${r.sent} ${r.reason || ""}`);
                }
            } else {
                await sendAccessEmail(email, first);
            }
        } catch (e) {
            console.error("[csc/paggins] access email error (non-blocking):", e.message);
        }
    }

    try {
        const cd = payload.conversionData || {};
        const buyerCountry = typeof cd.country === "string" ? cd.country : "?";
        const buyerUtm = typeof cd.utm_source === "string" ? cd.utm_source : "";
        if (await ensureSchema()) {
            await pool.query(
                `INSERT INTO mymoney_buyer_fp (country, device, hour_utc, utm_source) VALUES ($1,$2,$3,$4)`,
                [buyerCountry.slice(0, 4), "?", new Date().getUTCHours(), buyerUtm.slice(0, 120)],
            );
        }
    } catch (_) { /* non-blocking */ }

    const user_data = {};
    const em = sha256(email);
    if (em) user_data.em = [em];
    const ph = hashPhone(phone);
    if (ph) user_data.ph = [ph];
    const fn = sha256(first);
    if (fn) user_data.fn = [fn];
    const ln = sha256(last);
    if (ln) user_data.ln = [ln];
    const ex = sha256(email || txId);
    if (ex) user_data.external_id = [ex];

    const custom_data = { currency };
    if (value != null && !Number.isNaN(value)) custom_data.value = value;
    if (product) custom_data.content_name = product;

    try {
        const r = await sendCapi({
            event_name: "Purchase",
            event_time: Math.floor(Date.now() / 1000),
            action_source: "website",
            event_id: txId ? `pg_${txId}` : undefined,
            user_data,
            custom_data,
        }, pixelsCompra);
        console.log(`[csc/paggins] Purchase ${email || txId} ${currency} ${value ?? "?"} sig=${sig} -> pixels ${r.sent}/${r.total}`);
        res.json({ ok: r.ok, sent: { email: !!email, value, currency, pixels: `${r.sent}/${r.total}` } });
    } catch (e) {
        res.json({ ok: false, error: e.message });
    }
};

exports.pagginsInfo = (_req, res) => {
    res.json({ ok: true, hint: "Configure esta URL no webhook do Paggins." });
};

/* ── TTS do nome (Inworld) ────────────────────────────────────────────── */

function sendAudio(res, bytes) {
    res.set("Content-Type", "audio/mpeg");
    res.set("Cache-Control", "public, max-age=31536000, immutable");
    res.send(Buffer.from(bytes));
}

exports.tts = async (req, res) => {
    const key = process.env.INWORLD_API_KEY;
    if (!key) return res.status(503).json({ error: "INWORLD_API_KEY ausente" });

    const text = String((req.body && req.body.text) || "").replace(/\s+/g, " ").trim();
    if (!text) return res.status(400).json({ error: "text obrigatorio" });
    if (text.length > TTS_MAX_CHARS) return res.status(413).json({ error: `maximo ${TTS_MAX_CHARS}` });

    const hit = TTS_CACHE.get(text);
    if (hit) return sendAudio(res, hit);

    let upstream;
    try {
        upstream = await fetch(TTS_ENDPOINT, {
            method: "POST",
            headers: { Authorization: `Basic ${key}`, "Content-Type": "application/json" },
            body: JSON.stringify({
                text,
                voiceId: TTS_VOICE,
                modelId: TTS_MODEL,
                audioConfig: { audioEncoding: "MP3", sampleRateHertz: TTS_SAMPLE_RATE, bitRate: TTS_BIT_RATE },
            }),
            signal: AbortSignal.timeout(TTS_TIMEOUT),
        });
    } catch {
        return res.status(502).json({ error: "falha ao contatar o TTS" });
    }

    if (!upstream.ok) {
        const detail = await upstream.text().catch(() => "");
        return res.status(502).json({ error: `tts ${upstream.status}`, detail: detail.slice(0, 300) });
    }

    const json = await upstream.json().catch(() => null);
    if (!json || !json.audioContent) return res.status(502).json({ error: "resposta sem audioContent" });

    const buf = Buffer.from(json.audioContent, "base64");
    if (buf.byteLength < 1200) return res.status(502).json({ error: "audio vazio" });

    TTS_CACHE.set(text, buf);
    if (TTS_CACHE.size > TTS_CACHE_MAX) {
        const oldest = TTS_CACHE.keys().next().value;
        if (oldest !== undefined) TTS_CACHE.delete(oldest);
    }
    sendAudio(res, buf);
};
