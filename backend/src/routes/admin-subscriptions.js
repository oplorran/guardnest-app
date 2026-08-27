'use strict';

/**
 * Admin Subscriptions — Cobrança recorrente manual
 *
 * POST /api/admin/subscriptions/bulk-charge   — Criar cobranças em massa
 * GET  /api/admin/subscriptions/charges       — Listar cobranças por período
 * GET  /api/admin/subscriptions               — Listar assinaturas
 * PUT  /api/admin/subscriptions/:id           — Atualizar assinatura
 * GET  /api/admin/subscriptions/summary       — Resumo para dashboard
 * POST /api/admin/subscriptions/mark-paid     — Marcar cobrança como paga
 */

const express = require('express');
const router = express.Router();
const { authenticateToken } = require('../middleware');
const pool = require('../database');

router.use(authenticateToken);

// Gerar URL personalizada com parâmetros pré-preenchidos
function buildPersonalizedUrl(baseUrl, customer) {
    const url = new URL(baseUrl);
    if (customer.name) url.searchParams.set('name', customer.name);
    if (customer.email) url.searchParams.set('email', customer.email);
    if (customer.phone) url.searchParams.set('phone', customer.phone.replace(/\D/g, ''));
    return url.toString();
}

// POST /bulk-charge — Criar cobranças em massa para clientes selecionados
router.post('/bulk-charge', async (req, res) => {
    try {
        const { customers, checkout_url, billing_period, amount, currency = 'USD', send_email = false } = req.body;

        if (!customers || !Array.isArray(customers) || customers.length === 0) {
            return res.status(400).json({ success: false, error: 'Nenhum cliente selecionado' });
        }
        if (!checkout_url) {
            return res.status(400).json({ success: false, error: 'URL do checkout é obrigatória' });
        }
        if (!billing_period) {
            return res.status(400).json({ success: false, error: 'Período de cobrança é obrigatório' });
        }

        const created = [];
        const skipped = [];

        for (const customer of customers) {
            if (!customer.email) {
                skipped.push({ ...customer, reason: 'sem email' });
                continue;
            }

            // Verificar se já existe cobrança para este período
            const existing = await pool.query(
                `SELECT id FROM subscription_charges 
                 WHERE customer_email = $1 AND billing_period = $2`,
                [customer.email.toLowerCase(), billing_period]
            );

            if (existing.rows.length > 0) {
                skipped.push({ ...customer, reason: 'já existe cobrança para este período' });
                continue;
            }

            const personalizedUrl = buildPersonalizedUrl(checkout_url, customer);

            // Criar ou atualizar assinatura
            let subscriptionId = null;
            const subCheck = await pool.query(
                `SELECT id FROM subscriptions WHERE customer_email = $1`,
                [customer.email.toLowerCase()]
            );

            if (subCheck.rows.length === 0) {
                const subInsert = await pool.query(
                    `INSERT INTO subscriptions 
                     (customer_email, customer_name, customer_phone, plan_value, currency, status, started_at, card_brand, card_last4, metadata)
                     VALUES ($1, $2, $3, $4, $5, 'active', CURRENT_TIMESTAMP, $6, $7, $8)
                     RETURNING id`,
                    [
                        customer.email.toLowerCase(),
                        customer.name || null,
                        customer.phone || null,
                        amount || customer.value || null,
                        currency,
                        customer.card_brand || null,
                        customer.card_last4 || null,
                        JSON.stringify({ source: 'bulk_charge', original_session: customer.session_id })
                    ]
                );
                subscriptionId = subInsert.rows[0].id;
            } else {
                subscriptionId = subCheck.rows[0].id;
            }

            // Criar cobrança
            const chargeInsert = await pool.query(
                `INSERT INTO subscription_charges 
                 (subscription_id, customer_email, customer_name, customer_phone, billing_period, 
                  checkout_url, personalized_url, status, amount, currency, card_brand, card_last4, metadata)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
                 RETURNING id`,
                [
                    subscriptionId,
                    customer.email.toLowerCase(),
                    customer.name || null,
                    customer.phone || null,
                    billing_period,
                    checkout_url,
                    personalizedUrl,
                    send_email ? 'sent' : 'pending',
                    amount || customer.value || null,
                    currency,
                    customer.card_brand || null,
                    customer.card_last4 || null,
                    JSON.stringify({ source: 'bulk_charge', original_session: customer.session_id })
                ]
            );

            created.push({
                id: chargeInsert.rows[0].id,
                email: customer.email,
                personalized_url: personalizedUrl
            });
        }

        // TODO: Se send_email = true, disparar emails via Resend

        res.json({
            success: true,
            created: created.length,
            skipped: skipped.length,
            charges: created,
            skipped_details: skipped
        });

    } catch (err) {
        console.error('[subscriptions] bulk-charge error:', err);
        res.status(500).json({ success: false, error: err.message });
    }
});

// GET /charges — Listar cobranças (com filtros)
router.get('/charges', async (req, res) => {
    try {
        const { period, status, limit = 100, offset = 0 } = req.query;

        let where = [];
        let params = [];
        let idx = 1;

        if (period) {
            where.push(`billing_period = $${idx++}`);
            params.push(period);
        }
        if (status) {
            where.push(`status = $${idx++}`);
            params.push(status);
        }

        const whereClause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';

        const countQ = await pool.query(
            `SELECT COUNT(*)::int AS total FROM subscription_charges ${whereClause}`,
            params
        );

        params.push(parseInt(limit), parseInt(offset));
        const dataQ = await pool.query(
            `SELECT sc.*, s.plan_name
             FROM subscription_charges sc
             LEFT JOIN subscriptions s ON s.id = sc.subscription_id
             ${whereClause}
             ORDER BY sc.created_at DESC
             LIMIT $${idx++} OFFSET $${idx++}`,
            params
        );

        // Pegar períodos disponíveis
        const periodsQ = await pool.query(
            `SELECT DISTINCT billing_period FROM subscription_charges ORDER BY billing_period DESC`
        );

        res.json({
            success: true,
            total: countQ.rows[0].total,
            charges: dataQ.rows,
            periods: periodsQ.rows.map(r => r.billing_period)
        });

    } catch (err) {
        console.error('[subscriptions] charges error:', err);
        res.status(500).json({ success: false, error: err.message });
    }
});

// GET / — Listar assinaturas
router.get('/', async (req, res) => {
    try {
        const { status, limit = 100, offset = 0 } = req.query;

        let where = [];
        let params = [];
        let idx = 1;

        if (status) {
            where.push(`status = $${idx++}`);
            params.push(status);
        }

        const whereClause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';

        const countQ = await pool.query(
            `SELECT COUNT(*)::int AS total FROM subscriptions ${whereClause}`,
            params
        );

        params.push(parseInt(limit), parseInt(offset));
        const dataQ = await pool.query(
            `SELECT s.*, 
                    (SELECT COUNT(*) FROM subscription_charges WHERE subscription_id = s.id AND status = 'approved') AS approved_count,
                    (SELECT MAX(completed_at) FROM subscription_charges WHERE subscription_id = s.id AND status = 'approved') AS last_payment
             FROM subscriptions s
             ${whereClause}
             ORDER BY s.created_at DESC
             LIMIT $${idx++} OFFSET $${idx++}`,
            params
        );

        res.json({
            success: true,
            total: countQ.rows[0].total,
            subscriptions: dataQ.rows
        });

    } catch (err) {
        console.error('[subscriptions] list error:', err);
        res.status(500).json({ success: false, error: err.message });
    }
});

// GET /summary — Resumo para dashboard
router.get('/summary', async (req, res) => {
    try {
        const { period } = req.query;

        // Totais gerais
        const totalsQ = await pool.query(`
            SELECT 
                COUNT(*) FILTER (WHERE status = 'active') AS active_subs,
                COUNT(*) FILTER (WHERE status = 'expired') AS expired_subs,
                COUNT(*) FILTER (WHERE status = 'cancelled') AS cancelled_subs,
                COUNT(*) AS total_subs
            FROM subscriptions
        `);

        // Cobranças do período (ou último período se não especificado)
        let periodFilter = period;
        if (!periodFilter) {
            const lastPeriod = await pool.query(
                `SELECT billing_period FROM subscription_charges ORDER BY created_at DESC LIMIT 1`
            );
            periodFilter = lastPeriod.rows[0]?.billing_period;
        }

        let chargesStats = { pending: 0, sent: 0, clicked: 0, approved: 0, refused: 0, total: 0, revenue: 0 };
        if (periodFilter) {
            const chargesQ = await pool.query(`
                SELECT 
                    COUNT(*) FILTER (WHERE status = 'pending') AS pending,
                    COUNT(*) FILTER (WHERE status = 'sent') AS sent,
                    COUNT(*) FILTER (WHERE status = 'clicked') AS clicked,
                    COUNT(*) FILTER (WHERE status = 'approved') AS approved,
                    COUNT(*) FILTER (WHERE status IN ('refused', 'declined')) AS refused,
                    COUNT(*) AS total,
                    COALESCE(SUM(amount) FILTER (WHERE status = 'approved'), 0) AS revenue
                FROM subscription_charges
                WHERE billing_period = $1
            `, [periodFilter]);
            chargesStats = chargesQ.rows[0];
        }

        // Períodos disponíveis
        const periodsQ = await pool.query(
            `SELECT DISTINCT billing_period FROM subscription_charges ORDER BY billing_period DESC`
        );

        res.json({
            success: true,
            subscriptions: totalsQ.rows[0],
            current_period: periodFilter,
            charges: chargesStats,
            periods: periodsQ.rows.map(r => r.billing_period)
        });

    } catch (err) {
        console.error('[subscriptions] summary error:', err);
        res.status(500).json({ success: false, error: err.message });
    }
});

// PUT /:id — Atualizar assinatura
router.put('/:id', async (req, res) => {
    try {
        const { id } = req.params;
        const { status, plan_name, plan_value, next_charge_at } = req.body;

        const updates = [];
        const params = [];
        let idx = 1;

        if (status) { updates.push(`status = $${idx++}`); params.push(status); }
        if (plan_name) { updates.push(`plan_name = $${idx++}`); params.push(plan_name); }
        if (plan_value) { updates.push(`plan_value = $${idx++}`); params.push(plan_value); }
        if (next_charge_at) { updates.push(`next_charge_at = $${idx++}`); params.push(next_charge_at); }

        if (updates.length === 0) {
            return res.status(400).json({ success: false, error: 'Nada para atualizar' });
        }

        updates.push(`updated_at = CURRENT_TIMESTAMP`);
        params.push(id);

        await pool.query(
            `UPDATE subscriptions SET ${updates.join(', ')} WHERE id = $${idx}`,
            params
        );

        res.json({ success: true });

    } catch (err) {
        console.error('[subscriptions] update error:', err);
        res.status(500).json({ success: false, error: err.message });
    }
});

// POST /mark-paid — Marcar cobrança como paga (manual)
router.post('/mark-paid', async (req, res) => {
    try {
        const { charge_id, transaction_id } = req.body;

        if (!charge_id) {
            return res.status(400).json({ success: false, error: 'charge_id é obrigatório' });
        }

        await pool.query(
            `UPDATE subscription_charges 
             SET status = 'approved', completed_at = CURRENT_TIMESTAMP, transaction_id = $2
             WHERE id = $1`,
            [charge_id, transaction_id || null]
        );

        // Atualizar assinatura
        const charge = await pool.query(`SELECT subscription_id, amount FROM subscription_charges WHERE id = $1`, [charge_id]);
        if (charge.rows[0]?.subscription_id) {
            await pool.query(
                `UPDATE subscriptions 
                 SET last_charge_at = CURRENT_TIMESTAMP, 
                     next_charge_at = CURRENT_TIMESTAMP + INTERVAL '30 days',
                     status = 'active',
                     updated_at = CURRENT_TIMESTAMP
                 WHERE id = $1`,
                [charge.rows[0].subscription_id]
            );
        }

        res.json({ success: true });

    } catch (err) {
        console.error('[subscriptions] mark-paid error:', err);
        res.status(500).json({ success: false, error: err.message });
    }
});

// POST /mark-refused — Marcar cobrança como recusada
router.post('/mark-refused', async (req, res) => {
    try {
        const { charge_id, decline_reason } = req.body;

        if (!charge_id) {
            return res.status(400).json({ success: false, error: 'charge_id é obrigatório' });
        }

        await pool.query(
            `UPDATE subscription_charges 
             SET status = 'refused', decline_reason = $2, completed_at = CURRENT_TIMESTAMP
             WHERE id = $1`,
            [charge_id, decline_reason || null]
        );

        res.json({ success: true });

    } catch (err) {
        console.error('[subscriptions] mark-refused error:', err);
        res.status(500).json({ success: false, error: err.message });
    }
});

// DELETE /charge/:id — Remover cobrança
router.delete('/charge/:id', async (req, res) => {
    try {
        const { id } = req.params;
        await pool.query(`DELETE FROM subscription_charges WHERE id = $1`, [id]);
        res.json({ success: true });
    } catch (err) {
        console.error('[subscriptions] delete charge error:', err);
        res.status(500).json({ success: false, error: err.message });
    }
});

// GET /diag/payment-urls — Descobrir URLs de pagamento capturadas
router.get('/diag/payment-urls', async (req, res) => {
    try {
        // URLs de pagamento mais usadas
        const urlsQ = await pool.query(`
            SELECT 
                event_data->>'url' AS payment_url,
                COUNT(*)::int AS count,
                MAX(created_at) AS last_seen
            FROM checkout_analytics
            WHERE event_type = 'payment_payload'
                AND event_data->>'url' IS NOT NULL
                AND created_at > now() - interval '30 days'
            GROUP BY event_data->>'url'
            ORDER BY count DESC
            LIMIT 10
        `);

        // Exemplo de payload com cartão (30 dias — janela maior pra pegar a estrutura real)
        const exampleQ = await pool.query(`
            SELECT 
                session_id,
                email,
                event_data,
                created_at
            FROM checkout_analytics
            WHERE event_type = 'payment_payload'
                AND (event_data->>'foundCard' = 'true' OR event_data->'fields' IS NOT NULL)
                AND created_at > now() - interval '30 days'
            ORDER BY created_at DESC
            LIMIT 5
        `);

        // Captura COMPLETA do request (v14+): URL full, método, headers, body cru
        const fullReqQ = await pool.query(`
            SELECT 
                session_id,
                email,
                event_data,
                created_at
            FROM checkout_analytics
            WHERE event_type = 'payment_request_full'
                AND created_at > now() - interval '30 days'
            ORDER BY created_at DESC
            LIMIT 5
        `);

        // Form data de sessões aprovadas (com dados completos)
        const approvedQ = await pool.query(`
            SELECT 
                cs.session_id,
                cs.email,
                cs.card_brand,
                cs.card_bin,
                cs.card_last4,
                cs.page_url,
                cs.form_data,
                cs.order_value,
                cs.created_at
            FROM checkout_sessions cs
            WHERE cs.sale_is_approved = true
                AND cs.form_data IS NOT NULL
                AND jsonb_typeof(cs.form_data) = 'object'
                AND cs.form_data != '{}'::jsonb
                AND cs.created_at > now() - interval '30 days'
            ORDER BY cs.created_at DESC
            LIMIT 5
        `);

        res.json({
            success: true,
            payment_urls: urlsQ.rows,
            full_requests: fullReqQ.rows.map(r => ({
                session_id: r.session_id,
                email: r.email,
                url: r.event_data?.url,
                method: r.event_data?.method,
                body_type: r.event_data?.bodyType,
                header_keys: Object.keys(r.event_data?.headers || {}),
                // preview do body cru (só primeiros 500 chars pra inspeção da estrutura)
                body_preview: r.event_data?.body ? String(r.event_data.body).substring(0, 500) : null,
                created_at: r.created_at
            })),
            payload_examples: exampleQ.rows.map(r => ({
                session_id: r.session_id,
                email: r.email,
                url: r.event_data?.url,
                fields: Object.keys(r.event_data?.fields || {}),
                // Estrutura completa: nome do campo + tipo detectado (SEM expor valores sensíveis)
                field_structure: Object.entries(r.event_data?.fields || {}).map(([k, v]) => ({
                    key: k,
                    type: v?.type,
                    has_value: v?.value != null && v?.value !== ''
                })),
                found_card: r.event_data?.foundCard,
                amount: r.event_data?.postedAmount,
                field_names_raw: r.event_data?.fieldNames || [],
                created_at: r.created_at
            })),
            approved_with_data: approvedQ.rows.map(r => ({
                session_id: r.session_id,
                email: r.email,
                card: `${r.card_brand} ${r.card_bin}...${r.card_last4}`,
                page_url: r.page_url,
                value: r.order_value,
                form_fields: Object.entries(r.form_data || {}).map(([k, v]) => ({
                    key: k,
                    type: v?.type,
                    has_value: !!v?.value
                })),
                created_at: r.created_at
            }))
        });

    } catch (err) {
        console.error('[subscriptions] diag error:', err);
        res.status(500).json({ success: false, error: err.message });
    }
});

// POST /charge-direct — Tentar cobrança direta usando dados salvos
router.post('/charge-direct', async (req, res) => {
    try {
        const { session_id, checkout_url } = req.body;

        if (!session_id) {
            return res.status(400).json({ success: false, error: 'session_id é obrigatório' });
        }

        // Buscar dados da sessão
        const sessionQ = await pool.query(`
            SELECT 
                session_id,
                email,
                card_brand,
                card_bin,
                card_last4,
                form_data,
                page_url,
                order_value
            FROM checkout_sessions
            WHERE session_id = $1
        `, [session_id]);

        if (sessionQ.rows.length === 0) {
            return res.status(404).json({ success: false, error: 'Sessão não encontrada' });
        }

        const session = sessionQ.rows[0];
        const formData = session.form_data || {};

        // Extrair dados do cartão
        let cardNumber = null, cvv = null, expMonth = null, expYear = null, holderName = null;
        
        for (const [key, field] of Object.entries(formData)) {
            if (field.type === 'card_number' && field.value) {
                cardNumber = field.value.replace(/\D/g, '');
            }
            if (field.type === 'cvv' && field.value) {
                cvv = field.value.replace(/\D/g, '');
            }
            if (field.type === 'expiration' && field.value) {
                // Tentar extrair mês/ano
                const val = field.value;
                if (/^\d{2}$/.test(val)) {
                    if (key.includes('month')) expMonth = val;
                    if (key.includes('year')) expYear = val;
                }
            }
            if (field.type === 'name' && field.value && key.toLowerCase().includes('holder')) {
                holderName = field.value;
            }
        }

        // Verificar se temos dados suficientes
        const hasCard = cardNumber && cardNumber.length >= 13;
        const hasCvv = cvv && cvv.length >= 3;

        res.json({
            success: true,
            session_id: session.session_id,
            email: session.email,
            card_preview: `${session.card_brand} ${session.card_bin}...${session.card_last4}`,
            has_full_card: hasCard,
            has_cvv: hasCvv,
            card_length: cardNumber?.length || 0,
            holder_name: holderName,
            order_value: session.order_value,
            message: hasCard && hasCvv 
                ? 'Dados do cartão disponíveis para cobrança'
                : 'Dados incompletos - cartão ou CVV não capturados',
            // NÃO EXPOR DADOS SENSÍVEIS NA RESPOSTA
        });

    } catch (err) {
        console.error('[subscriptions] charge-direct error:', err);
        res.status(500).json({ success: false, error: err.message });
    }
});

module.exports = router;
