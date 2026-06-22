/**
 * Admin routes for the upsell price-cloaking system.
 *   GET  /api/admin/upsell            -> live decision stats + current toggle
 *   POST /api/admin/upsell/toggle     -> set token-only on/off (runtime override)
 *   POST /api/admin/upsell/reset      -> reset in-memory live stats
 *   GET  /api/admin/upsell/coverage   -> on-demand token coverage over real sales
 */
const express = require('express');
const router = express.Router();
const { authenticateToken, requireAdmin } = require('../middleware');
const pool = require('../database');
const upsellStats = require('../services/upsell-stats');

const PAID_UTM_RE = /(fb|face|google|ig|insta|meta|tiktok|kwai|bing|cpc|paid)/i;

router.get('/', authenticateToken, requireAdmin, async (req, res) => {
    res.json(await upsellStats.getStats(req.query.range));
});

router.post('/toggle', authenticateToken, requireAdmin, (req, res) => {
    const { tokenOnly } = req.body || {};
    // Accept true | false | null ("follow env")
    if (tokenOnly !== true && tokenOnly !== false && tokenOnly !== null) {
        return res.status(400).json({ error: 'Body must include { tokenOnly: true | false | null }' });
    }
    const effective = upsellStats.setTokenOnly(tokenOnly);
    console.log(`💰 Upsell token-only set to ${effective} (${tokenOnly === null ? 'env' : 'runtime'}) by admin`);
    res.json({ success: true, tokenOnly: effective, source: tokenOnly === null ? 'env' : 'runtime' });
});

router.post('/reset', authenticateToken, requireAdmin, async (req, res) => {
    await upsellStats.reset();
    res.json({ success: true, message: 'Stats reset (in-memory + durable log)' });
});

// On-demand token coverage over real approved sales (single pass, ~5s).
router.get('/coverage', authenticateToken, requireAdmin, async (req, res) => {
    const days = Math.min(Math.max(parseInt(req.query.days, 10) || 7, 1), 120);
    const TOKEN = (process.env.UPSELL_AD_TOKEN || '').trim().toLowerCase();
    if (!TOKEN) return res.json({ error: 'UPSELL_AD_TOKEN não configurado', days });

    try {
        const txRes = await pool.query(
            `SELECT lower(email) AS email, fbc, gclid, visitor_id, created_at
               FROM transactions
              WHERE status = 'approved' AND created_at >= NOW() - ($1::int || ' days')::interval`,
            [days]
        );
        const txs = txRes.rows;
        if (txs.length === 0) return res.json({ days, total: 0, tokenCustomer: 0, legacyCustomer: 0, wouldSeePrice: 0, perDay: [], topMissing: [] });

        const emails = [...new Set(txs.map(t => t.email).filter(Boolean))];
        const vids = [...new Set(txs.map(t => t.visitor_id).filter(Boolean))];

        const leadsRes = await pool.query(
            `SELECT lower(email) AS email, visitor_id, fbc, gclid, ad_token,
                    utm_source, utm_campaign, utm_medium, utm_content, utm_term
               FROM leads
              WHERE lower(email) = ANY($1::text[]) OR visitor_id = ANY($2::text[])`,
            [emails, vids]
        );

        const blob = (l) => [l.utm_source, l.utm_medium, l.utm_campaign, l.utm_content, l.utm_term]
            .filter(Boolean).join(' ').toLowerCase();
        const byEmail = new Map();
        const byVid = new Map();
        for (const l of leadsRes.rows) {
            const b = blob(l);
            // Token can arrive via the dedicated ad_token column (preferred, set
            // from the `atk` URL param) OR, legacy, embedded in any utm_* field.
            const hasToken = (l.ad_token || '').toLowerCase() === TOKEN || b.indexOf(TOKEN) !== -1;
            const f = {
                token: hasToken,
                legacy: !!(l.fbc || l.gclid) || (l.utm_source && PAID_UTM_RE.test(l.utm_source)) || hasToken,
                camp: l.utm_campaign || '',
            };
            if (l.email) {
                const cur = byEmail.get(l.email) || { token: false, legacy: false, camp: '' };
                cur.token = cur.token || f.token; cur.legacy = cur.legacy || f.legacy;
                if (!cur.camp && f.camp) cur.camp = f.camp;
                byEmail.set(l.email, cur);
            }
            if (l.visitor_id) {
                const cur = byVid.get(l.visitor_id) || { token: false, legacy: false };
                cur.token = cur.token || f.token; cur.legacy = cur.legacy || f.legacy;
                byVid.set(l.visitor_id, cur);
            }
        }

        let tokenCustomer = 0, legacyCustomer = 0, wouldSeePrice = 0;
        const perDay = new Map();
        const missing = new Map();
        for (const t of txs) {
            const e = t.email ? byEmail.get(t.email) : null;
            const v = t.visitor_id ? byVid.get(t.visitor_id) : null;
            const token = !!((e && e.token) || (v && v.token));
            const legacy = !!(t.fbc || t.gclid) || !!(e && e.legacy) || !!(v && v.legacy);
            if (token) tokenCustomer++;
            if (legacy) legacyCustomer++;
            if (legacy && !token) wouldSeePrice++;

            const day = t.created_at.toISOString().slice(0, 10);
            const pd = perDay.get(day) || { date: day, total: 0, token: 0 };
            pd.total++; if (token) pd.token++;
            perDay.set(day, pd);

            if (!token) {
                const name = ((e && e.camp) || '(sem campanha)').split('|')[0].trim() || '(sem campanha)';
                const m = missing.get(name) || { campaign: name, count: 0 };
                m.count++; missing.set(name, m);
            }
        }

        res.json({
            days,
            total: txs.length,
            tokenCustomer,
            legacyCustomer,
            wouldSeePrice,
            tokenPct: txs.length ? +(tokenCustomer / txs.length * 100).toFixed(1) : 0,
            perDay: [...perDay.values()].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 14),
            topMissing: [...missing.values()].sort((a, b) => b.count - a.count).slice(0, 15),
        });
    } catch (err) {
        console.error('upsell/coverage error:', err.message);
        res.status(500).json({ error: err.message });
    }
});

module.exports = router;
