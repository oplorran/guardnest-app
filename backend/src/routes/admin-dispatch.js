/**
 * Email Dispatch Admin API Routes
 * 
 * Provides endpoints for the admin panel to manage
 * batch email dispatch from PostgreSQL to ActiveCampaign.
 */

const express = require('express');
const router = express.Router();
const { authenticateToken } = require('../middleware');
const dispatchService = require('../services/email-dispatch');

// ==================== LEAD COUNTS ====================

// GET /api/admin/dispatch/counts - Get lead counts by category
router.get('/api/admin/dispatch/counts', authenticateToken, async (req, res) => {
    try {
        const counts = await dispatchService.getLeadCounts();
        res.json({ success: true, counts });
    } catch (error) {
        console.error('Error getting lead counts:', error);
        res.status(500).json({ error: error.message });
    }
});

// GET /api/admin/dispatch/log-summary - agregado leve do email_dispatch_log
// (categoria x idioma x email# x status). Responde "onde paramos" sem joins.
router.get('/api/admin/dispatch/log-summary', authenticateToken, async (req, res) => {
    try {
        const pool = require('../database');
        await pool.query(`SET statement_timeout = 15000`).catch(() => {});
        const r = await pool.queryRetry(`
            SELECT category, language, email_num,
                   COUNT(*) FILTER (WHERE status = 'sent')::int    AS sent,
                   COUNT(*) FILTER (WHERE status = 'invalid')::int AS invalid,
                   COUNT(*) FILTER (WHERE status = 'skipped')::int AS skipped,
                   COUNT(*) FILTER (WHERE status = 'error')::int   AS error,
                   COUNT(*)::int AS total
            FROM email_dispatch_log
            GROUP BY category, language, email_num
            ORDER BY category, language, email_num
        `);
        const grand = r.rows.reduce((a, x) => a + x.sent, 0);
        res.json({ success: true, total_sent_all: grand, rows: r.rows });
    } catch (error) {
        console.error('log-summary error:', error.message);
        res.status(500).json({ error: error.message });
    }
});

// GET /api/admin/blast-overview - visão consolidada de TODAS as campanhas de disparo
// (totais por status + enviados nas últimas 2h/24h + último envio). Cache curto p/ o painel
// poder atualizar em tempo real sem martelar o banco.
let _blastOverviewCache = { at: 0, data: null };
const BLAST_OVERVIEW_TTL_MS = 30 * 1000;
const BLAST_LABELS = {
    blast_app_console_v1: 'Convite ao App/Console (compradores → créditos)',
    blast_insta_v1: 'Lançamento Gram Detect (Zap EN+ES, drip 3 e-mails)',
    blast_insta_recovery_v1: 'Recuperação Instagram (EN+PT+ES)',
    blast_recovery_v3: 'Recuperação WhatsApp',
    blast_recovery_v4: 'Recuperação WhatsApp v4 (copy nova, base toda)',
    blast_cross_zap_v1: 'Cross-sell Insta → ZapSpy',
    blast_cross_gram_v1: 'Cross-sell ZapSpy → Insta (com grupo de controle)',
    blast_clickers_v1: 'Clicou e não comprou',
    blast_clickers_2: 'Clicou e não comprou — toque 2',
    blast_clickers_3: 'Clicou e não comprou — toque 3 (última chance)',
    blast_openers_v1: 'Abriu e não clicou',
    blast_openers_2: 'Abriu e não clicou — toque 2',
    blast_openers_3: 'Abriu e não clicou — toque 3 (última chance)',
    blast_recovery_v1: 'Recuperação WhatsApp (v1 antiga)',
    funnel_abandon: 'Abandono de Funil',
    checkout_abandon: 'Abandono de Checkout',
    sale_cancelled: 'Venda Cancelada',
};
router.get('/api/admin/blast-overview', authenticateToken, async (req, res) => {
    try {
        const force = req.query.force === '1';
        if (!force && _blastOverviewCache.data && (Date.now() - _blastOverviewCache.at) < BLAST_OVERVIEW_TTL_MS) {
            return res.json({ success: true, cached: true, ..._blastOverviewCache.data });
        }
        const pool = require('../database');
        await pool.query(`SET statement_timeout = 20000`).catch(() => {});
        const r = await pool.queryRetry(`
            SELECT category, COALESCE(NULLIF(language, ''), 'n/d') AS language,
                COUNT(*) FILTER (WHERE status='sent')::int      AS sent,
                COUNT(*) FILTER (WHERE status='error')::int     AS error,
                COUNT(*) FILTER (WHERE status='error' AND dispatched_at > NOW() - INTERVAL '24 hours')::int AS error24h,
                COUNT(*) FILTER (WHERE status='invalid')::int   AS invalid,
                COUNT(*) FILTER (WHERE status='skipped')::int   AS skipped,
                COUNT(*) FILTER (WHERE status='cancelled')::int AS cancelled,
                COUNT(*) FILTER (WHERE status='sent' AND sent_at > NOW() - INTERVAL '2 hours')::int  AS last2h,
                COUNT(*) FILTER (WHERE status='sent' AND sent_at > NOW() - INTERVAL '24 hours')::int AS last24h,
                MAX(sent_at) FILTER (WHERE status='sent') AS last_sent
            FROM email_dispatch_log
            GROUP BY category, COALESCE(NULLIF(language, ''), 'n/d')
        `);
        // Agrupa por campanha e agrega a quebra por idioma.
        const byCat = new Map();
        for (const x of r.rows) {
            if (!byCat.has(x.category)) {
                byCat.set(x.category, {
                    category: x.category,
                    label: BLAST_LABELS[x.category] || x.category,
                    sent: 0, error: 0, invalid: 0, skipped: 0, cancelled: 0,
                    error24h: 0,
                    last2h: 0, last24h: 0, lastSent: null, byLang: [],
                });
            }
            const c = byCat.get(x.category);
            c.sent += x.sent; c.error += x.error; c.invalid += x.invalid;
            c.skipped += x.skipped; c.cancelled += x.cancelled;
            c.error24h += x.error24h;
            c.last2h += x.last2h; c.last24h += x.last24h;
            if (x.last_sent && (!c.lastSent || new Date(x.last_sent) > new Date(c.lastSent))) c.lastSent = x.last_sent;
            c.byLang.push({
                language: x.language,
                sent: x.sent, error: x.error, invalid: x.invalid, skipped: x.skipped, cancelled: x.cancelled,
                error24h: x.error24h,
                last2h: x.last2h, last24h: x.last24h, lastSent: x.last_sent,
                active: x.last24h > 0,
            });
        }
        const campaigns = Array.from(byCat.values()).map((c) => {
            c.active = c.last24h > 0;
            // Vendas/receita atribuídas ao disparo (preenchido abaixo, best-effort).
            c.sales = 0; c.revenue = 0; c.sales24h = 0; c.revenue24h = 0; c.sales7d = 0; c.revenue7d = 0;
            // idiomas ativos primeiro, depois por volume
            c.byLang.sort((a, b) => (b.active - a.active) || (b.last24h - a.last24h) || (b.sent - a.sent));
            return c;
        });

        // ── Atribuição de VENDAS/RECEITA por campanha (transactions.raw_data UTM) ──
        // Une insta_launch/insta_recovery/blast_recovery_v3/ac_recovery num único
        // classificador e casa com a categoria do log (email_dispatch_log). Usa ILIKE
        // p/ capturar UTMs mal-formados (bug de double-encoding: "email_blast_insta&utm_...").
        // Best-effort: se falhar/timeout, o painel ainda mostra os envios.
        try {
            const sales = await pool.queryRetry(`
                WITH attributed AS (
                    SELECT
                        CASE
                            -- base fria e follow-ups gravam a propria categoria no utm_campaign
                            -- (a base sai com utm_source=email_ac, que nenhuma regra abaixo pega)
                            WHEN c.utm_campaign ~* '^blast_(base_v[0-9]+(_sb|_[0-9]+)?|openers_[0-9]+|clickers_[0-9]+)'
                                THEN lower(substring(c.utm_campaign from '(?i)^(blast_(base_v[0-9]+(_sb|_[0-9]+)?|openers_[0-9]+|clickers_[0-9]+))'))
                            WHEN c.utm_campaign = 'openers' OR c.src ILIKE 'email_blast_openers%' THEN 'blast_openers_v1'
                            WHEN c.utm_campaign = 'insta_recovery'    OR c.src ILIKE 'email_blast_insta_recovery%' THEN 'blast_insta_recovery_v1'
                            WHEN c.utm_campaign = 'insta_launch'      OR (c.src ILIKE 'email_blast_insta%' AND c.src NOT ILIKE 'email_blast_insta_recovery%') THEN 'blast_insta_v1'
                            WHEN c.utm_campaign = 'cross_gram' OR c.src ILIKE 'email_blast_cross_gram%' THEN 'blast_cross_gram_v1'
                            WHEN c.utm_campaign = 'cross_zap' OR c.src ILIKE 'email_blast_cross_zap%' THEN 'blast_cross_zap_v1'
                            WHEN c.utm_campaign = 'clickers' OR c.src ILIKE 'email_blast_clickers%' THEN 'blast_clickers_v1'
                            WHEN c.utm_campaign = 'blast_recovery_v4' OR c.src ILIKE 'email_blast_v4%' OR c.src ILIKE 'ac_blast_v4%' THEN 'blast_recovery_v4'
                            WHEN c.utm_campaign = 'blast_recovery_v3' OR c.src ILIKE 'email_blast_en%' OR c.src ILIKE 'email_blast_es%' THEN 'blast_recovery_v3'
                            WHEN c.src = 'activecampaign' AND c.utm_campaign ILIKE '%checkout_abandon%' THEN 'checkout_abandon'
                            WHEN c.src = 'activecampaign' AND c.utm_campaign ILIKE '%sale_cancelled%'   THEN 'sale_cancelled'
                            WHEN c.src = 'activecampaign' AND c.utm_campaign ILIKE '%funnel_abandon%'   THEN 'funnel_abandon'
                            ELSE NULL
                        END AS category,
                        c.value_num, c.created_at
                    FROM (
                        SELECT
                            COALESCE(NULLIF(t.raw_data->'venda'->>'utm_source',''),    t.raw_data->'metadata'->>'utm_source', '')   AS src,
                            COALESCE(NULLIF(t.raw_data->'venda'->>'utm_campaign',''),  t.raw_data->'metadata'->>'utm_campaign', '') AS utm_campaign,
                            CASE WHEN t.value ~ '^[0-9]+(\\.[0-9]+)?$' THEN t.value::numeric ELSE 0 END AS value_num,
                            t.created_at
                        FROM transactions t
                        WHERE t.status = 'approved'
                          AND t.created_at > NOW() - INTERVAL '90 days'
                    ) c
                )
                SELECT category,
                    COUNT(*)::int AS sales,
                    COALESCE(SUM(value_num),0)::float AS revenue,
                    COUNT(*) FILTER (WHERE created_at > NOW() - INTERVAL '24 hours')::int AS sales24h,
                    COALESCE(SUM(value_num) FILTER (WHERE created_at > NOW() - INTERVAL '24 hours'),0)::float AS revenue24h,
                    COUNT(*) FILTER (WHERE created_at > NOW() - INTERVAL '7 days')::int AS sales7d,
                    COALESCE(SUM(value_num) FILTER (WHERE created_at > NOW() - INTERVAL '7 days'),0)::float AS revenue7d
                FROM attributed
                WHERE category IS NOT NULL
                GROUP BY category
            `);
            const salesByCat = new Map(sales.rows.map((s) => [s.category, s]));
            for (const c of campaigns) {
                const s = salesByCat.get(c.category);
                if (!s) continue;
                c.sales = s.sales; c.revenue = s.revenue;
                c.sales24h = s.sales24h; c.revenue24h = s.revenue24h;
                c.sales7d = s.sales7d; c.revenue7d = s.revenue7d;
            }
        } catch (e) {
            console.error('blast-overview sales attribution failed (non-fatal):', e.message);
        }

        // Ativas primeiro (mais recentes no topo), depois por volume total.
        campaigns.sort((a, b) => (b.active - a.active) || (b.last24h - a.last24h) || (b.sent - a.sent));
        const data = {
            generatedAt: new Date().toISOString(),
            attributionWindowDays: 90,
            totalSentAll: campaigns.reduce((a, c) => a + c.sent, 0),
            sentLast24hAll: campaigns.reduce((a, c) => a + c.last24h, 0),
            totalSalesAll: campaigns.reduce((a, c) => a + (c.sales || 0), 0),
            totalRevenueAll: campaigns.reduce((a, c) => a + (c.revenue || 0), 0),
            salesLast24hAll: campaigns.reduce((a, c) => a + (c.sales24h || 0), 0),
            revenueLast24hAll: campaigns.reduce((a, c) => a + (c.revenue24h || 0), 0),
            campaigns,
        };
        _blastOverviewCache = { at: Date.now(), data };
        res.json({ success: true, cached: false, ...data });
    } catch (error) {
        console.error('blast-overview error:', error.message);
        res.status(500).json({ error: error.message });
    }
});

// GET /api/admin/dispatch/pulse — série diária consolidada (envios, engajamento,
// vendas e vendas influenciadas por e-mail). É o "como estão os disparos" do dia a
// dia: o blast-overview mostra totais por campanha; este mostra a evolução por dia.
// Dia = fuso America/Sao_Paulo (mesmo que o operador enxerga).
let _pulseCache = { at: 0, data: null };
const PULSE_TTL_MS = 60 * 1000;
const PULSE_TZ = 'America/Sao_Paulo';
router.get('/api/admin/dispatch/pulse', authenticateToken, async (req, res) => {
    try {
        const days = Math.min(Math.max(parseInt(req.query.days, 10) || 7, 2), 30);
        const cacheKey = `d${days}`;
        if (_pulseCache.data && _pulseCache.key === cacheKey && (Date.now() - _pulseCache.at) < PULSE_TTL_MS) {
            return res.json({ success: true, cached: true, ..._pulseCache.data });
        }
        const pool = require('../database');
        await pool.query(`SET statement_timeout = 20000`).catch(() => {});
        // window+1 para o LEFT JOIN pegar o dia mais antigo completo.
        const win = `${days} days`;
        const dayExpr = (col) => `to_char((${col} AT TIME ZONE '${PULSE_TZ}')::date, 'YYYY-MM-DD')`;

        const [sentR, trackR, salesR, infR] = await Promise.all([
            pool.queryRetry(`
                SELECT ${dayExpr('sent_at')} AS day, COUNT(*)::int AS sent
                FROM email_dispatch_log
                WHERE status='sent' AND sent_at > NOW() - INTERVAL '${win}'
                GROUP BY 1`),
            pool.queryRetry(`
                SELECT ${dayExpr('created_at')} AS day, event_type,
                    COUNT(DISTINCT track_id)::int AS uniq
                FROM email_tracking_events
                WHERE created_at > NOW() - INTERVAL '${win}'
                  AND event_type IN ('open','click')
                GROUP BY 1,2`),
            pool.queryRetry(`
                SELECT ${dayExpr('created_at')} AS day,
                    COUNT(*)::int AS sales,
                    COALESCE(SUM(CASE WHEN value ~ '^[0-9]+(\\.[0-9]+)?$' THEN value::numeric ELSE 0 END),0)::float AS revenue
                FROM transactions
                WHERE status='approved' AND created_at > NOW() - INTERVAL '${win}'
                GROUP BY 1`),
            pool.queryRetry(`
                SELECT ${dayExpr('t.created_at')} AS day,
                    COUNT(*)::int AS sales,
                    COALESCE(SUM(CASE WHEN t.value ~ '^[0-9]+(\\.[0-9]+)?$' THEN t.value::numeric ELSE 0 END),0)::float AS revenue
                FROM transactions t
                WHERE t.status='approved' AND t.created_at > NOW() - INTERVAL '${win}'
                  AND EXISTS (
                    SELECT 1 FROM email_dispatch_log d
                    WHERE LOWER(d.email)=LOWER(t.email) AND d.status='sent'
                      AND d.sent_at < t.created_at
                      AND d.sent_at > t.created_at - INTERVAL '7 days')
                GROUP BY 1`),
        ]);

        const map = new Map();
        const row = (day) => {
            if (!map.has(day)) map.set(day, { day, sent: 0, opens: 0, clicks: 0, sales: 0, revenue: 0, infSales: 0, infRevenue: 0 });
            return map.get(day);
        };
        sentR.rows.forEach(r => { row(r.day).sent = r.sent; });
        trackR.rows.forEach(r => { const x = row(r.day); if (r.event_type === 'open') x.opens = r.uniq; else x.clicks = r.uniq; });
        salesR.rows.forEach(r => { const x = row(r.day); x.sales = r.sales; x.revenue = r.revenue; });
        infR.rows.forEach(r => { const x = row(r.day); x.infSales = r.sales; x.infRevenue = r.revenue; });

        const series = Array.from(map.values()).sort((a, b) => b.day.localeCompare(a.day)).slice(0, days);
        // KPIs do topo = dia mais recente (hoje, parcial) + dia anterior p/ comparação.
        const today = series[0] || null;
        const yesterday = series[1] || null;
        const data = {
            generatedAt: new Date().toISOString(),
            tz: PULSE_TZ,
            days,
            series,
            today,
            yesterday,
        };
        _pulseCache = { at: Date.now(), key: cacheKey, data };
        res.json({ success: true, cached: false, ...data });
    } catch (error) {
        console.error('dispatch/pulse error:', error.message);
        res.status(500).json({ error: error.message });
    }
});

// GET /api/admin/dispatch/console-conversion — comprador → conta no console.
// Independe de rastreio de e-mail: compra vem de `transactions` (postback) e
// acesso vem de `zapspy_users` (banco do console), casados por e-mail. É a
// medição real de "quantos compram e quantos acessam o painel".
let _convCache = { at: 0, key: '', data: null };
const CONV_TTL_MS = 120 * 1000;
router.get('/api/admin/dispatch/console-conversion', authenticateToken, async (req, res) => {
    try {
        const days = Math.min(Math.max(parseInt(req.query.days, 10) || 14, 2), 60);
        const key = `d${days}`;
        if (_convCache.data && _convCache.key === key && (Date.now() - _convCache.at) < CONV_TTL_MS) {
            return res.json({ success: true, cached: true, ..._convCache.data });
        }
        const pool = require('../database');
        await pool.query(`SET statement_timeout = 25000`).catch(() => {});
        const tz = 'America/Sao_Paulo';
        const win = `${days} days`;

        // Compradores de FRONT por dia (1 e-mail = 1 comprador único) e, entre
        // eles, quantos têm conta criada após a compra — total, em 1h e em 24h.
        const r = await pool.queryRetry(`
            WITH b AS (
                SELECT LOWER(t.email) AS email, MIN(t.created_at) AS compra
                FROM transactions t
                WHERE t.status='approved' AND t.email IS NOT NULL AND t.email <> ''
                  AND t.created_at > NOW() - INTERVAL '${win}'
                  AND NOT ${CREDITS_TX}
                GROUP BY LOWER(t.email))
            SELECT to_char((b.compra AT TIME ZONE '${tz}')::date, 'YYYY-MM-DD') AS day,
                   COUNT(*)::int AS buyers,
                   COUNT(u.id)::int AS accounts,
                   COUNT(*) FILTER (WHERE u.created_at IS NOT NULL AND u.created_at - b.compra < INTERVAL '1 hour')::int AS accounts1h,
                   COUNT(*) FILTER (WHERE u.created_at IS NOT NULL AND u.created_at - b.compra < INTERVAL '24 hours')::int AS accounts24h
            FROM b
            LEFT JOIN zapspy_users u ON LOWER(u.email) = b.email AND u.created_at >= b.compra
            GROUP BY 1
            ORDER BY 1 DESC`);

        const series = r.rows.slice(0, days);
        const totals = series.reduce((a, x) => {
            a.buyers += x.buyers; a.accounts += x.accounts; a.accounts1h += x.accounts1h; a.accounts24h += x.accounts24h;
            return a;
        }, { buyers: 0, accounts: 0, accounts1h: 0, accounts24h: 0 });
        const data = { generatedAt: new Date().toISOString(), tz, days, series, totals, today: series[0] || null, yesterday: series[1] || null };
        _convCache = { at: Date.now(), key, data };
        res.json({ success: true, cached: false, ...data });
    } catch (error) {
        console.error('dispatch/console-conversion error:', error.message);
        res.status(500).json({ error: error.message });
    }
});

// GET /api/admin/dispatch/delivery-emails — e-mails de ACESSO pós-compra que o
// backend mandou (tabela ac_delivery_sent). É o "sistema" que substituiu a
// automação do AC pra ZapSpy EN/ES/FR: o postback aprovado chama
// sendDeliveryEmail() e grava aqui. Mostra por dia e por funil/idioma.
let _delivCache = { at: 0, key: '', data: null };
const DELIV_TTL_MS = 90 * 1000;
router.get('/api/admin/dispatch/delivery-emails', authenticateToken, async (req, res) => {
    try {
        const days = Math.min(Math.max(parseInt(req.query.days, 10) || 14, 2), 60);
        const key = `d${days}`;
        if (_delivCache.data && _delivCache.key === key && (Date.now() - _delivCache.at) < DELIV_TTL_MS) {
            return res.json({ success: true, cached: true, ..._delivCache.data });
        }
        const pool = require('../database');
        await pool.query(`SET statement_timeout = 15000`).catch(() => {});
        const tz = 'America/Sao_Paulo';
        const win = `${days} days`;
        const dayExpr = `to_char((sent_at AT TIME ZONE '${tz}')::date, 'YYYY-MM-DD')`;

        // A tabela pode não existir num deploy novo: trata como vazio.
        const exists = await pool.query(`SELECT to_regclass('public.ac_delivery_sent') AS t`);
        if (!exists.rows[0]?.t) {
            const empty = { generatedAt: new Date().toISOString(), tz, days, series: [], byCombo: [], total: 0, lastSentAt: null, note: 'tabela ac_delivery_sent ainda não criada (nenhum envio pelo backend)' };
            _delivCache = { at: Date.now(), key, data: empty };
            return res.json({ success: true, cached: false, ...empty });
        }

        const [dayR, comboR, metaR] = await Promise.all([
            pool.queryRetry(`
                SELECT ${dayExpr} AS day, COUNT(*)::int AS sent
                FROM ac_delivery_sent
                WHERE sent_at > NOW() - INTERVAL '${win}'
                GROUP BY 1 ORDER BY 1 DESC`),
            pool.queryRetry(`
                SELECT funnel, lang, COUNT(*)::int AS sent, MAX(sent_at) AS last_sent
                FROM ac_delivery_sent
                WHERE sent_at > NOW() - INTERVAL '${win}'
                GROUP BY funnel, lang ORDER BY sent DESC`),
            pool.queryRetry(`
                SELECT COUNT(*)::int AS total, MAX(sent_at) AS last_sent
                FROM ac_delivery_sent
                WHERE sent_at > NOW() - INTERVAL '${win}'`),
        ]);

        const series = dayR.rows.slice(0, days);
        const byCombo = comboR.rows.map(r => ({ combo: `${r.funnel}:${r.lang}`, funnel: r.funnel, lang: r.lang, sent: r.sent, lastSent: r.last_sent }));
        const data = {
            generatedAt: new Date().toISOString(), tz, days,
            series, byCombo,
            total: metaR.rows[0]?.total || 0,
            lastSentAt: metaR.rows[0]?.last_sent || null,
            today: series[0] || null,
        };
        _delivCache = { at: Date.now(), key, data };
        res.json({ success: true, cached: false, ...data });
    } catch (error) {
        console.error('dispatch/delivery-emails error:', error.message);
        res.status(500).json({ error: error.message });
    }
});

// GET /api/admin/dispatch/resend-health — números REAIS do transacional (Resend)
// vindos dos webhooks (tabela resend_events): entregue/aberto/clicado/bounce/
// reclamação. Substitui o "adivinhar" pelo painel do Resend.
let _resendCache = { at: 0, key: '', data: null };
const RESEND_TTL_MS = 60 * 1000;
router.get('/api/admin/dispatch/resend-health', authenticateToken, async (req, res) => {
    try {
        const days = Math.min(Math.max(parseInt(req.query.days, 10) || 7, 1), 30);
        const key = `d${days}`;
        if (_resendCache.data && _resendCache.key === key && (Date.now() - _resendCache.at) < RESEND_TTL_MS) {
            return res.json({ success: true, cached: true, ..._resendCache.data });
        }
        const pool = require('../database');
        const exists = await pool.query(`SELECT to_regclass('public.resend_events') AS t`);
        if (!exists.rows[0]?.t) {
            const empty = { generatedAt: new Date().toISOString(), days, byType: {}, byType24h: {}, total: 0, recentBounces: [], note: 'webhook do Resend ainda não configurado (tabela resend_events vazia)' };
            _resendCache = { at: Date.now(), key, data: empty };
            return res.json({ success: true, cached: false, ...empty });
        }
        await pool.query(`SET statement_timeout = 15000`).catch(() => {});
        const [wR, dR, bR] = await Promise.all([
            pool.queryRetry(`SELECT event_type, COUNT(*)::int AS n FROM resend_events
                WHERE created_at > NOW()-INTERVAL '${days} days' GROUP BY 1`),
            pool.queryRetry(`SELECT event_type, COUNT(*)::int AS n FROM resend_events
                WHERE created_at > NOW()-INTERVAL '24 hours' GROUP BY 1`),
            pool.queryRetry(`SELECT email_to, event_type, to_char(created_at AT TIME ZONE 'America/Sao_Paulo','DD/MM HH24:MI') AS quando
                FROM resend_events WHERE event_type IN ('email.bounced','email.complained')
                ORDER BY created_at DESC LIMIT 15`),
        ]);
        const toMap = (rows) => rows.reduce((a, r) => { a[String(r.event_type).replace('email.', '')] = r.n; return a; }, {});
        const byType = toMap(wR.rows);
        const sent = byType.sent || byType.delivered || 0;
        const delivered = byType.delivered || 0;
        const opened = byType.opened || 0;
        const data = {
            generatedAt: new Date().toISOString(), days,
            byType, byType24h: toMap(dR.rows),
            rates: {
                deliveredPct: sent ? Math.round((delivered / sent) * 1000) / 10 : null,
                openedPct: delivered ? Math.round((opened / delivered) * 1000) / 10 : null,
            },
            total: wR.rows.reduce((a, r) => a + r.n, 0),
            recentBounces: bR.rows,
        };
        _resendCache = { at: Date.now(), key, data };
        res.json({ success: true, cached: false, ...data });
    } catch (error) {
        console.error('dispatch/resend-health error:', error.message);
        res.status(500).json({ error: error.message });
    }
});

// GET /api/admin/dispatch/hygiene — status da validação de lista (ZeroBounce).
router.get('/api/admin/dispatch/hygiene', authenticateToken, async (req, res) => {
    try {
        const pool = require('../database');
        const verifier = require('../services/email-verifier');
        const providers = await verifier.providerStatus();
        const activeNames = providers.filter((p) => p.configured).map((p) => p.name);
        const exists = await pool.query(`SELECT to_regclass('public.email_validation') AS t`);
        if (!exists.rows[0]?.t) {
            return res.json({ success: true, configured: verifier.isConfigured(), providers, total: 0, byStatus: {}, note: activeNames.length ? 'validação configurada, ainda sem dados' : 'nenhum provedor configurado (defina ZEROBOUNCE_API_KEY, MILLIONVERIFIER_API_KEY ou BOUNCER_API_KEY)' });
        }
        await pool.query(`SET statement_timeout = 12000`).catch(() => {});
        const [tR, sR, tdR] = await Promise.all([
            pool.queryRetry(`SELECT COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE sendable=false)::int AS bad,
                COUNT(*) FILTER (WHERE sendable=true)::int AS good FROM email_validation`),
            pool.queryRetry(`SELECT COALESCE(status,'?') AS status, COUNT(*)::int AS n FROM email_validation GROUP BY 1 ORDER BY 2 DESC`),
            pool.queryRetry(`SELECT COUNT(*)::int AS n FROM email_validation WHERE checked_at::date = (now() AT TIME ZONE 'UTC')::date`),
        ]);
        const byStatus = sR.rows.reduce((a, r) => { a[r.status] = r.n; return a; }, {});
        res.json({
            success: true,
            configured: verifier.isConfigured(),
            providers,
            activeProviders: activeNames,
            total: tR.rows[0]?.total || 0,
            good: tR.rows[0]?.good || 0,
            bad: tR.rows[0]?.bad || 0,
            validatedToday: tdR.rows[0]?.n || 0,
            byStatus,
            generatedAt: new Date().toISOString(),
        });
    } catch (error) {
        console.error('dispatch/hygiene error:', error.message);
        res.status(500).json({ error: error.message });
    }
});

// GET /api/admin/dispatch/audiences — base real (Postgres), não as listas vazias do AC.
let _audiencesCache = { at: 0, data: null };
const AUDIENCES_TTL_MS = 120 * 1000;
const INSTA_TX = `(product ILIKE '%gram detect%' OR product ILIKE '%gram esp%')`;
const CREDITS_TX = `(product ILIKE '%credit%' OR product ILIKE '%crédit%' OR product ILIKE '%crédito%' OR product ILIKE '%crediti%')`;

router.get('/api/admin/dispatch/audiences', authenticateToken, async (req, res) => {
    try {
        const force = req.query.force === '1';
        if (!force && _audiencesCache.data && (Date.now() - _audiencesCache.at) < AUDIENCES_TTL_MS) {
            return res.json({ success: true, cached: true, ..._audiencesCache.data });
        }
        const pool = require('../database');
        await pool.query(`SET statement_timeout = 60000`).catch(() => {});

        const [zapLeads, instaLeads, buyers, cross, zapNonBuyers, instaNonBuyers] = await Promise.all([
            pool.queryRetry(`
                SELECT COALESCE(NULLIF(funnel_language,''),'?') AS lang,
                    COUNT(*)::int AS rows,
                    COUNT(DISTINCT LOWER(email)) FILTER (WHERE email IS NOT NULL AND email <> '')::int AS emails,
                    COUNT(DISTINCT LOWER(email)) FILTER (WHERE email IS NOT NULL AND email <> '' AND created_at > NOW() - INTERVAL '30 days')::int AS emails_30d,
                    COUNT(DISTINCT LOWER(email)) FILTER (WHERE email IS NOT NULL AND email <> '' AND created_at > NOW() - INTERVAL '7 days')::int AS emails_7d
                FROM leads GROUP BY 1 ORDER BY emails DESC`),
            pool.queryRetry(`
                SELECT COALESCE(NULLIF(language,''),'?') AS lang,
                    COUNT(*)::int AS visits,
                    COUNT(DISTINCT LOWER(email)) FILTER (WHERE email IS NOT NULL AND email <> '')::int AS emails,
                    COUNT(DISTINCT LOWER(email)) FILTER (WHERE email IS NOT NULL AND email <> '' AND created_at > NOW() - INTERVAL '30 days')::int AS emails_30d,
                    COUNT(DISTINCT LOWER(email)) FILTER (WHERE email IS NOT NULL AND email <> '' AND created_at > NOW() - INTERVAL '7 days')::int AS emails_7d
                FROM insta_stalker_leads GROUP BY 1 ORDER BY visits DESC`),
            pool.queryRetry(`
                SELECT COALESCE(NULLIF(funnel_language,''),'?') AS lang,
                    COUNT(DISTINCT LOWER(email)) FILTER (WHERE email IS NOT NULL AND email <> '' AND ${INSTA_TX} AND NOT ${CREDITS_TX})::int AS insta_buyers,
                    COUNT(DISTINCT LOWER(email)) FILTER (WHERE email IS NOT NULL AND email <> '' AND NOT ${INSTA_TX} AND NOT ${CREDITS_TX})::int AS zap_buyers
                FROM transactions WHERE status = 'approved' GROUP BY 1 ORDER BY zap_buyers DESC`),
            pool.queryRetry(`
                WITH zap AS (
                    SELECT DISTINCT LOWER(email) AS email FROM transactions
                    WHERE status='approved' AND email IS NOT NULL AND email <> '' AND NOT ${INSTA_TX} AND NOT ${CREDITS_TX}
                ), insta AS (
                    SELECT DISTINCT LOWER(email) AS email FROM transactions
                    WHERE status='approved' AND email IS NOT NULL AND email <> '' AND ${INSTA_TX} AND NOT ${CREDITS_TX}
                )
                SELECT (SELECT COUNT(*) FROM zap)::int AS zap_buyers,
                       (SELECT COUNT(*) FROM insta)::int AS insta_buyers,
                       (SELECT COUNT(*) FROM zap z JOIN insta i ON z.email = i.email)::int AS bought_both,
                       (SELECT COUNT(*) FROM zap z WHERE NOT EXISTS (SELECT 1 FROM insta i WHERE i.email = z.email))::int AS zap_only,
                       (SELECT COUNT(*) FROM insta i WHERE NOT EXISTS (SELECT 1 FROM zap z WHERE z.email = i.email))::int AS insta_only`),
            pool.queryRetry(`
                WITH lead_emails AS (
                    SELECT COALESCE(NULLIF(funnel_language,''),'?') AS lang, LOWER(email) AS email
                    FROM leads WHERE email IS NOT NULL AND email <> '' GROUP BY 1, 2
                ), buyers AS (
                    SELECT DISTINCT LOWER(email) AS email FROM transactions
                    WHERE status='approved' AND email IS NOT NULL AND email <> ''
                )
                SELECT le.lang, COUNT(*) FILTER (WHERE b.email IS NULL)::int AS emails
                FROM lead_emails le LEFT JOIN buyers b ON b.email = le.email
                GROUP BY 1 ORDER BY emails DESC`),
            pool.queryRetry(`
                WITH insta_emails AS (
                    SELECT COALESCE(NULLIF(language,''),'?') AS lang, LOWER(email) AS email
                    FROM insta_stalker_leads WHERE email IS NOT NULL AND email <> '' GROUP BY 1, 2
                ), insta_buyers AS (
                    SELECT DISTINCT LOWER(email) AS email FROM transactions
                    WHERE status='approved' AND email IS NOT NULL AND email <> '' AND ${INSTA_TX}
                )
                SELECT ie.lang, COUNT(*) FILTER (WHERE b.email IS NULL)::int AS emails
                FROM insta_emails ie LEFT JOIN insta_buyers b ON b.email = ie.email
                GROUP BY 1 ORDER BY emails DESC`),
        ]);

        const data = {
            generatedAt: new Date().toISOString(),
            zapLeads: zapLeads.rows,
            instaLeads: instaLeads.rows,
            buyers: buyers.rows,
            cross: cross.rows[0] || {},
            zapNonBuyers: zapNonBuyers.rows,
            instaNonBuyers: instaNonBuyers.rows,
        };
        _audiencesCache = { at: Date.now(), data };
        return res.json({ success: true, cached: false, ...data });
    } catch (error) {
        console.error('audiences error:', error.message);
        return res.status(500).json({ error: error.message });
    }
});

// ==================== BATCH DISPATCH ====================

// POST /api/admin/dispatch/start - Start a batch dispatch
router.post('/api/admin/dispatch/start', authenticateToken, async (req, res) => {
    try {
        const { category, language, batchSize = 500 } = req.body;

        if (!category || !language) {
            return res.status(400).json({ error: 'category and language are required' });
        }

        const validCategories = ['checkout_abandon', 'sale_cancelled', 'funnel_abandon'];
        if (!validCategories.includes(category)) {
            return res.status(400).json({ error: `Invalid category. Must be one of: ${validCategories.join(', ')}` });
        }

        const validLanguages = ['en', 'es', 'pt', 'fr'];
        if (!validLanguages.includes(language)) {
            return res.status(400).json({ error: 'Invalid language. Must be en, es, pt or fr' });
        }

        const size = Math.min(Math.max(parseInt(batchSize) || 500, 10), 2000);
        const result = await dispatchService.startBatchDispatch(category, language, size);
        res.json(result);
    } catch (error) {
        console.error('Error starting dispatch:', error);
        res.status(500).json({ error: error.message });
    }
});

// GET /api/admin/dispatch/status - Get current dispatch status
router.get('/api/admin/dispatch/status', authenticateToken, async (req, res) => {
    try {
        const status = dispatchService.getDispatchStatus();
        res.json({ success: true, status });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// GET /api/admin/dispatch/history - Get dispatch history
router.get('/api/admin/dispatch/history', authenticateToken, async (req, res) => {
    try {
        const limit = Math.min(parseInt(req.query.limit) || 20, 100);
        const history = await dispatchService.getDispatchHistory(limit);
        res.json({ success: true, history });
    } catch (error) {
        console.error('Error getting dispatch history:', error);
        res.status(500).json({ error: error.message });
    }
});

// GET /api/admin/dispatch/stats - Get dispatch statistics
router.get('/api/admin/dispatch/stats', authenticateToken, async (req, res) => {
    try {
        const stats = await dispatchService.getDispatchStats();
        res.json({ success: true, stats });
    } catch (error) {
        console.error('Error getting dispatch stats:', error);
        res.status(500).json({ error: error.message });
    }
});

// GET /api/admin/dispatch/metrics - Get real-time metrics for dashboard
// Query params: period = today | yesterday | 7d | 15d | 30d | all
router.get('/api/admin/dispatch/metrics', authenticateToken, async (req, res) => {
    try {
        const pool = require('../database');
        const period = req.query.period || 'today';
        
        // Calculate date range based on period (using Brazil timezone UTC-3)
        let dateFilter = '';
        let dateFilterSched = '';
        const now = new Date();
        
        // Helper to get start of day in Brazil timezone (UTC-3)
        function getBrazilMidnight(date) {
            const d = new Date(date);
            // Brazil is UTC-3, so midnight in Brazil = 03:00 UTC
            d.setUTCHours(3, 0, 0, 0);
            // If current time is before 03:00 UTC, we're still in "yesterday" for Brazil
            if (now.getUTCHours() < 3) {
                d.setUTCDate(d.getUTCDate() - 1);
            }
            return d;
        }
        
        if (period === 'today') {
            const today = getBrazilMidnight(now);
            dateFilter = `AND sent_at >= '${today.toISOString()}'`;
            dateFilterSched = `AND dispatched_at >= '${today.toISOString()}'`;
        } else if (period === 'yesterday') {
            const today = getBrazilMidnight(now);
            const yesterday = new Date(today);
            yesterday.setUTCDate(yesterday.getUTCDate() - 1);
            dateFilter = `AND sent_at >= '${yesterday.toISOString()}' AND sent_at < '${today.toISOString()}'`;
            dateFilterSched = `AND dispatched_at >= '${yesterday.toISOString()}' AND dispatched_at < '${today.toISOString()}'`;
        } else if (period === '7d') {
            const d = getBrazilMidnight(now);
            d.setUTCDate(d.getUTCDate() - 7);
            dateFilter = `AND sent_at >= '${d.toISOString()}'`;
            dateFilterSched = `AND dispatched_at >= '${d.toISOString()}'`;
        } else if (period === '15d') {
            const d = getBrazilMidnight(now);
            d.setUTCDate(d.getUTCDate() - 15);
            dateFilter = `AND sent_at >= '${d.toISOString()}'`;
            dateFilterSched = `AND dispatched_at >= '${d.toISOString()}'`;
        } else if (period === '30d') {
            const d = getBrazilMidnight(now);
            d.setUTCDate(d.getUTCDate() - 30);
            dateFilter = `AND sent_at >= '${d.toISOString()}'`;
            dateFilterSched = `AND dispatched_at >= '${d.toISOString()}'`;
        }
        // 'all' = no filter
        
        // Emails sent in period
        const sentResult = await pool.queryRetry(`
            SELECT category, language, COUNT(*) as count
            FROM email_dispatch_log
            WHERE status = 'sent' ${dateFilter}
            GROUP BY category, language
        `);
        
        // Emails scheduled in period
        const scheduledResult = await pool.queryRetry(`
            SELECT category, language, COUNT(*) as count
            FROM email_dispatch_log
            WHERE status = 'scheduled' ${dateFilterSched}
            GROUP BY category, language
        `);

        const remaining = { en: 0, es: 0 };
        const total = { en: 0, es: 0 };
        
        // Email tracking stats for period (using Brazil timezone)
        let trackingFilter = '';
        if (period === 'today') {
            const today = getBrazilMidnight(now);
            trackingFilter = `WHERE created_at >= '${today.toISOString()}'`;
        } else if (period === 'yesterday') {
            const today = getBrazilMidnight(now);
            const yesterday = new Date(today);
            yesterday.setUTCDate(yesterday.getUTCDate() - 1);
            trackingFilter = `WHERE created_at >= '${yesterday.toISOString()}' AND created_at < '${today.toISOString()}'`;
        } else if (period === '7d') {
            const d = getBrazilMidnight(now);
            d.setUTCDate(d.getUTCDate() - 7);
            trackingFilter = `WHERE created_at >= '${d.toISOString()}'`;
        } else if (period === '15d') {
            const d = getBrazilMidnight(now);
            d.setUTCDate(d.getUTCDate() - 15);
            trackingFilter = `WHERE created_at >= '${d.toISOString()}'`;
        } else if (period === '30d') {
            const d = getBrazilMidnight(now);
            d.setUTCDate(d.getUTCDate() - 30);
            trackingFilter = `WHERE created_at >= '${d.toISOString()}'`;
        }
        
        const trackingResult = await pool.queryRetry(`
            SELECT 
                COUNT(*) FILTER (WHERE event_type = 'open') as opens,
                COUNT(*) FILTER (WHERE event_type = 'click') as clicks,
                COUNT(DISTINCT track_id) FILTER (WHERE event_type = 'open') as unique_opens,
                COUNT(DISTINCT track_id) FILTER (WHERE event_type = 'click') as unique_clicks
            FROM email_tracking_events
            ${trackingFilter}
        `);
        
        // Build response
        const sent = { en: {}, es: {} };
        const scheduled = { en: {}, es: {} };
        let totalSent = 0, totalScheduled = 0;
        
        sentResult.rows.forEach(r => {
            if (sent[r.language]) {
                sent[r.language][r.category] = parseInt(r.count);
                totalSent += parseInt(r.count);
            }
        });
        
        scheduledResult.rows.forEach(r => {
            if (scheduled[r.language]) {
                scheduled[r.language][r.category] = parseInt(r.count);
                totalScheduled += parseInt(r.count);
            }
        });
        
        const tracking = trackingResult.rows[0] || {};
        
        // Sales/conversions in period (using Brazil timezone)
        let salesFilter = '';
        if (period === 'today') {
            const today = getBrazilMidnight(now);
            salesFilter = `AND created_at >= '${today.toISOString()}'`;
        } else if (period === 'yesterday') {
            const today = getBrazilMidnight(now);
            const yesterday = new Date(today);
            yesterday.setUTCDate(yesterday.getUTCDate() - 1);
            salesFilter = `AND created_at >= '${yesterday.toISOString()}' AND created_at < '${today.toISOString()}'`;
        } else if (period === '7d') {
            const d = getBrazilMidnight(now);
            d.setUTCDate(d.getUTCDate() - 7);
            salesFilter = `AND created_at >= '${d.toISOString()}'`;
        } else if (period === '15d') {
            const d = getBrazilMidnight(now);
            d.setUTCDate(d.getUTCDate() - 15);
            salesFilter = `AND created_at >= '${d.toISOString()}'`;
        } else if (period === '30d') {
            const d = getBrazilMidnight(now);
            d.setUTCDate(d.getUTCDate() - 30);
            salesFilter = `AND created_at >= '${d.toISOString()}'`;
        }
        
        // Sales ONLY from email dispatches (via UTM tracking or email match)
        const salesResult = await pool.queryRetry(`
            SELECT 
                t.funnel_language as language,
                COUNT(*) as count,
                SUM(CAST(NULLIF(t.value, '') AS DECIMAL(10,2))) as revenue
            FROM transactions t
            WHERE t.status = 'approved' ${salesFilter}
            AND (
                COALESCE(t.raw_data->'venda'->>'utm_source','') LIKE '%email%'
                OR COALESCE(t.raw_data->'venda'->>'utm_medium','') = 'email'
                OR COALESCE(t.raw_data->'venda'->>'utm_campaign','') LIKE '%blast%'
                OR COALESCE(t.raw_data->'metadata'->>'utm_source','') LIKE '%email%'
            )
            GROUP BY t.funnel_language
        `);
        
        const sales = { en: 0, es: 0, total: 0 };
        const revenue = { en: 0, es: 0, total: 0 };
        salesResult.rows.forEach(r => {
            const lang = r.language || 'en';
            if (sales[lang] !== undefined) {
                sales[lang] = parseInt(r.count) || 0;
                revenue[lang] = parseFloat(r.revenue) || 0;
                sales.total += sales[lang];
                revenue.total += revenue[lang];
            }
        });

        // Atribuição por CONTATO: a UTM do e-mail quase sempre morre no caminho
        // (o funil não sobrescreve utm_source pago, de propósito), então a conta
        // por UTM enxerga só uma fração. Aqui cruzamos o comprador com quem
        // recebeu e-mail nos dias anteriores à compra — mede influência, não
        // último clique, e por isso vem em campo separado.
        const influenceDays = Math.min(Math.max(parseInt(req.query.influenceDays, 10) || 7, 1), 30);
        const influenced = { en: 0, es: 0, total: 0 };
        const influencedRevenue = { en: 0, es: 0, total: 0 };
        try {
            const infResult = await pool.queryRetry(`
                SELECT
                    t.funnel_language as language,
                    COUNT(*) as count,
                    SUM(CAST(NULLIF(t.value, '') AS DECIMAL(10,2))) as revenue
                FROM transactions t
                WHERE t.status = 'approved' ${salesFilter}
                AND EXISTS (
                    SELECT 1 FROM email_dispatch_log d
                    WHERE LOWER(d.email) = LOWER(t.email)
                      AND d.status = 'sent'
                      AND d.sent_at < t.created_at
                      AND d.sent_at > t.created_at - ($1 || ' days')::interval
                )
                GROUP BY t.funnel_language
            `, [String(influenceDays)]);
            infResult.rows.forEach(r => {
                const lang = r.language || 'en';
                if (influenced[lang] !== undefined) {
                    influenced[lang] = parseInt(r.count) || 0;
                    influencedRevenue[lang] = parseFloat(r.revenue) || 0;
                    influenced.total += influenced[lang];
                    influencedRevenue.total += influencedRevenue[lang];
                }
            });
        } catch (e) {
            console.error('[dispatch-metrics] atribuição por contato falhou:', e.message);
        }
        
        res.json({
            success: true,
            period,
            sent: { en: sent.en, es: sent.es, total: totalSent },
            scheduled: { en: scheduled.en, es: scheduled.es, total: totalScheduled },
            remaining: { en: remaining.en, es: remaining.es, total: remaining.en + remaining.es },
            totalLeads: { en: total.en, es: total.es, total: total.en + total.es },
            tracking: {
                opens: parseInt(tracking.opens) || 0,
                clicks: parseInt(tracking.clicks) || 0,
                uniqueOpens: parseInt(tracking.unique_opens) || 0,
                uniqueClicks: parseInt(tracking.unique_clicks) || 0
            },
            sales: sales,
            revenue: revenue,
            influencedSales: influenced,
            influencedRevenue: influencedRevenue,
            influenceWindowDays: influenceDays
        });
    } catch (error) {
        console.error('Error getting metrics:', error);
        res.status(500).json({ error: error.message });
    }
});

// ==================== SCHEDULED EMAILS ====================

// POST /api/admin/dispatch/process-scheduled - Process due scheduled emails
router.post('/api/admin/dispatch/process-scheduled', authenticateToken, async (req, res) => {
    try {
        const result = await dispatchService.processScheduledEmails();
        res.json({ success: true, ...result });
    } catch (error) {
        console.error('Error processing scheduled emails:', error);
        res.status(500).json({ error: error.message });
    }
});

// ==================== TEST EMAIL ====================

// POST /api/admin/dispatch/test - Send test emails to a specific email address
router.post('/api/admin/dispatch/test', authenticateToken, async (req, res) => {
    try {
        const { email, category, language, emailNumbers } = req.body;

        if (!email || !category || !language) {
            return res.status(400).json({ error: 'email, category and language are required' });
        }

        const validCategories = ['checkout_abandon', 'sale_cancelled', 'funnel_abandon'];
        if (!validCategories.includes(category)) {
            return res.status(400).json({ error: `Invalid category. Must be one of: ${validCategories.join(', ')}` });
        }

        const validLanguages = ['en', 'es', 'pt', 'fr'];
        if (!validLanguages.includes(language)) {
            return res.status(400).json({ error: 'Invalid language. Must be en, es, pt or fr' });
        }

        const nums = emailNumbers || [1, 2, 3, 4];
        const result = await dispatchService.sendTestEmails(email, category, language, nums);
        res.json({ success: true, ...result });
    } catch (error) {
        console.error('Error sending test emails:', error);
        res.status(500).json({ error: error.message });
    }
});

// ==================== RE-DISPATCH ====================

// GET /api/admin/dispatch/redispatch-counts - Count leads eligible for re-dispatch
router.get('/api/admin/dispatch/redispatch-counts', authenticateToken, async (req, res) => {
    try {
        const minDays = parseInt(req.query.days) || 30;
        const counts = await dispatchService.getRedispatchCounts(minDays);
        res.json({ success: true, minDaysAgo: minDays, counts });
    } catch (error) {
        console.error('Error getting redispatch counts:', error);
        res.status(500).json({ error: error.message });
    }
});

// POST /api/admin/dispatch/redispatch - Prepare leads for re-dispatch (clears old logs, then start normal dispatch)
router.post('/api/admin/dispatch/redispatch', authenticateToken, async (req, res) => {
    try {
        const { category, language, minDaysAgo = 30, batchSize = 500 } = req.body;

        if (!category || !language) {
            return res.status(400).json({ error: 'category and language are required' });
        }

        const validCategories = ['checkout_abandon', 'sale_cancelled', 'funnel_abandon'];
        if (!validCategories.includes(category)) {
            return res.status(400).json({ error: `Invalid category. Must be one of: ${validCategories.join(', ')}` });
        }

        // Step 1: Clear old dispatch logs to make leads eligible again
        const prepResult = await dispatchService.prepareRedispatch(category, language, minDaysAgo);
        console.log(`🔄 Re-dispatch prepared: cleared ${prepResult.cleared} old logs for ${category}/${language}`);

        // Step 2: Start normal batch dispatch (will now pick up the re-eligible leads)
        const result = await dispatchService.startBatchDispatch(category, language, batchSize);
        res.json({ success: true, logsCleared: prepResult.cleared, ...result });
    } catch (error) {
        console.error('Error in redispatch:', error);
        res.status(500).json({ error: error.message });
    }
});

// ==================== AUTO-DISPATCH ALL ====================

// POST /api/admin/dispatch/auto - Run auto-dispatch for all categories/languages
router.post('/api/admin/dispatch/auto', authenticateToken, async (req, res) => {
    try {
        const status = dispatchService.getDispatchStatus();
        if (status.running) {
            return res.json({ success: false, message: 'A dispatch is already running', status });
        }

        res.json({ success: true, message: 'Auto-dispatch started in background' });

        dispatchService.autoDispatchAll().catch(err => {
            console.error('Auto-dispatch error:', err.message);
        });
    } catch (error) {
        console.error('Error starting auto-dispatch:', error);
        res.status(500).json({ error: error.message });
    }
});

// ==================== REDISPATCH ALL ====================

// POST /api/admin/dispatch/redispatch-all - Redispatch ALL leads (clears old logs, re-sends to everyone)
router.post('/api/admin/dispatch/redispatch-all', authenticateToken, async (req, res) => {
    try {
        const { minDaysAgo = 1 } = req.body;
        const result = await dispatchService.redispatchAllLeads(minDaysAgo);
        res.json(result);
    } catch (error) {
        console.error('Error starting full redispatch:', error);
        res.status(500).json({ error: error.message });
    }
});

// GET /api/admin/dispatch/redispatch-progress - Monitor redispatch progress
router.get('/api/admin/dispatch/redispatch-progress', authenticateToken, async (req, res) => {
    try {
        const progress = dispatchService.getRedispatchProgress();
        res.json({ success: true, ...progress });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ==================== CLEANUP ====================

// POST /api/admin/dispatch/cleanup - Run cleanup of completed contacts
router.post('/api/admin/dispatch/cleanup', authenticateToken, async (req, res) => {
    try {
        const result = await dispatchService.cleanupCompletedContacts();
        res.json({ success: true, ...result });
    } catch (error) {
        console.error('Error running cleanup:', error);
        res.status(500).json({ error: error.message });
    }
});

// ==================== CANCEL FUNNEL FOR SPECIFIC CONTACT ====================

// POST /api/admin/dispatch/cancel-funnel - Cancel email funnel for a specific contact
router.post('/api/admin/dispatch/cancel-funnel', authenticateToken, async (req, res) => {
    try {
        const { email, reason } = req.body;

        if (!email) {
            return res.status(400).json({ error: 'email is required' });
        }

        const result = await dispatchService.cancelEmailFunnel(email, reason || 'admin_manual');
        res.json({ success: true, ...result });
    } catch (error) {
        console.error('Error cancelling funnel:', error);
        res.status(500).json({ error: error.message });
    }
});

// ==================== PURGE AC CONTACTS ====================

// Purge status (background job)
let purgeStatus = {
    running: false,
    totalDeleted: 0,
    totalFound: 0,
    listsProcessed: 0,
    totalLists: 0,
    currentList: null,
    startedAt: null,
    lastUpdate: null,
    lists: {}
};

// GET /api/admin/dispatch/purge-status - Check purge progress
router.get('/api/admin/dispatch/purge-status', authenticateToken, (req, res) => {
    res.json({ success: true, ...purgeStatus });
});

// POST /api/admin/dispatch/purge-ac - Delete all contacts from ALL AC lists (uses v1 API to find all lists)
router.post('/api/admin/dispatch/purge-ac', authenticateToken, async (req, res) => {
    try {
        const { confirm } = req.body;
        if (confirm !== 'PURGE_AC') {
            return res.json({
                warning: 'This will DELETE contacts from ALL ActiveCampaign lists to free plan slots.',
                instruction: 'Send { "confirm": "PURGE_AC" } to proceed'
            });
        }

        const acService = require('../services/activecampaign');
        if (!acService.isConfigured()) {
            return res.status(400).json({ error: 'ActiveCampaign not configured' });
        }

        if (purgeStatus.running) {
            return res.json({ 
                success: false, 
                message: 'Purge already running', 
                ...purgeStatus 
            });
        }

        // Step 1: Get ALL lists via v1 API (returns legacy lists too)
        const listsData = await acService.apiV1Request('list_list', {
            ids: 'all',
            full: '0'
        });

        if (!listsData || listsData.result_code === 0) {
            return res.status(500).json({ error: 'Failed to fetch lists from AC v1 API' });
        }

        // v1 API returns lists as numbered keys (0, 1, 2, ...) plus metadata
        const allLists = [];
        for (const key of Object.keys(listsData)) {
            if (!isNaN(key) && listsData[key] && listsData[key].id) {
                const list = listsData[key];
                const subscriberCount = parseInt(list.subscriber_count || list.cnt || 0);
                allLists.push({
                    id: list.id,
                    name: list.name,
                    subscribers: subscriberCount
                });
            }
        }

        // Exclude "comprou" lists and test lists - they have their own automations
        // Also skip lists with 0 active subscribers (no point querying them)
        const EXCLUDED_PATTERNS = ['comprou', 'pedro dev'];
        const listsWithContacts = allLists.filter(l => {
            const lower = l.name.toLowerCase();
            if (EXCLUDED_PATTERNS.some(p => lower.includes(p))) return false;
            return l.subscribers > 0;
        });
        const totalContacts = listsWithContacts.reduce((sum, l) => sum + l.subscribers, 0);

        console.log(`🗑️ AC Purge: Found ${allLists.length} total lists, ${listsWithContacts.length} with contacts (~${totalContacts} total)`);

        // Initialize purge status
        purgeStatus = {
            running: true,
            totalDeleted: 0,
            totalFound: totalContacts,
            listsProcessed: 0,
            totalLists: listsWithContacts.length,
            currentList: null,
            startedAt: new Date().toISOString(),
            lastUpdate: new Date().toISOString(),
            lists: {}
        };

        // Respond immediately, run purge in background
        res.json({ 
            success: true, 
            message: `Purge started: ${listsWithContacts.length} lists with ~${totalContacts} contacts`,
            allLists: allLists.map(l => ({ name: l.name, subscribers: l.subscribers })),
            listsWithContacts: listsWithContacts.map(l => ({ name: l.name, subscribers: l.subscribers }))
        });

        // Run purge in background
        runPurge(acService, listsWithContacts).catch(err => {
            console.error('Purge error:', err);
            purgeStatus.running = false;
            purgeStatus.error = err.message;
        });

    } catch (error) {
        console.error('Error starting AC purge:', error);
        res.status(500).json({ error: error.message });
    }
});

async function runPurge(acService, lists) {
    try {
        let totalCleared = 0;

        for (let i = 0; i < lists.length; i++) {
            const list = lists[i];
            purgeStatus.currentList = list.name;
            purgeStatus.listsProcessed = i;
            purgeStatus.lastUpdate = new Date().toISOString();

            console.log(`🗑️ Clearing list "${list.name}" (id=${list.id}, ~${list.subscribers})...`);

            try {
                // Step 1: DELETE the list entirely
                const delResult = await acService.apiRequest('DELETE', `lists/${list.id}`);
                console.log(`🗑️ Deleted list "${list.name}" (id=${list.id})`);

                // Step 2: RECREATE it with the same name
                const createResult = await acService.apiRequest('POST', 'lists', {
                    list: {
                        name: list.name,
                        stringid: list.name.toLowerCase().replace(/[^a-z0-9]/g, '-'),
                        sender_url: 'https://xaimonitor.com',
                        sender_reminder: 'Email recovery list managed by Whats Spy system.'
                    }
                });

                const newId = createResult?.list?.id;
                console.log(`✅ Recreated list "${list.name}" (new id=${newId})`);

                purgeStatus.lists[list.name] = { 
                    oldId: list.id, 
                    newId: newId, 
                    cleared: list.subscribers,
                    status: 'recreated'
                };
                totalCleared += list.subscribers;
                purgeStatus.totalDeleted = totalCleared;
            } catch (err) {
                console.error(`❌ Error clearing list "${list.name}":`, err.message);
                purgeStatus.lists[list.name] = { error: err.message };
            }

            await new Promise(r => setTimeout(r, 500));
            purgeStatus.lastUpdate = new Date().toISOString();
        }

        purgeStatus.listsProcessed = lists.length;
        purgeStatus.currentList = null;
        purgeStatus.totalDeleted = totalCleared;

        // Invalidate the list ID cache so getOrCreateList picks up new IDs
        try {
            acService.invalidateCache();
        } catch (e) {}

        console.log(`✅ AC Purge complete: cleared ${totalCleared} contacts from ${lists.length} lists (delete + recreate)`);
    } catch (error) {
        console.error('Purge error:', error);
        purgeStatus.error = error.message;
    } finally {
        purgeStatus.running = false;
        purgeStatus.lastUpdate = new Date().toISOString();
    }
}

// ==================== RESTORE COMPROU SPY CONTACTS ====================

let restoreStatus = { running: false, restored: 0, total: 0, errors: [] };

router.get('/api/admin/dispatch/restore-status', authenticateToken, (req, res) => {
    res.json({ success: true, ...restoreStatus });
});

router.post('/api/admin/dispatch/restore-comprou', authenticateToken, async (req, res) => {
    try {
        const { confirm } = req.body;
        if (confirm !== 'RESTORE') {
            return res.json({
                warning: 'This will re-add approved buyers to "comprou spy" lists in ActiveCampaign.',
                instruction: 'Send { "confirm": "RESTORE" } to proceed'
            });
        }

        const acService = require('../services/activecampaign');
        const pool = require('../database');

        if (!acService.isConfigured()) {
            return res.status(400).json({ error: 'ActiveCampaign not configured' });
        }

        if (restoreStatus.running) {
            return res.json({ success: false, message: 'Restore already running', ...restoreStatus });
        }

        // List name mapping by language
        const LIST_NAMES = {
            en: 'comprou spy ingles',
            es: 'comprou spy espanhol',
            fr: 'Comprou Spy Frances',
            it: 'Comprou spy italiano'
        };

        // Get approved buyers from DB
        const buyers = await pool.queryRetry(`
            SELECT DISTINCT ON (t.email) t.email, t.name, t.phone, t.funnel_language
            FROM transactions t
            WHERE t.status = 'approved'
            AND t.email IS NOT NULL AND t.email != ''
            ORDER BY t.email, t.created_at DESC
        `);

        restoreStatus = { running: true, restored: 0, total: buyers.rows.length, errors: [] };

        res.json({
            success: true,
            message: `Restore started: ${buyers.rows.length} approved buyers to re-add`,
            buyersByLanguage: {
                en: buyers.rows.filter(b => b.funnel_language === 'en').length,
                es: buyers.rows.filter(b => b.funnel_language === 'es').length,
                fr: buyers.rows.filter(b => b.funnel_language === 'fr').length,
                it: buyers.rows.filter(b => b.funnel_language === 'it').length,
                other: buyers.rows.filter(b => !['en','es','fr','it'].includes(b.funnel_language)).length
            }
        });

        // Run restore in background
        (async () => {
            try {
                for (const buyer of buyers.rows) {
                    try {
                        const lang = buyer.funnel_language || 'en';
                        const listName = LIST_NAMES[lang] || LIST_NAMES.en;

                        const contactId = await acService.syncContact(buyer.email, buyer.name, buyer.phone);
                        if (!contactId) {
                            restoreStatus.errors.push(`${buyer.email}: failed to sync`);
                            continue;
                        }

                        const listId = await acService.getOrCreateList(listName);
                        if (listId) {
                            await acService.subscribeToList(contactId, listId);
                        }

                        restoreStatus.restored++;
                    } catch (err) {
                        if (restoreStatus.errors.length < 20) {
                            restoreStatus.errors.push(`${buyer.email}: ${err.message}`);
                        }
                    }
                    await new Promise(r => setTimeout(r, 200));
                }
                console.log(`✅ Restore complete: ${restoreStatus.restored}/${buyers.rows.length} buyers restored`);
            } catch (err) {
                console.error('Restore error:', err);
                restoreStatus.errors.push(err.message);
            } finally {
                restoreStatus.running = false;
            }
        })();

    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ==================== DEBUG: Test contact_list API ====================
router.get('/api/admin/dispatch/debug-lists', authenticateToken, async (req, res) => {
    try {
        const acService = require('../services/activecampaign');
        
        // Get all lists via v1
        const listsData = await acService.apiV1Request('list_list', { ids: 'all', full: '0' });
        const firstListWithContacts = Object.keys(listsData)
            .filter(k => !isNaN(k) && listsData[k] && parseInt(listsData[k].subscriber_count || 0) > 0)
            .map(k => listsData[k])[0];
        
        if (!firstListWithContacts) {
            return res.json({ error: 'No lists with contacts found' });
        }

        const listId = firstListWithContacts.id;
        const listName = firstListWithContacts.name;
        const subs = firstListWithContacts.subscriber_count;

        // Try v3 with different status values
        const v3_default = await acService.apiRequest('GET', `contacts?listid=${listId}&limit=5`);
        const v3_minus1 = await acService.apiRequest('GET', `contacts?listid=${listId}&limit=5&status=-1`);
        const v3_status1 = await acService.apiRequest('GET', `contacts?listid=${listId}&limit=5&status=1`);
        const v3_status2 = await acService.apiRequest('GET', `contacts?listid=${listId}&limit=5&status=2`);
        
        // Try v3 contactLists endpoint
        const v3_contactLists = await acService.apiRequest('GET', `contactLists?filters[listid]=${listId}&limit=5`);
        
        // Try v1 with different param formats
        const v1_a = await acService.apiV1Request('contact_list', {
            'filters[listid]': listId, page: 1, full: '0'
        });
        
        const countV1 = (data) => {
            if (!data) return 0;
            return Object.keys(data).filter(k => !isNaN(k) && data[k] && data[k].id).length;
        };

        res.json({
            testList: { id: listId, name: listName, subscribers: subs },
            v3_default: { count: v3_default?.contacts?.length || 0, total: v3_default?.meta?.total, status: v3_default?.meta?.page_input?.status },
            v3_minus1: { count: v3_minus1?.contacts?.length || 0, total: v3_minus1?.meta?.total, status: v3_minus1?.meta?.page_input?.status },
            v3_status1: { count: v3_status1?.contacts?.length || 0, total: v3_status1?.meta?.total },
            v3_status2: { count: v3_status2?.contacts?.length || 0, total: v3_status2?.meta?.total },
            v3_contactLists: { count: v3_contactLists?.contactLists?.length || 0, sample: (v3_contactLists?.contactLists || []).slice(0, 2) },
            v1_a: { count: countV1(v1_a), result_code: v1_a?.result_code, result_message: v1_a?.result_message }
        });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ==================== FULL RESET ====================

// POST /api/admin/dispatch/reset - Reset all dispatch data and metrics to start fresh
router.post('/api/admin/dispatch/reset', authenticateToken, async (req, res) => {
    try {
        const { confirm } = req.body;
        if (confirm !== 'RESET_ALL') {
            return res.status(400).json({ 
                error: 'Safety check: send { "confirm": "RESET_ALL" } to proceed',
                warning: 'This will delete ALL dispatch logs, tracking events, and scheduled emails'
            });
        }

        const pool = require('../database');
        const results = {};

        // 1. Truncate email_dispatch_log (all sent/scheduled/error records)
        try {
            const r1 = await pool.queryRetry('DELETE FROM email_dispatch_log');
            results.dispatch_log = { deleted: r1.rowCount };
        } catch (e) {
            results.dispatch_log = { error: e.message };
        }

        // 2. Truncate email_tracking_events
        try {
            const r2 = await pool.queryRetry('DELETE FROM email_tracking_events');
            results.tracking_events = { deleted: r2.rowCount };
        } catch (e) {
            results.tracking_events = { error: e.message };
        }

        // 3. Truncate email_tracking
        try {
            const r3 = await pool.queryRetry('DELETE FROM email_tracking');
            results.tracking = { deleted: r3.rowCount };
        } catch (e) {
            results.tracking = { error: e.message };
        }

        // 4. Reset recovery_contacts
        try {
            const r4 = await pool.queryRetry('DELETE FROM recovery_contacts');
            results.recovery_contacts = { deleted: r4.rowCount };
        } catch (e) {
            results.recovery_contacts = { error: e.message };
        }

        console.log('🔄 FULL RESET completed:', JSON.stringify(results));
        res.json({ 
            success: true, 
            message: 'All dispatch data and metrics have been reset',
            results 
        });
    } catch (error) {
        console.error('Error resetting dispatch:', error);
        res.status(500).json({ error: error.message });
    }
});

module.exports = router;
