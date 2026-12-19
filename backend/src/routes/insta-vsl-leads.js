/**
 * Leads do funil VSL (vsl.lovetrackinsta.com) — tudo o que a página coleta, por visitante.
 *
 * POST /api/insta-vsl/lead   (público)  upsert por visitor_id; a página chama a cada etapa
 * GET  /api/insta-vsl/leads  (admin)    lista com busca por e-mail, @, telefone ou visitor_id
 *
 * Tabela própria (insta_vsl_leads) para não misturar com insta_stalker_leads do lovetrackinsta.
 * O /api/insta/lead continua sendo chamado pela página: é dele que o postback lê
 * email_checkout/ad_pixel para casar o Purchase.
 */

const express = require('express');
const router = express.Router();
const pool = require('../database');
const { authenticateToken, requireAdmin } = require('../middleware');

const TABLE_SQL = `
CREATE TABLE IF NOT EXISTS insta_vsl_leads (
    id               SERIAL PRIMARY KEY,
    visitor_id       TEXT UNIQUE NOT NULL,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    name             TEXT,
    email            TEXT,
    email_checkout   TEXT,
    email_trigger    TEXT,
    email_captured_at TIMESTAMPTZ,
    target_gender    TEXT,
    ig_username      TEXT,
    ig_pk            TEXT,
    ig_full_name     TEXT,
    ig_is_private    BOOLEAN,
    ig_is_verified   BOOLEAN,
    ig_followers     INTEGER,
    ig_following     INTEGER,
    ig_media_count   INTEGER,
    ig_pic_url       TEXT,
    ig_pasted_link   BOOLEAN,
    wa_phone         TEXT,
    wa_ddi           TEXT,
    wa_registered    BOOLEAN,
    wa_name          TEXT,
    wa_about         TEXT,
    wa_has_photo     BOOLEAN,
    wa_photo_url     TEXT,
    wa_mode          TEXT,
    fbclid           TEXT,
    fbc              TEXT,
    fbp              TEXT,
    utm_source       TEXT,
    utm_medium       TEXT,
    utm_campaign     TEXT,
    utm_content      TEXT,
    utm_term         TEXT,
    atk              TEXT,
    affiliate_ref    TEXT,
    ad_pixel         TEXT,
    landing_url      TEXT,
    referrer         TEXT,
    ip_address       TEXT,
    user_agent       TEXT,
    browser_lang     TEXT,
    timezone         TEXT,
    screen           TEXT,
    country_code     TEXT,
    region           TEXT,
    city             TEXT,
    ip_country       TEXT,
    video_max_pct    INTEGER,
    last_step        TEXT,
    steps            JSONB NOT NULL DEFAULT '{}'::jsonb,
    report           JSONB,
    plan_clicked     TEXT,
    checkout_at      TIMESTAMPTZ,
    data             JSONB NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS insta_vsl_leads_email_idx ON insta_vsl_leads (LOWER(email));
CREATE INDEX IF NOT EXISTS insta_vsl_leads_created_idx ON insta_vsl_leads (created_at DESC);
CREATE INDEX IF NOT EXISTS insta_vsl_leads_ig_idx ON insta_vsl_leads (LOWER(ig_username));
CREATE INDEX IF NOT EXISTS insta_vsl_leads_wa_idx ON insta_vsl_leads (wa_phone);
`;

let ready = null;
function ensureTable() {
    if (!ready) {
        ready = pool.query(TABLE_SQL).catch((e) => {
            ready = null;
            console.error('insta_vsl_leads: create table failed:', e.message);
            throw e;
        });
    }
    return ready;
}
ensureTable().catch(() => {});

// Campo -> tipo aceito. Só estes viram coluna; o resto do payload vai para `data`.
const FIELDS = {
    name: 's', email: 's', email_checkout: 's', email_trigger: 's',
    target_gender: 's',
    ig_username: 's', ig_pk: 's', ig_full_name: 's', ig_is_private: 'b', ig_is_verified: 'b',
    ig_followers: 'i', ig_following: 'i', ig_media_count: 'i', ig_pic_url: 's', ig_pasted_link: 'b',
    wa_phone: 's', wa_ddi: 's', wa_registered: 'b', wa_name: 's', wa_about: 's',
    wa_has_photo: 'b', wa_photo_url: 's', wa_mode: 's',
    fbclid: 's', fbc: 's', fbp: 's',
    utm_source: 's', utm_medium: 's', utm_campaign: 's', utm_content: 's', utm_term: 's',
    atk: 's', affiliate_ref: 's',
    landing_url: 's', referrer: 's',
    browser_lang: 's', timezone: 's', screen: 's',
    country_code: 's', region: 's', city: 's',
    plan_clicked: 's',
};
const COLS = Object.keys(FIELDS);

function clean(v, t) {
    if (v === undefined || v === null || v === '') return null;
    if (t === 'b') return v === true || v === 'true' || v === 1 ? true : v === false || v === 'false' || v === 0 ? false : null;
    if (t === 'i') { const n = parseInt(v, 10); return Number.isFinite(n) && n >= 0 && n < 2e9 ? n : null; }
    const s = String(v).trim();
    return s ? s.slice(0, 1000) : null;
}

function clientIP(req) {
    const f = req.headers['x-forwarded-for'];
    if (f) return String(f).split(',')[0].trim();
    return req.headers['x-real-ip'] || req.ip || null;
}

// Teto simples por IP: a página faz ~15 chamadas por sessão
const hits = new Map();
setInterval(() => hits.clear(), 60 * 1000).unref();
function tooMany(ip) {
    const n = (hits.get(ip) || 0) + 1;
    hits.set(ip, n);
    if (hits.size > 50000) hits.clear();
    return n > 90;
}

router.post('/api/insta-vsl/lead', async (req, res) => {
    try {
        const b = req.body || {};
        const vid = String(b.visitor_id || '').trim();
        if (!/^[\w.:-]{6,100}$/.test(vid)) return res.status(400).json({ success: false, error: 'visitor_id required' });
        const ip = clientIP(req);
        if (tooMany(ip || vid)) return res.status(429).json({ success: false });

        const vals = COLS.map((c) => clean(b[c], FIELDS[c]));
        if (vals[COLS.indexOf('email')]) vals[COLS.indexOf('email')] = vals[COLS.indexOf('email')].toLowerCase();

        const step = clean(b.step, 's');
        const steps = step ? { [step.slice(0, 60)]: new Date().toISOString() } : {};
        const videoPct = clean(b.video_max_pct, 'i');
        const report = b.report && typeof b.report === 'object' ? JSON.stringify(b.report).slice(0, 20000) : null;
        let extra = {};
        if (b.data && typeof b.data === 'object') {
            const s = JSON.stringify(b.data);
            if (s.length <= 20000) extra = b.data;
        }
        const emailAt = vals[COLS.indexOf('email')] ? new Date() : null;
        const checkoutAt = step === 'checkout' ? new Date() : null;

        let adPixel = null;
        try {
            const pxp = require('../services/cloak-pixel-pool').resolve((req.cookies || {}).cloak_px, 'instagram');
            if (pxp && pxp.id) adPixel = String(pxp.id);
        } catch (_) {}
        const ipCountry = req.headers['cf-ipcountry'] || req.headers['x-vercel-ip-country'] || req.headers['x-country-code'] || null;

        await ensureTable();
        const fixed = ['ip_address', 'user_agent', 'ad_pixel', 'ip_country', 'video_max_pct', 'last_step', 'steps', 'report', 'email_captured_at', 'checkout_at', 'data'];
        const all = COLS.concat(fixed);
        const params = [vid].concat(vals, [
            ip, String(req.headers['user-agent'] || '').slice(0, 500) || null, adPixel, ipCountry ? String(ipCountry).slice(0, 8) : null,
            videoPct, step, JSON.stringify(steps), report, emailAt, checkoutAt, JSON.stringify(extra),
        ]);
        const ph = all.map((c, i) => {
            const p = '$' + (i + 2);
            return c === 'steps' || c === 'report' || c === 'data' ? p + '::jsonb' : p;
        });
        const upd = all.map((c) => {
            if (c === 'steps' || c === 'data') return `${c} = insta_vsl_leads.${c} || EXCLUDED.${c}`;
            if (c === 'video_max_pct') return `${c} = GREATEST(COALESCE(insta_vsl_leads.${c}, 0), COALESCE(EXCLUDED.${c}, 0))`;
            if (c === 'email_captured_at') return `${c} = COALESCE(insta_vsl_leads.${c}, EXCLUDED.${c})`;
            return `${c} = COALESCE(EXCLUDED.${c}, insta_vsl_leads.${c})`;
        });
        const r = await pool.query(
            `INSERT INTO insta_vsl_leads (visitor_id, ${all.join(', ')}) VALUES ($1, ${ph.join(', ')})
             ON CONFLICT (visitor_id) DO UPDATE SET ${upd.join(', ')}, updated_at = NOW()
             RETURNING id`,
            params
        );
        res.json({ success: true, id: r.rows[0].id });
    } catch (e) {
        console.error('insta-vsl lead error:', e.message);
        res.status(500).json({ success: false });
    }
});

router.get('/api/insta-vsl/leads', authenticateToken, requireAdmin, async (req, res) => {
    try {
        await ensureTable();
        const limit = Math.min(500, Math.max(1, parseInt(req.query.limit, 10) || 100));
        const offset = Math.max(0, parseInt(req.query.offset, 10) || 0);
        const q = String(req.query.q || '').trim().toLowerCase();
        const onlyEmail = req.query.with_email === '1';
        const where = [];
        const params = [];
        if (q) {
            params.push('%' + q + '%');
            where.push(`(LOWER(email) LIKE $1 OR LOWER(ig_username) LIKE $1 OR wa_phone LIKE $1 OR visitor_id LIKE $1 OR LOWER(name) LIKE $1)`);
        }
        if (onlyEmail) where.push('email IS NOT NULL');
        const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
        const total = await pool.query(`SELECT COUNT(*)::int AS n FROM insta_vsl_leads ${w}`, params);
        params.push(limit, offset);
        const rows = await pool.query(
            `SELECT * FROM insta_vsl_leads ${w} ORDER BY created_at DESC LIMIT $${params.length - 1} OFFSET $${params.length}`,
            params
        );
        res.json({ success: true, total: total.rows[0].n, leads: rows.rows });
    } catch (e) {
        console.error('insta-vsl leads list error:', e.message);
        res.status(500).json({ success: false });
    }
});


// ═══ UPSELL STATS (painel NoVSL) ═══
router.get('/api/insta-vsl/upsell-stats', async (req, res) => {
    const key = req.headers['x-stats-key'] || '';
    if (!key || key !== (process.env.NOVSL_KEY || 'nv$2026live')) return res.status(403).json({ error: 'forbidden' });
    try {
        const dateFilter = req.query.date || '';
        const isToday = !dateFilter || dateFilter === new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
        const dayStart = dateFilter ? dateFilter + ' 00:00:00-03' : "date_trunc('day', now() AT TIME ZONE 'America/Sao_Paulo') AT TIME ZONE 'America/Sao_Paulo'";
        const dayEnd = dateFilter ? dateFilter + ' 23:59:59-03' : 'now()';
        const dayWhere = dateFilter
            ? "created_at >= '"+dayStart+"' AND created_at <= '"+dayEnd+"'"
            : "created_at >= " + dayStart;

        // Eventos de upsell do funnel_events
        const eventsQ = await pool.query(
            `SELECT event,
                    COUNT(*)::int AS n,
                    COUNT(DISTINCT visitor_id)::int AS visitors,
                    jsonb_object_agg(
                        COALESCE(metadata->>'mode', metadata->>'price', 'unknown'),
                        COALESCE((SELECT COUNT(*) FROM funnel_events f2
                            WHERE f2.event = funnel_events.event
                            AND COALESCE(f2.metadata->>'mode', f2.metadata->>'price', 'unknown') = COALESCE(funnel_events.metadata->>'mode', funnel_events.metadata->>'price', 'unknown')
                            AND ${dayWhere.replace(/created_at/g, 'f2.created_at')}), 0)::text
                    ) FILTER (WHERE metadata IS NOT NULL) AS breakdown
             FROM funnel_events
             WHERE event IN ('upsell_revealed', 'upsell_accept_click', 'upsell_decline_click')
             AND ${dayWhere}
             GROUP BY event`
        );

        // Vendas de upsell (transactions com product type upsell)
        const salesQ = await pool.query(
            `SELECT COUNT(*)::int AS n,
                    COALESCE(SUM(CASE WHEN status = 'approved' THEN (raw_data->>'amount')::numeric ELSE 0 END), 0)::float AS revenue,
                    COUNT(*) FILTER (WHERE status = 'approved')::int AS approved,
                    COUNT(*) FILTER (WHERE status IN ('refunded','chargeback'))::int AS refunded
             FROM transactions
             WHERE ${dayWhere}
             AND transaction_id LIKE 'PP_%'
             AND (
                 raw_data->>'productType' IN ('upsell1','upsell2','upsell3','upsell4','upsell5','upsell6','upsell7')
                 OR raw_data->'product'->>'name' ILIKE '%message vault%'
                 OR raw_data->'product'->>'name' ILIKE '%deleted%recovery%'
             )`
        );

        // Cloaking mode decisions (from upsell-stats service if available)
        let cloaking = { customer: 0, review: 0 };
        try {
            const upsellStats = require('../services/upsell-stats');
            const snap = upsellStats.snapshot ? upsellStats.snapshot() : null;
            if (snap) cloaking = { customer: snap.customer || 0, review: snap.review || 0, reasons: snap.reasons || {} };
        } catch (_) {}

        const events = {};
        (eventsQ.rows || []).forEach(r => { events[r.event] = { n: r.n, visitors: r.visitors }; });

        const revealed = events.upsell_revealed || { n: 0, visitors: 0 };
        const accepted = events.upsell_accept_click || { n: 0, visitors: 0 };
        const declined = events.upsell_decline_click || { n: 0, visitors: 0 };
        const abandoned = Math.max(0, revealed.n - accepted.n - declined.n);
        const sales = salesQ.rows[0] || { n: 0, revenue: 0, approved: 0, refunded: 0 };

        res.json({
            ok: true,
            period: isToday ? 'today' : dateFilter,
            revealed: revealed.n,
            accepted: accepted.n,
            declined: declined.n,
            abandoned,
            sales: sales.approved,
            revenue: sales.revenue,
            refunded: sales.refunded,
            acceptRate: revealed.n > 0 ? Math.round(accepted.n / revealed.n * 1000) / 10 : 0,
            conversionRate: revealed.n > 0 ? Math.round(sales.approved / revealed.n * 1000) / 10 : 0,
            cloaking
        });
    } catch (e) {
        console.error('upsell-stats error:', e.message);
        res.status(500).json({ ok: false, error: e.message });
    }
});

module.exports = router;
