/**
 * Session Bridge — recebe a sessão capturada do Paggins pelo checkout-analytics.
 *
 * O script roda dentro do paggins.com (mesma origem), intercepta:
 *  - Respostas JSON da API (api.paggins.com/checkout, /checkout/authenticate)
 *  - Cookies e sessionStorage (sessionId, conversionParams)
 *  - React internal state (orderId, funnelId, nextStepUrl)
 *  - URL de redirect pós-pagamento (com acceptUrl/declineUrl)
 *
 * Grava em session_bridge_logs (JSONB) pra análise. Quando tivermos o mecanismo
 * de sessão do Paggins mapeado, a etapa 2 usa esses dados pra reconstruir o
 * acceptUrl nos upsells que não receberam injeção.
 */
'use strict';

function setCors(req, res) {
    res.set('Access-Control-Allow-Origin', req.headers.origin || '*');
    res.set('Vary', 'Origin');
    res.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.set('Access-Control-Allow-Headers', 'Content-Type');
    res.set('Access-Control-Max-Age', '86400');
}

let tableReady = false;

function handler(pool) {
    return async function (req, res) {
        setCors(req, res);
        res.json({ ok: true });

        try {
            if (!tableReady) {
                await pool.query(`
                    CREATE TABLE IF NOT EXISTS session_bridge_logs (
                        id SERIAL PRIMARY KEY,
                        vid VARCHAR(80),
                        trigger VARCHAR(40),
                        redirect_url TEXT,
                        data JSONB,
                        created_at TIMESTAMPTZ DEFAULT NOW()
                    )`);
                await pool.query(`CREATE INDEX IF NOT EXISTS idx_session_bridge_vid ON session_bridge_logs (vid)`);
                await pool.query(`CREATE INDEX IF NOT EXISTS idx_session_bridge_created ON session_bridge_logs (created_at DESC)`);
                tableReady = true;
            }

            const body = req.body || {};
            const vid = String(body.vid || '').slice(0, 80) || null;
            const trigger = String(body.trigger || '').slice(0, 40) || null;
            const redirectUrl = body.redirectUrl ? String(body.redirectUrl).slice(0, 6000) : null;

            // Extrai campos-chave das respostas da API pra consulta rápida
            const keyData = {};
            for (const r of (body.responses || [])) {
                if (!r.body) continue;
                try {
                    const parsed = typeof r.body === 'string' ? JSON.parse(r.body) : r.body;
                    const d = parsed.data || parsed;
                    for (const k of ['orderId', 'order_id', 'id', 'sessionId', 'session_id',
                        'funnelId', 'funnel_id', 'redirect_url', 'redirectUrl', 'nextStepUrl',
                        'next_step_url', 'acceptUrl', 'declineUrl', 'status', 'paymentMethod',
                        'checkoutToken', 'sessionToken', 'token']) {
                        if (d[k] !== undefined && d[k] !== null) keyData[k] = String(d[k]).slice(0, 500);
                    }
                    // Busca em nested data
                    if (parsed.data) {
                        for (const k of ['orderId', 'redirect_url', 'redirectUrl', 'status', 'sessionToken']) {
                            if (parsed.data[k] !== undefined) keyData['data.' + k] = String(parsed.data[k]).slice(0, 500);
                        }
                    }
                } catch (e) {}
            }

            // Mascarar dados sensíveis antes de gravar
            const sanitized = JSON.parse(JSON.stringify(body));
            const mask = (obj) => {
                if (!obj || typeof obj !== 'object') return;
                for (const k of Object.keys(obj)) {
                    if (/card_number|cvv|card_security|pan|password/i.test(k)) obj[k] = '***';
                    else if (typeof obj[k] === 'object') mask(obj[k]);
                    else if (typeof obj[k] === 'string' && obj[k].length > 8000) obj[k] = obj[k].slice(0, 8000) + '…';
                }
            };
            mask(sanitized);
            sanitized._keyData = keyData;

            await pool.query(
                `INSERT INTO session_bridge_logs (vid, trigger, redirect_url, data) VALUES ($1, $2, $3, $4)`,
                [vid, trigger, redirectUrl, sanitized]
            );

            const keys = Object.keys(keyData);
            if (keys.length > 0) {
                console.log(`🌉 Bridge ${trigger}: vid=${vid || '?'} | ${keys.map(k => k + '=' + String(keyData[k]).slice(0, 30)).join(' | ')}`);
            } else {
                console.log(`🌉 Bridge ${trigger}: vid=${vid || '?'} redirect=${redirectUrl ? 'sim' : 'não'} responses=${(body.responses || []).length}`);
            }
        } catch (e) {
            console.error('[session-bridge] store error:', e.message);
        }
    };
}

module.exports = { handler };
