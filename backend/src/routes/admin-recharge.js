'use strict';

/**
 * Admin Recharge — Sistema de cobrança 1-click via cookie salvo
 *
 * O checkout-analytics.js captura o cookie upsell_{ppayId} da PerfectPay
 * (que NÃO é httpOnly) e envia como evento pp_upsell_cookie. Este módulo:
 *
 *  1. Recebe e salva o cookie na tabela saved_upsell_tokens
 *  2. Permite cobrar via Playwright: seta o cookie no browser → navega
 *     pro upsell URL → PerfectPay auto-cobra
 *
 * GET  /api/admin/recharge/tokens     — Lista tokens salvos
 * POST /api/admin/recharge/charge     — Executa cobrança 1-click
 * POST /api/admin/recharge/save-token — Salva token (chamado internamente)
 */

const express = require('express');
const router = express.Router();
const { authenticateToken } = require('../middleware');

function createRouter(pool) {

    // ── Salvar token de upsell (chamado pelo pipeline de checkout_analytics) ──
    // Endpoint INTERNO: quando um evento pp_upsell_cookie chega no checkout_analytics,
    // este handler persiste o cookie na tabela dedicated.
    router.post('/api/admin/recharge/save-token', async (req, res) => {
        try {
            const { ppayId, cookieName, cookieValue, email } = req.body || {};
            if (!ppayId || !cookieValue) {
                return res.status(400).json({ success: false, error: 'ppayId and cookieValue required' });
            }

            await pool.query(`
                INSERT INTO saved_upsell_tokens (ppay_id, email, cookie_name, cookie_value, updated_at)
                VALUES ($1, $2, $3, $4, NOW())
                ON CONFLICT (ppay_id) DO UPDATE SET
                    cookie_value = EXCLUDED.cookie_value,
                    email = COALESCE(EXCLUDED.email, saved_upsell_tokens.email),
                    cookie_name = EXCLUDED.cookie_name,
                    updated_at = NOW()
            `, [ppayId, email || null, cookieName || 'upsell_' + ppayId, cookieValue]);

            console.log(`🔑 Upsell token salvo: ${ppayId} (${email || '?'})`);
            res.json({ success: true });
        } catch (e) {
            console.error('save-token error:', e.message);
            res.status(500).json({ success: false, error: e.message });
        }
    });

    // ── Listar tokens salvos ──
    router.get('/api/admin/recharge/tokens', authenticateToken, async (req, res) => {
        try {
            const limit = Math.min(parseInt(req.query.limit) || 50, 200);
            const offset = parseInt(req.query.offset) || 0;
            const q = (req.query.q || '').trim().toLowerCase();

            let where = 'WHERE 1=1';
            const params = [];

            if (q) {
                params.push('%' + q + '%');
                where += ` AND (LOWER(st.email) LIKE $${params.length} OR st.ppay_id ILIKE $${params.length})`;
            }

            const status = req.query.status || '';
            if (status) {
                params.push(status);
                where += ` AND st.status = $${params.length}`;
            }

            const countQ = await pool.query(`SELECT COUNT(*) FROM saved_upsell_tokens st ${where}`, params);

            params.push(limit, offset);
            const dataQ = await pool.query(`
                SELECT
                    st.*,
                    t.product AS last_product,
                    t.value AS last_value,
                    t.status AS tx_status
                FROM saved_upsell_tokens st
                LEFT JOIN transactions t ON t.transaction_id = 'PP_' || st.ppay_id
                ${where}
                ORDER BY st.created_at DESC
                LIMIT $${params.length - 1} OFFSET $${params.length}
            `, params);

            res.json({
                success: true,
                total: parseInt(countQ.rows[0].count) || 0,
                tokens: dataQ.rows
            });
        } catch (e) {
            res.status(500).json({ success: false, error: e.message });
        }
    });

    // ── Cobrar 1-click via Playwright ──
    router.post('/api/admin/recharge/charge', authenticateToken, async (req, res) => {
        try {
            const { ppayId, productUrl } = req.body || {};
            if (!ppayId) return res.status(400).json({ success: false, error: 'ppayId required' });

            // Buscar token salvo
            const tokenQ = await pool.query(
                `SELECT * FROM saved_upsell_tokens WHERE ppay_id = $1 AND status = 'active'`,
                [ppayId]
            );
            if (!tokenQ.rows.length) {
                return res.json({ success: false, error: 'Token não encontrado ou inativo' });
            }

            const token = tokenQ.rows[0];
            const cookieName = token.cookie_name || 'upsell_' + ppayId;
            const cookieValue = token.cookie_value;

            // URL do produto upsell (usa o fornecido ou um padrão)
            const upsellUrl = productUrl || 'https://go.centerpag.com/PPU38CQFJNL?upsell=true';

            console.log(`🔄 Recharge 1-click: ${ppayId} → ${upsellUrl}`);

            // Executar via Playwright
            let result;
            try {
                const { chromium } = require('playwright');
                const browser = await chromium.launch({ headless: true });
                const context = await browser.newContext({
                    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
                    viewport: { width: 390, height: 844 }
                });

                // SETAR O COOKIE MÁGICO
                await context.addCookies([{
                    name: cookieName,
                    value: cookieValue,
                    domain: '.centerpag.com',
                    path: '/',
                    secure: true,
                    sameSite: 'None',
                    expires: Math.floor(Date.now() / 1000) + 86400 * 365
                }]);

                console.log(`🍪 Cookie setado: ${cookieName} (${cookieValue.length} chars)`);

                const page = await context.newPage();

                // Navegar pro upsell — se o cookie funcionar, vai auto-cobrar (302 → thanks)
                const response = await page.goto(upsellUrl, {
                    waitUntil: 'domcontentloaded',
                    timeout: 60000
                });

                // Esperar possíveis redirects
                await page.waitForTimeout(5000);

                const finalUrl = page.url();
                const pageTitle = await page.title();
                const pageText = await page.textContent('body').catch(() => '');

                console.log(`📍 Final URL: ${finalUrl}`);
                console.log(`📍 Title: ${pageTitle}`);

                if (finalUrl.includes('/payments/thanks') || finalUrl.includes('payment=PPC')) {
                    // SUCESSO — auto-cobrou!
                    const paymentMatch = finalUrl.match(/payment=(PPC[A-Z0-9]+)/);
                    const newPpayId = paymentMatch ? paymentMatch[1] : null;

                    result = {
                        success: true,
                        status: 'approved',
                        newPpayId: newPpayId,
                        finalUrl: finalUrl,
                        message: 'Cobrança 1-click aprovada!'
                    };

                    // Atualizar o token
                    await pool.query(`
                        UPDATE saved_upsell_tokens SET
                            charge_count = charge_count + 1,
                            last_charged_at = NOW(),
                            last_charge_status = 'approved',
                            last_charge_ppay_id = $2,
                            updated_at = NOW()
                        WHERE ppay_id = $1
                    `, [ppayId, newPpayId]);

                    console.log(`✅ Recharge APROVADA: ${ppayId} → ${newPpayId}`);

                } else if (finalUrl.includes('/pay/') && (pageText.includes('Card number') || pageText.includes('card-number'))) {
                    // Mostrou o formulário — cookie expirou ou não funcionou
                    result = {
                        success: false,
                        status: 'cookie_expired',
                        finalUrl: finalUrl,
                        message: 'Cookie expirado — PerfectPay mostrou o formulário de cartão'
                    };

                    await pool.query(`
                        UPDATE saved_upsell_tokens SET
                            last_charge_status = 'cookie_expired',
                            last_charged_at = NOW(),
                            updated_at = NOW()
                        WHERE ppay_id = $1
                    `, [ppayId]);

                } else if (pageText.includes('recusad') || pageText.includes('declined') || pageText.includes('refused')) {
                    result = {
                        success: false,
                        status: 'declined',
                        finalUrl: finalUrl,
                        message: 'Cartão recusado pelo banco'
                    };

                    await pool.query(`
                        UPDATE saved_upsell_tokens SET
                            last_charge_status = 'declined',
                            last_charged_at = NOW(),
                            updated_at = NOW()
                        WHERE ppay_id = $1
                    `, [ppayId]);

                } else {
                    result = {
                        success: false,
                        status: 'unknown',
                        finalUrl: finalUrl,
                        title: pageTitle,
                        message: 'Resultado incerto — verificar manualmente'
                    };
                }

                await browser.close();

            } catch (pwErr) {
                console.error('Playwright error:', pwErr.message);
                result = {
                    success: false,
                    status: 'error',
                    message: 'Erro no Playwright: ' + pwErr.message
                };
            }

            res.json(result);

        } catch (e) {
            console.error('recharge error:', e.message);
            res.status(500).json({ success: false, error: e.message });
        }
    });

    // ── Estatísticas ──
    router.get('/api/admin/recharge/stats', authenticateToken, async (req, res) => {
        try {
            const stats = await pool.query(`
                SELECT
                    COUNT(*) AS total_tokens,
                    COUNT(*) FILTER (WHERE status = 'active') AS active,
                    COUNT(*) FILTER (WHERE last_charge_status = 'approved') AS total_charged,
                    COUNT(*) FILTER (WHERE last_charge_status = 'cookie_expired') AS expired,
                    COUNT(*) FILTER (WHERE last_charge_status = 'declined') AS declined,
                    SUM(charge_count) AS total_charges,
                    MAX(created_at) AS latest_capture
                FROM saved_upsell_tokens
            `);
            res.json({ success: true, stats: stats.rows[0] });
        } catch (e) {
            res.status(500).json({ success: false, error: e.message });
        }
    });

    return router;
}

module.exports = createRouter;
