/**
 * Upsell Rescue — contorna a condição de corrida do funil externo do Paggins.
 *
 * Fato medido (09/11): após o comprador aceitar o up1, o Paggins redireciona
 * ANTES da autorização do cartão concluir. Quando a autorização demora (>~2s,
 * típico de cartão estrangeiro via Worldpay), ele não sabe o resultado e manda
 * o comprador pra página de obrigado (ou de volta pro up1) em vez do up2.
 * 15/21 dos "thankyou" tinham a página carregada 2–6s ANTES do webhook de
 * cobrança; 0/19 dos que chegaram no up2. Resultado: ~60% dos compradores do
 * up1 nunca viam o up2.
 *
 * Também medido: o link FIXO de aceite (api.paggins.com/offers/{offer}/accept)
 * cobra e avança quando o navegador tem o cookie de sessão do Paggins — não
 * depende do acceptUrl injetado. Logo a nossa página pode, sozinha, levar o
 * comprador pro próximo step e o botão vai funcionar.
 *
 * Este endpoint responde, para um `vid`: quais steps ele viu, quais já pagou
 * (webhooks que recebemos) e qual é o próximo step a mostrar. O script
 * /js/upsell-rescue.js usa isso na thankyou e nas páginas upN.
 *
 * Interruptores (app_settings, sem redeploy):
 *   upsell_rescue_enabled     '1' (padrão) | '0' desliga tudo
 *   upsell_rescue_window_min  janela desde a última página de upsell vista
 *                             (padrão 15 min; o Paggins expira a oferta em 20)
 */
const express = require('express');
const router = express.Router();
const pool = require('../database');
const appSettings = require('../services/app-settings');

// productId (Paggins) -> step. Fonte: backend/_scripts/build_upsells.py
// (INSTA_LINKS / ZAP_LINKS / CREDITS_LINKS — segundo argumento de _pg()).
const PRODUCT_STEPS = {
    // Insta EN (kidshield.online) — prefixo "up"
    '7c5a4e59-2541-4d12-b5b5-484fb00dd1b5': { prefix: 'up', step: 1 },
    '95894657-dc33-4c0f-a0e4-8afe63f5c4ef': { prefix: 'up', step: 2 },
    '6b5dc238-d8c9-4599-8881-a57d64652932': { prefix: 'up', step: 3 },
    '94691f48-1af3-4479-82a9-765cbf623c14': { prefix: 'up', step: 4 },
    'ac15405f-3c27-40ea-91b8-2ef614cdf643': { prefix: 'up', step: 5 },
    'a145c149-a27b-4720-a552-75be593e79b6': { prefix: 'up', step: 6 },
    '7bdaf0d5-4298-409b-b8c3-bae5499257e7': { prefix: 'up', step: 7 },
    // Zap EN (perfectpay/ingles) — prefixo "up"
    '9a45befb-e3fa-429d-9135-371cf2decfe8': { prefix: 'up', step: 1 },
    '7b16ef6d-a1d6-4ff8-ae8b-d3885e66326d': { prefix: 'up', step: 2 },
    '84b4e35a-15b1-4283-858c-1feac0f25249': { prefix: 'up', step: 3 },
    'b795e314-5715-4846-82b4-445e0125f96e': { prefix: 'up', step: 4 },
    'd98700ac-1dfb-41fc-889c-e1cc1d146fb5': { prefix: 'up', step: 5 },
    '67857dba-a7b7-4380-add8-e6e26323fdeb': { prefix: 'up', step: 6 },
    'd5a7ed54-ff9f-4c72-bf89-094d11114dfd': { prefix: 'up', step: 7 },
    // Créditos EN — prefixo "cu"
    '88860a3f-3e78-47cb-93e1-26b8c843d1b8': { prefix: 'cu', step: 1 },
    '49ff1f9a-60c5-448a-a7a0-b00515b15239': { prefix: 'cu', step: 2 },
    '76170fb3-07b7-4cb2-a827-4a4bb4f36a10': { prefix: 'cu', step: 3 },
    '94be223a-6220-4396-8831-bd1aceb0e052': { prefix: 'cu', step: 4 },
    'd6eefff8-41b8-4c5c-9ae0-409a4b30f561': { prefix: 'cu', step: 5 },
    '867e9dbb-53f4-470b-9cde-cfa5eede2451': { prefix: 'cu', step: 6 },
    'd4339f12-7880-4454-990d-3e2e7de89938': { prefix: 'cu', step: 7 },
};
const LAST_STEP = 7;

function isEnabled() {
    return appSettings.get('upsell_rescue_enabled', '1') !== '0';
}
function windowMin() {
    const n = parseInt(appSettings.get('upsell_rescue_window_min', '15'), 10);
    return Number.isFinite(n) && n > 0 ? n : 15;
}

router.get('/api/upsell/state', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const vid = String(req.query.vid || '').trim();
    if (!/^[A-Za-z0-9_.-]{6,80}$/.test(vid)) return res.json({ ok: false, reason: 'bad_vid' });

    try {
        // 1) Páginas de upsell vistas por este vid (últimas 3h). Todos os eventos
        //    do tracker (view/ready/engaged_*) carregam page_url, então o último
        //    evento no step N marca "ainda estava no step N".
        const ev = await pool.query(
            `SELECT page_url, created_at FROM funnel_events
              WHERE visitor_id = $1 AND created_at > NOW() - INTERVAL '3 hours'
                AND page_url ILIKE '%/upsell/%'
              ORDER BY created_at ASC`, [vid]);

        const viewed = {};
        let prefix = null, lastStep = 0, lastStepAt = null, thankyouAt = null;
        for (const r of ev.rows) {
            const u = r.page_url || '';
            const m = /\/upsell\/(up|cu)(\d)\//i.exec(u);
            if (m) {
                const n = +m[2];
                prefix = m[1].toLowerCase();
                if (!viewed[n]) viewed[n] = r.created_at;
                lastStep = n; lastStepAt = r.created_at;
            } else if (/\/upsell\/thankyou/i.test(u)) {
                thankyouAt = r.created_at;
            }
        }

        // 2) Upsells já PAGOS (webhooks do Paggins com este vid). Só UPSELL conta
        //    como step; do pedido principal guardamos método/moeda (útil pra
        //    decidir 1-click vs checkout normal no futuro).
        const pb = await pool.query(
            `SELECT body FROM postback_logs
              WHERE created_at > NOW() - INTERVAL '3 hours'
                AND body::text LIKE $1
                AND (body::text LIKE '%order.upsell.paid%' OR body::text LIKE '%order.paid%')`,
            ['%' + vid + '%']);

        const paid = new Set();
        let frontPaymentMethod = null, currency = null;
        for (const r of pb.rows) {
            const b = r.body || {};
            const d = (b.body && b.body.data) || b.data || {};
            if (d.orderType === 'UPSELL') {
                const ids = [d.productId].concat((d.items || []).map(i => i && i.productId)).filter(Boolean);
                for (const id of ids) {
                    const ps = PRODUCT_STEPS[id];
                    if (ps) { paid.add(ps.step); if (!prefix) prefix = ps.prefix; }
                }
            } else {
                if (d.paymentMethod) frontPaymentMethod = d.paymentMethod;
                if (d.currency) currency = d.currency;
            }
        }

        const maxPaid = paid.size ? Math.max(...paid) : 0;
        const base = Math.max(lastStep, maxPaid);
        const ageSec = lastStepAt ? Math.round((Date.now() - new Date(lastStepAt).getTime()) / 1000) : null;
        const fresh = ageSec != null && ageSec <= windowMin() * 60;
        const enabled = isEnabled();

        // Próximo step a mostrar, se fizer sentido resgatar:
        //  - há um step base (visto ou pago), dentro da janela,
        //  - o seguinte existe e ainda não foi visto.
        let next = null;
        if (enabled && fresh && base >= 1 && base < LAST_STEP && !viewed[base + 1]) next = base + 1;

        res.json({
            ok: true, enabled, prefix: prefix || 'up',
            viewed: Object.keys(viewed).map(Number).sort((a, b) => a - b),
            paid: [...paid].sort((a, b) => a - b),
            lastStep, ageSec, thankyou: !!thankyouAt, next,
            frontPaymentMethod, currency,
        });
    } catch (e) {
        console.error('[upsell-rescue] state:', e.message);
        res.json({ ok: false, reason: 'error' });
    }
});

module.exports = router;
