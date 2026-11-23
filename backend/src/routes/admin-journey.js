'use strict';

/**
 * Painel JORNADA — trajetória completa do lead, da 1ª etapa do funil até a
 * venda (e upsells), costurando as tabelas que hoje vivem separadas:
 *
 *   funnel_events (visitor_id)  →  leads (visitor_id ↔ email)
 *     →  checkout_email_pairs (email original ↔ email lookalike do checkout)
 *     →  checkout_sessions (email / visitor_id)  →  transactions (email / vid)
 *     →  email_tracking(+events)
 *
 * Endpoints (admin):
 *   GET /api/admin/journey/funnel   escada completa + checkout + upsells + segmentos
 *   GET /api/admin/journey/hourly   por hora (entrada / CTA / checkout / vendas)
 *   GET /api/admin/journey/leaks    onde estamos perdendo (ranking de vazamentos)
 *   GET /api/admin/journey/lead     timeline de UM lead (email ou visitor_id)
 *   GET /api/admin/journey/leads    lista de leads num bucket de perda (p/ recuperação)
 */

const express = require('express');
const router = express.Router();
const pool = require('../database');
const { authenticateToken } = require('../middleware');

function requireSlugOrAdmin(req, res, next) {
    if (req.user && (req.user.role === 'admin' || req.user.role === 'slug_manager')) return next();
    return res.status(403).json({ error: 'Acesso negado' });
}

// ─── Definição dos funis ────────────────────────────────────────────────
const TIER1 = ['US', 'CA', 'GB', 'AU', 'NZ', 'IE'];
const TIER3 = ['IN', 'ID', 'PH', 'PK', 'BD', 'NG', 'EG', 'NP', 'LK', 'KE', 'GH', 'DZ', 'MA', 'UZ', 'TJ', 'VN'];

const FUNNELS = {
    insta: {
        label: 'Instagram · kidshield.online',
        hostRx: '(kidshield\\.online|en\\.instatrack\\.online)',
        // Dois trackers coexistem no kidshield: v_* (quiz) e insta_* (entrada/oferta/
        // vendas). 'entrada' dispara nos dois → contamos só insta_* pra não dobrar.
        entradaNs: 'insta\\_%',
        steps: [
            ['entrada', 'Landing'],
            ['quiz_descobrir', 'Quiz 1'],
            ['quiz_invisivel', 'Quiz 2'],
            ['alvo', 'Digitou @alvo'],
            ['confirmacao', 'Confirmação'],
            ['oferta', 'CTA (oferta)'],
        ],
        checkout: {
            // Dois produtos de front coexistem: /aff usa o novo (6249a504…) e o
            // funil do produtor segue no antigo (9b224c54…). Sessões dos dois
            // contam aqui.
            front: ['6249a504-b77c-4884-8b55-bb4a31a77c16', '9b224c54-d64f-411a-930a-c607628d5de1'],
            recovery: ['a4618297-ea86-48a2-8a42-abc8a6729d19'],
        },
        upsells: [
            ['up1', '%Message Vault%'], ['up2', '%360%'], ['up3', '%VIP%'],
            ['up4', '%Invisib%'], ['up5', '%Live%'], ['up6', '%Multi%'], ['up7', '%Analyst%'],
        ],
    },
    zap: {
        label: 'WhatsApp · guardnest.online',
        hostRx: '(guardnest\\.online|en\\.zaptrack\\.online)',
        entradaNs: null,
        steps: [
            ['entrada', 'Landing'],
            ['gender_select', 'Escolheu gênero'],
            ['phone_submit', 'Digitou telefone'],
            ['analise', 'Análise'],
            ['conversas_view', 'Conversas'],
            ['oferta', 'CTA (oferta)'],
            ['checkout_click', 'Clicou comprar'],
        ],
        checkout: {
            // Dois produtos de front coexistem: /aff usa o novo (96b2acbc…) e o
            // funil do produtor segue no antigo (d62ab072…). Sessões dos dois
            // contam aqui.
            front: ['96b2acbc-083a-4871-9595-d5cb59303ae0', 'd62ab072-3216-411d-b067-3cd3dd301078'],
            recovery: ['5fe0b9b8-98d9-4d76-94c6-44502419724c'],
        },
        upsells: [
            ['up1', '%Message Vault%'], ['up2', '%360%'], ['up3', '%VIP%'],
            ['up4', '%Invisib%'], ['up5', '%Live%'], ['up6', '%Multi%'], ['up7', '%Analyst%'],
        ],
    },
};

const INAPP_RX = 'Instagram|FBAN|FBAV|FB_IAB|FBIOS|Messenger';
// Classificação de produto nas transactions (fonte de verdade das vendas)
const UPSELL_RX = 'Message Vault|360|VIP|Invisib|Live|Multi|Analyst|Cofre|Rastreador|Modo Invis|Acesso VIP|Licen|Room|Behavior|Instant Access';
const CREDIT_RX = 'cu[0-9]|Console|Cr[eé]dit|Recharge|MENTORIA';

// ─── Helpers de período/filtro ──────────────────────────────────────────
function brtDate(d) { return new Date(d.getTime() - 3 * 3600 * 1000).toISOString().slice(0, 10); }
function period(q) {
    const today = brtDate(new Date());
    let from, to;
    if (q.from && q.to) { from = String(q.from).slice(0, 10); to = String(q.to).slice(0, 10); }
    else { const days = Math.max(1, Math.min(60, parseInt(q.days, 10) || 1)); from = brtDate(new Date(Date.now() - (days - 1) * 86400000)); to = today; }
    // Limites UTC sargáveis (usam índice em created_at): dia BRT começa 03:00Z
    const fromUtc = new Date(from + 'T03:00:00.000Z');
    const toUtc = new Date(new Date(to + 'T03:00:00.000Z').getTime() + 86400000);
    return { from, to, fromUtc, toUtc };
}
function cfg(q) { return FUNNELS[q.funnel === 'zap' ? 'zap' : 'insta']; }
function tierList(t) { return t === 'tier1' ? TIER1 : t === 'tier3' ? TIER3 : null; }

// WHERE comum p/ funnel_events (sem país — a tabela não tem geo confiável)
function feWhere(c, p, q, params) {
    const w = [`fe.created_at >= $${params.push(p.fromUtc)} AND fe.created_at < $${params.push(p.toUtc)}`];
    // A coluna fe.funnel é NÃO confiável (páginas do insta gravam 'whatsapp-en');
    // o host da page_url é o discriminador correto.
    w.push(`fe.page_url ~* $${params.push(c.hostRx)}`);
    if (q.inapp === '1') w.push(`fe.user_agent ~* $${params.push(INAPP_RX)}`);
    if (q.inapp === '0') w.push(`NOT (fe.user_agent ~* $${params.push(INAPP_RX)})`);
    if (q.campaign) w.push(`split_part(fe.utm_campaign, '|', 1) = $${params.push(q.campaign)}`);
    return w.join(' AND ');
}
// WHERE comum p/ checkout_sessions
function csWhere(c, p, q, params, kind = 'front') {
    const ids = c.checkout[kind] || [];
    const w = [`cs.created_at >= $${params.push(p.fromUtc)} AND cs.created_at < $${params.push(p.toUtc)}`];
    w.push(`cs.page_url ILIKE '%paggins%'`);
    w.push(`(${ids.map((id) => `cs.page_url ILIKE $${params.push('%' + id + '%')}`).join(' OR ')})`);
    if (q.inapp === '1') w.push(`(cs.in_app_browser IS NOT NULL AND cs.in_app_browser <> '' AND cs.in_app_browser <> 'false')`);
    if (q.inapp === '0') w.push(`(cs.in_app_browser IS NULL OR cs.in_app_browser = '' OR cs.in_app_browser = 'false')`);
    if (q.campaign) w.push(`split_part(cs.utm_campaign, '|', 1) = $${params.push(q.campaign)}`);
    const tl = tierList(q.country);
    if (tl) w.push(`cs.ip_country = ANY($${params.push(tl)})`);
    else if (q.country && /^[A-Z]{2}$/i.test(q.country)) w.push(`cs.ip_country = $${params.push(q.country.toUpperCase())}`);
    return w.join(' AND ');
}
const OK = `(cs.sale_is_approved IS TRUE)`;

// ─── /funnel ────────────────────────────────────────────────────────────
router.get('/api/admin/journey/funnel', authenticateToken, requireSlugOrAdmin, async (req, res) => {
    try {
        const c = cfg(req.query), p = period(req.query), q = req.query;

        // 1) Etapas do funil (visitantes únicos por evento)
        const pf = []; const wf = feWhere(c, p, q, pf);
        const stepCols = c.steps.map(([ev], i) => {
            const ns = (ev === 'entrada' && c.entradaNs) ? ` AND fe.visitor_id LIKE $${pf.push(c.entradaNs)}` : '';
            return `COUNT(DISTINCT fe.visitor_id) FILTER (WHERE fe.event = $${pf.push(ev)}${ns}) AS s${i}`;
        }).join(',\n');
        const fr = await pool.query(`SELECT ${stepCols}, COUNT(DISTINCT fe.visitor_id) FILTER (WHERE fe.event='upsell_1_view') AS up1_view FROM funnel_events fe WHERE ${wf}`, pf);
        const steps = c.steps.map(([ev, label], i) => ({ key: ev, label, count: parseInt(fr.rows[0][`s${i}`], 10) || 0 }));

        // 2) Checkout (front)
        const pc = []; const wc = csWhere(c, p, q, pc, 'front');
        const cr = await pool.query(`
            SELECT COUNT(*) sess,
              COUNT(*) FILTER (WHERE cs.payment_attempts > 0) tentou,
              COUNT(*) FILTER (WHERE ${OK}) aprovou,
              COALESCE(SUM(cs.sale_tx_value::numeric) FILTER (WHERE ${OK}), 0) receita,
              COUNT(*) FILTER (WHERE cs.has_3ds) c3ds,
              COUNT(*) FILTER (WHERE cs.has_3ds AND ${OK}) c3ds_ok,
              COUNT(*) FILTER (WHERE cs.payment_attempts > 0 AND NOT ${OK} AND (cs.gateway_message ILIKE '%erro%' OR cs.decline_class IS NOT NULL)) gw_err,
              COUNT(*) FILTER (WHERE cs.payment_attempts = 0 AND COALESCE(cs.max_scroll_depth,0) < 30) saiu_cedo,
              COUNT(*) FILTER (WHERE cs.payment_attempts = 0 AND COALESCE(cs.max_scroll_depth,0) >= 30) viu_nao_tentou,
              ROUND(AVG(NULLIF(cs.charge_latency_ms,0))::numeric / 1000, 1) lat_s,
              ROUND(AVG(NULLIF(cs.ttfi_ms,0))::numeric / 1000, 1) ttfi_s,
              COUNT(*) FILTER (WHERE cs.ip_country = ANY($${pc.push(TIER1)})) tier1,
              COUNT(*) FILTER (WHERE cs.ip_country = ANY($${pc.length}) AND ${OK}) tier1_ok
            FROM checkout_sessions cs WHERE ${wc}`, pc);
        const ck = cr.rows[0];
        for (const k of Object.keys(ck)) ck[k] = typeof ck[k] === 'string' && /^[\d.]+$/.test(ck[k]) ? parseFloat(ck[k]) : ck[k];

        // 3) VENDAS (fonte de verdade = transactions). Funil da venda = visitor_id
        //    com eventos neste funil (56/58 têm vid) OU email visto no checkout
        //    deste funil. Upsells = transactions de produto-upsell desses compradores.
        const pv = []; const wv = feWhere(c, p, q, pv);
        const toPlus = new Date(p.toUtc.getTime() + 86400000);
        const buyersQ = await pool.query(`
            WITH vids AS (SELECT DISTINCT fe.visitor_id FROM funnel_events fe WHERE ${wv} AND fe.visitor_id IS NOT NULL),
                 ck AS (SELECT DISTINCT LOWER(cs.email) e FROM checkout_sessions cs WHERE ${csWhere(c, p, q, pv, 'front')} AND cs.email IS NOT NULL)
            SELECT DISTINCT LOWER(t.email) e, t.visitor_id v, t.value::numeric val, t.created_at
            FROM transactions t
            WHERE t.status='approved' AND t.created_at >= $${pv.push(p.fromUtc)} AND t.created_at < $${pv.push(p.toUtc)}
              AND t.product !~* $${pv.push(UPSELL_RX)} AND t.product !~* $${pv.push(CREDIT_RX)}
              AND (t.visitor_id IN (SELECT visitor_id FROM vids) OR LOWER(t.email) IN (SELECT e FROM ck))`, pv);
        const emails = [...new Set(buyersQ.rows.map((r) => r.e).filter(Boolean))];
        const bvids = [...new Set(buyersQ.rows.map((r) => r.v).filter(Boolean))];
        const sales = { front_count: buyersQ.rows.length, front_revenue: buyersQ.rows.reduce((a, r) => a + (parseFloat(r.val) || 0), 0) };
        let upsells = c.upsells.map(([k]) => ({ key: k, count: 0, revenue: 0 }));
        if (emails.length || bvids.length) {
            const pu = [emails, bvids, p.fromUtc, toPlus];
            const ucols = c.upsells.map(([k, like], i) => `COUNT(DISTINCT COALESCE(LOWER(t.email), t.visitor_id)) FILTER (WHERE t.product ILIKE $${pu.push(like)}) AS c${i}, COALESCE(SUM(t.value::numeric) FILTER (WHERE t.product ILIKE $${pu.length}),0) AS r${i}`).join(',');
            const ur = await pool.query(`SELECT ${ucols} FROM transactions t WHERE t.status='approved'
                AND (LOWER(t.email) = ANY($1) OR t.visitor_id = ANY($2)) AND t.created_at >= $3 AND t.created_at < $4`, pu);
            upsells = c.upsells.map(([k], i) => ({ key: k, count: parseInt(ur.rows[0][`c${i}`], 10) || 0, revenue: parseFloat(ur.rows[0][`r${i}`]) || 0 }));
        }

        // 4) Recovery (checkout 50%) no período
        const prc = []; const wrc = csWhere(c, p, q, prc, 'recovery');
        const rr = await pool.query(`SELECT COUNT(*) sess, COUNT(*) FILTER (WHERE cs.payment_attempts>0) tentou, COUNT(*) FILTER (WHERE ${OK}) aprovou, COALESCE(SUM(cs.sale_tx_value::numeric) FILTER (WHERE ${OK}),0) receita FROM checkout_sessions cs WHERE ${wrc}`, prc);

        // 5) Segmentos do checkout: país e campanha
        const ps = []; const ws = csWhere(c, p, q, ps, 'front');
        const seg = await pool.query(`
            SELECT 'country' dim, COALESCE(cs.ip_country,'?') k, COUNT(*) n, COUNT(*) FILTER (WHERE cs.payment_attempts>0) tentou, COUNT(*) FILTER (WHERE ${OK}) ok FROM checkout_sessions cs WHERE ${ws} GROUP BY 2
            UNION ALL
            SELECT 'campaign', COALESCE(NULLIF(split_part(cs.utm_campaign,'|',1),''),'(sem utm)'), COUNT(*), COUNT(*) FILTER (WHERE cs.payment_attempts>0), COUNT(*) FILTER (WHERE ${OK}) FROM checkout_sessions cs WHERE ${ws} GROUP BY 2
            UNION ALL
            SELECT 'inapp', CASE WHEN cs.in_app_browser IS NOT NULL AND cs.in_app_browser NOT IN ('','false') THEN 'in-app' ELSE 'browser' END, COUNT(*), COUNT(*) FILTER (WHERE cs.payment_attempts>0), COUNT(*) FILTER (WHERE ${OK}) FROM checkout_sessions cs WHERE ${ws} GROUP BY 2
            UNION ALL
            SELECT 'payment_method', COALESCE(cs.payment_method,'?'), COUNT(*), COUNT(*) FILTER (WHERE cs.payment_attempts>0), COUNT(*) FILTER (WHERE ${OK}) FROM checkout_sessions cs WHERE ${ws} AND cs.payment_attempts>0 GROUP BY 2
            ORDER BY 1, 3 DESC`, ps);
        const segments = {};
        for (const r of seg.rows) { (segments[r.dim] = segments[r.dim] || []).push({ key: r.k, sessions: +r.n, attempted: +r.tentou, approved: +r.ok }); }

        // 6) Campanhas disponíveis (p/ filtro) a partir do funil
        const pcamp = []; const wcamp = feWhere(c, p, { ...q, campaign: undefined }, pcamp);
        const camps = await pool.query(`SELECT split_part(fe.utm_campaign,'|',1) k, COUNT(DISTINCT fe.visitor_id) n FROM funnel_events fe WHERE ${wcamp} AND fe.event='entrada'${c.entradaNs ? ` AND fe.visitor_id LIKE $${pcamp.push(c.entradaNs)}` : ''} AND fe.utm_campaign IS NOT NULL AND fe.utm_campaign<>'' GROUP BY 1 ORDER BY n DESC LIMIT 30`, pcamp);

        res.json({
            success: true, funnel: c.label, period: p, filters: { inapp: q.inapp || null, country: q.country || null, campaign: q.campaign || null },
            steps,
            checkout: ck,
            sales,
            upsells,
            recovery: { sessions: +rr.rows[0].sess, attempted: +rr.rows[0].tentou, approved: +rr.rows[0].aprovou, revenue: parseFloat(rr.rows[0].receita) || 0 },
            segments,
            campaigns: camps.rows.map((r) => ({ key: r.k, visitors: +r.n })),
            up1_view_visitors: parseInt(fr.rows[0].up1_view, 10) || 0,
        });
    } catch (e) {
        console.error('[journey/funnel]', e);
        res.status(500).json({ success: false, error: e.message });
    }
});

// ─── /hourly ────────────────────────────────────────────────────────────
router.get('/api/admin/journey/hourly', authenticateToken, requireSlugOrAdmin, async (req, res) => {
    try {
        const c = cfg(req.query), p = period(req.query), q = req.query;
        const pf = []; const wf = feWhere(c, p, q, pf);
        const f = await pool.query(`SELECT to_char(fe.created_at AT TIME ZONE 'America/Sao_Paulo','YYYY-MM-DD HH24') h,
            COUNT(DISTINCT fe.visitor_id) FILTER (WHERE fe.event='entrada'${c.entradaNs ? ` AND fe.visitor_id LIKE $${pf.push(c.entradaNs)}` : ''}) entrada,
            COUNT(DISTINCT fe.visitor_id) FILTER (WHERE fe.event='oferta') cta
          FROM funnel_events fe WHERE ${wf} GROUP BY 1 ORDER BY 1`, pf);
        const pc = []; const wc = csWhere(c, p, q, pc, 'front');
        const k = await pool.query(`SELECT to_char(cs.created_at AT TIME ZONE 'America/Sao_Paulo','YYYY-MM-DD HH24') h,
            COUNT(*) sess, COUNT(*) FILTER (WHERE cs.payment_attempts>0) tentou, COUNT(*) FILTER (WHERE ${OK}) ok, COALESCE(SUM(cs.sale_tx_value::numeric) FILTER (WHERE ${OK}),0) rev
          FROM checkout_sessions cs WHERE ${wc} GROUP BY 1 ORDER BY 1`, pc);
        const map = {};
        for (const r of f.rows) map[r.h] = { h: r.h, entrada: +r.entrada, cta: +r.cta, sess: 0, tentou: 0, ok: 0, rev: 0 };
        for (const r of k.rows) { map[r.h] = map[r.h] || { h: r.h, entrada: 0, cta: 0 }; Object.assign(map[r.h], { sess: +r.sess, tentou: +r.tentou, ok: +r.ok, rev: parseFloat(r.rev) || 0 }); }
        res.json({ success: true, rows: Object.values(map).sort((a, b) => a.h.localeCompare(b.h)) });
    } catch (e) { console.error('[journey/hourly]', e); res.status(500).json({ success: false, error: e.message }); }
});

// ─── /leaks — ranking de onde perdemos ──────────────────────────────────
router.get('/api/admin/journey/leaks', authenticateToken, requireSlugOrAdmin, async (req, res) => {
    try {
        const c = cfg(req.query), p = period(req.query), q = req.query;
        const pc = []; const wc = csWhere(c, p, q, pc, 'front');
        const r = await pool.query(`
            SELECT
              COUNT(*) sess,
              COUNT(*) FILTER (WHERE cs.payment_attempts=0 AND COALESCE(cs.max_scroll_depth,0) < 30) saiu_cedo,
              COUNT(*) FILTER (WHERE cs.payment_attempts=0 AND COALESCE(cs.max_scroll_depth,0) >= 30) viu_nao_tentou,
              COUNT(*) FILTER (WHERE cs.payment_attempts>0 AND NOT ${OK} AND cs.has_3ds) falhou_3ds,
              COUNT(*) FILTER (WHERE cs.payment_attempts>0 AND NOT ${OK} AND NOT cs.has_3ds AND (cs.gateway_message IS NOT NULL OR cs.decline_class IS NOT NULL)) recusado_gateway,
              COUNT(*) FILTER (WHERE cs.payment_attempts>0 AND NOT ${OK} AND NOT cs.has_3ds AND cs.gateway_message IS NULL AND cs.decline_class IS NULL) tentou_sem_retorno,
              COUNT(*) FILTER (WHERE ${OK}) aprovou,
              COUNT(*) FILTER (WHERE cs.ip_country = ANY($${pc.push(TIER3)}) AND NOT ${OK}) tier3_sem_venda
            FROM checkout_sessions cs WHERE ${wc}`, pc);
        const x = r.rows[0]; for (const k of Object.keys(x)) x[k] = +x[k];
        const msgs = await pool.query(`SELECT COALESCE(cs.decline_class,'') cls, LEFT(COALESCE(cs.gateway_message,''),80) msg, COUNT(*) n FROM checkout_sessions cs WHERE ${csWhere(c, p, q, (pc.length = 0, pc), 'front')} AND cs.payment_attempts>0 AND NOT ${OK} AND (cs.gateway_message IS NOT NULL OR cs.decline_class IS NOT NULL) GROUP BY 1,2 ORDER BY n DESC LIMIT 8`, pc);
        res.json({ success: true, period: p, leaks: x, gateway_messages: msgs.rows.map((m) => ({ decline_class: m.cls, message: m.msg, n: +m.n })) });
    } catch (e) { console.error('[journey/leaks]', e); res.status(500).json({ success: false, error: e.message }); }
});

// ─── /leads — lista de leads num bucket (p/ recuperar) ──────────────────
router.get('/api/admin/journey/leads', authenticateToken, requireSlugOrAdmin, async (req, res) => {
    try {
        const c = cfg(req.query), p = period(req.query), q = req.query;
        const pc = []; const wc = csWhere(c, p, q, pc, 'front');
        const B = {
            viu_nao_tentou: `cs.payment_attempts=0 AND COALESCE(cs.max_scroll_depth,0) >= 30`,
            saiu_cedo: `cs.payment_attempts=0 AND COALESCE(cs.max_scroll_depth,0) < 30`,
            falhou_3ds: `cs.payment_attempts>0 AND NOT ${OK} AND cs.has_3ds`,
            recusado_gateway: `cs.payment_attempts>0 AND NOT ${OK} AND NOT cs.has_3ds AND (cs.gateway_message IS NOT NULL OR cs.decline_class IS NOT NULL)`,
            tentou_nao_pagou: `cs.payment_attempts>0 AND NOT ${OK}`,
            aprovou: OK,
        };
        const bucket = B[q.bucket] || B.tentou_nao_pagou;
        const r = await pool.query(`SELECT cs.session_id, cs.email, cs.ip_country, cs.payment_attempts, cs.has_3ds, cs.three_ds_status, cs.gateway_message, cs.decline_class, cs.payment_method, cs.in_app_browser, cs.utm_campaign,
              cs.created_at AT TIME ZONE 'America/Sao_Paulo' at_brt, cs.sale_is_approved, cs.sale_tx_value
            FROM checkout_sessions cs WHERE ${wc} AND (${bucket}) ORDER BY cs.created_at DESC LIMIT 200`, pc);
        res.json({ success: true, bucket: q.bucket || 'tentou_nao_pagou', count: r.rows.length, leads: r.rows });
    } catch (e) { console.error('[journey/leads]', e); res.status(500).json({ success: false, error: e.message }); }
});

// ─── /lead — timeline completa de um lead ───────────────────────────────
router.get('/api/admin/journey/lead', authenticateToken, requireSlugOrAdmin, async (req, res) => {
    try {
        const raw = String(req.query.q || '').trim().toLowerCase();
        if (!raw) return res.status(400).json({ success: false, error: 'q obrigatório (email ou visitor_id)' });

        const emails = new Set(), vids = new Set();
        if (raw.includes('@')) emails.add(raw); else vids.add(raw);

        // Expande identidades: leads, pares de email (lookalike), checkout_sessions
        for (let i = 0; i < 2; i++) {
            const em = [...emails], vd = [...vids];
            if (em.length) {
                const a = await pool.query(`SELECT LOWER(email) e, LOWER(email_checkout) ec, visitor_id v, visitor_id_canon vc FROM leads WHERE LOWER(email) = ANY($1) OR LOWER(email_checkout) = ANY($1)`, [em]);
                for (const r of a.rows) { if (r.e) emails.add(r.e); if (r.ec) emails.add(r.ec); if (r.v) vids.add(r.v); if (r.vc) vids.add(r.vc); }
                const b = await pool.query(`SELECT LOWER(email_original) eo, LOWER(email_checkout) ec FROM checkout_email_pairs WHERE LOWER(email_original) = ANY($1) OR LOWER(email_checkout) = ANY($1)`, [em]);
                for (const r of b.rows) { if (r.eo) emails.add(r.eo); if (r.ec) emails.add(r.ec); }
                const t = await pool.query(`SELECT DISTINCT visitor_id v FROM transactions WHERE LOWER(email) = ANY($1) AND visitor_id IS NOT NULL`, [em]);
                for (const r of t.rows) vids.add(r.v);
            }
            if (vd.length) {
                const a = await pool.query(`SELECT LOWER(email) e, LOWER(email_checkout) ec FROM leads WHERE visitor_id = ANY($1) OR visitor_id_canon = ANY($1)`, [vd]);
                for (const r of a.rows) { if (r.e) emails.add(r.e); if (r.ec) emails.add(r.ec); }
                const t = await pool.query(`SELECT DISTINCT LOWER(email) e FROM transactions WHERE visitor_id = ANY($1) AND email IS NOT NULL`, [vd]);
                for (const r of t.rows) emails.add(r.e);
            }
        }
        const em = [...emails], vd = [...vids];
        const tl = [];

        // Lead
        if (em.length || vd.length) {
            const l = await pool.query(`SELECT * FROM leads WHERE ${em.length ? 'LOWER(email) = ANY($1)' : 'FALSE'} ${vd.length ? `OR visitor_id = ANY($${em.length ? 2 : 1})` : ''} ORDER BY created_at LIMIT 5`, em.length && vd.length ? [em, vd] : em.length ? [em] : [vd]);
            for (const r of l.rows) tl.push({ ts: r.created_at, src: 'lead', type: 'lead_captured', title: 'Lead capturado', detail: { email: r.email, name: r.name, phone: r.whatsapp, target: r.target_phone, country: r.country_code, lang: r.funnel_language, utm_source: r.utm_source, utm_campaign: r.utm_campaign, visitor_id: r.visitor_id } });
        }
        // Funnel events
        if (vd.length) {
            const f = await pool.query(`SELECT event, page, page_url, step, funnel, user_agent, utm_source, utm_campaign, created_at FROM funnel_events WHERE visitor_id = ANY($1) ORDER BY created_at LIMIT 400`, [vd]);
            for (const r of f.rows) tl.push({ ts: r.created_at, src: 'funnel', type: r.event, title: r.event, detail: { page: r.page || r.page_url, funnel: r.funnel, inapp: /Instagram|FBAN|FBAV|FB_IAB/i.test(r.user_agent || ''), ua: (r.user_agent || '').slice(0, 90), utm_campaign: r.utm_campaign } });
        }
        // Checkout sessions (por email e, quando a coluna existir, por visitor_id)
        if (em.length || vd.length) {
            let cs;
            try {
                cs = await pool.query(`SELECT * FROM checkout_sessions WHERE ${em.length ? 'LOWER(email) = ANY($1)' : 'FALSE'} ${vd.length ? `OR visitor_id = ANY($${em.length ? 2 : 1})` : ''} ORDER BY created_at LIMIT 20`, em.length && vd.length ? [em, vd] : em.length ? [em] : [vd]);
            } catch (_) {
                cs = em.length ? await pool.query(`SELECT * FROM checkout_sessions WHERE LOWER(email) = ANY($1) ORDER BY created_at LIMIT 20`, [em]) : { rows: [] };
            }
            for (const r of cs.rows) {
                let filled = [];
                try { const fd = typeof r.form_data === 'string' ? JSON.parse(r.form_data) : (r.form_data || {}); filled = Object.keys(fd).filter((k) => fd[k] !== '' && fd[k] != null); } catch (_) {}
                const ckId = (String(r.page_url || '').match(/checkout\/([a-f0-9-]{8,})/) || [])[1] || '';
                tl.push({ ts: r.created_at, src: 'checkout', type: r.sale_is_approved ? 'checkout_approved' : r.payment_attempts > 0 ? 'checkout_attempt_failed' : filled.length ? 'checkout_filled_not_paid' : 'checkout_visited',
                    title: r.sale_is_approved ? 'Checkout: APROVADO' : r.payment_attempts > 0 ? 'Checkout: tentou e NÃO aprovou' : filled.length ? 'Checkout: preencheu e não pagou' : 'Checkout: visitou',
                    detail: { checkout: ckId.slice(0, 8), country: r.ip_country, method: r.payment_method, attempts: r.payment_attempts, filled, has_3ds: r.has_3ds, three_ds_status: r.three_ds_status, gateway_message: r.gateway_message, decline_class: r.decline_class, in_app: r.in_app_browser, scroll: r.max_scroll_depth, latency_s: r.charge_latency_ms ? Math.round(r.charge_latency_ms / 1000) : null, value: r.sale_tx_value, product: r.sale_tx_product, utm_campaign: r.utm_campaign } });
            }
        }
        // Transactions
        if (em.length || vd.length) {
            const t = await pool.query(`SELECT product, value, status, created_at, visitor_id FROM transactions WHERE ${em.length ? 'LOWER(email) = ANY($1)' : 'FALSE'} ${vd.length ? `OR visitor_id = ANY($${em.length ? 2 : 1})` : ''} ORDER BY created_at LIMIT 50`, em.length && vd.length ? [em, vd] : em.length ? [em] : [vd]);
            for (const r of t.rows) tl.push({ ts: r.created_at, src: 'sale', type: r.status === 'approved' ? 'sale_approved' : 'sale_' + (r.status || 'unknown'), title: (r.status === 'approved' ? '💰 Venda: ' : 'Pedido (' + r.status + '): ') + (r.product || ''), detail: { product: r.product, value: r.value, status: r.status } });
        }
        // CAPI
        if (em.length) {
            const cp = await pool.query(`SELECT product, value, pixel_id, capi_success, has_fbc, has_fbp, created_at FROM capi_purchase_logs WHERE LOWER(email) = ANY($1) ORDER BY created_at LIMIT 30`, [em]);
            for (const r of cp.rows) tl.push({ ts: r.created_at, src: 'capi', type: r.capi_success ? 'capi_sent' : 'capi_failed', title: (r.capi_success ? 'CAPI enviado' : 'CAPI FALHOU') + ' · ' + (r.product || ''), detail: { pixel: String(r.pixel_id || '').slice(-6), value: r.value, fbc: r.has_fbc, fbp: r.has_fbp } });
        }
        // E-mails
        if (em.length) {
            const e = await pool.query(`SELECT t.track_id, t.category, t.language, t.email_num, t.created_at,
                  (SELECT COUNT(*) FROM email_tracking_events ev WHERE ev.track_id=t.track_id AND ev.event_type='open') opens,
                  (SELECT COUNT(*) FROM email_tracking_events ev WHERE ev.track_id=t.track_id AND ev.event_type='click') clicks,
                  (SELECT MIN(ev.created_at) FROM email_tracking_events ev WHERE ev.track_id=t.track_id AND ev.event_type='click') first_click
                FROM email_tracking t WHERE LOWER(t.email) = ANY($1) ORDER BY t.created_at LIMIT 60`, [em]);
            for (const r of e.rows) {
                tl.push({ ts: r.created_at, src: 'email', type: 'email_sent', title: `E-mail enviado · ${r.category} #${r.email_num} (${r.language})`, detail: { opens: +r.opens, clicks: +r.clicks } });
                if (r.first_click) tl.push({ ts: r.first_click, src: 'email', type: 'email_click', title: `E-mail clicado · ${r.category} #${r.email_num}`, detail: {} });
            }
        }

        tl.sort((a, b) => new Date(a.ts) - new Date(b.ts));
        const first = tl[0] ? tl[0].ts : null, last = tl.length ? tl[tl.length - 1].ts : null;
        const summary = {
            emails: em, visitor_ids: vd, events: tl.length, first_seen: first, last_seen: last,
            reached_cta: tl.some((x) => x.type === 'oferta'),
            reached_checkout: tl.some((x) => x.src === 'checkout'),
            attempted_payment: tl.some((x) => x.type === 'checkout_attempt_failed' || x.type === 'checkout_approved'),
            bought: tl.some((x) => x.type === 'sale_approved'),
            revenue: tl.filter((x) => x.type === 'sale_approved').reduce((s, x) => s + (parseFloat(x.detail.value) || 0), 0),
            emails_sent: tl.filter((x) => x.type === 'email_sent').length,
            emails_clicked: tl.filter((x) => x.type === 'email_click').length,
        };
        res.json({ success: true, summary, timeline: tl });
    } catch (e) { console.error('[journey/lead]', e); res.status(500).json({ success: false, error: e.message }); }
});

module.exports = router;
