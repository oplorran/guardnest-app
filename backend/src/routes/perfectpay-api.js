'use strict';

/**
 * Integração com API da PerfectPay
 * 
 * Endpoints:
 *   GET  /api/admin/perfectpay/subscriptions  — Lista assinaturas ativas
 *   GET  /api/admin/perfectpay/sales          — Lista vendas recentes
 *   POST /api/admin/perfectpay/test-auth      — Testa autenticação do token
 */

const express = require('express');
const router = express.Router();
const { authenticateToken } = require('../middleware');

const PERFECTPAY_API_BASE = 'https://app.perfectpay.com.br/api';

router.use(authenticateToken);

/**
 * Helper: faz request autenticado pra API da PerfectPay
 */
async function ppRequest(endpoint, body = {}) {
    const token = process.env.PERFECTPAY_API_TOKEN;
    if (!token) {
        throw new Error('PERFECTPAY_API_TOKEN não configurado');
    }

    const res = await fetch(`${PERFECTPAY_API_BASE}${endpoint}`, {
        method: 'POST',
        headers: {
            'Authorization': `Bearer ${token}`,
            'Content-Type': 'application/json',
            'Accept': 'application/json'
        },
        body: JSON.stringify(body)
    });

    if (!res.ok) {
        const text = await res.text();
        throw new Error(`PerfectPay API ${res.status}: ${text.substring(0, 200)}`);
    }

    return res.json();
}

/**
 * GET /subscriptions — Lista assinaturas do produtor
 * Query params: status (1-7), email, page
 */
router.get('/subscriptions', async (req, res) => {
    try {
        const { status, email, page = 1 } = req.query;

        const body = { page: parseInt(page) };
        if (status) body.subscription_status_enum = parseInt(status);
        if (email) body.customer_email = email;

        const data = await ppRequest('/v1/subscriptions/get', body);

        // Formatar resposta para o painel
        const subscriptions = (data.subscriptions?.data || []).map(sub => ({
            id: sub.id,
            customer_email: sub.customer?.email,
            customer_name: sub.customer?.full_name,
            product: sub.product?.name,
            plan: sub.plan?.name,
            amount: sub.subscription_amount,
            amount_float: sub.subscription_amount_float,
            currency: sub.currency_enum,
            status: sub.subscription_status_enum,
            status_detail: sub.subscription_status_detail,
            recurrence_type: sub.recurrent_type_enum,
            start_date: sub.start_date_recurrent,
            next_date: sub.next_date_recurrent,
            end_date: sub.end_date_recurrent,
            cancelled_date: sub.canceled_date,
            charges_made: sub.charges_made,
            payment_type: sub.payment_type_enum,
            installments: sub.installments
        }));

        res.json({
            success: true,
            total: data.subscriptions?.total_items || subscriptions.length,
            page: data.subscriptions?.current_page || 1,
            total_pages: data.subscriptions?.total_pages || 1,
            subscriptions
        });

    } catch (err) {
        console.error('[perfectpay] subscriptions error:', err.message);
        res.status(500).json({ success: false, error: err.message });
    }
});

/**
 * GET /sales — Lista vendas recentes
 * Query params: status[], email, start_date, end_date, page
 */
router.get('/sales', async (req, res) => {
    try {
        const { status, email, start_date, end_date, page = 1, limit = 50 } = req.query;

        const body = { 
            page: parseInt(page),
            paginate: parseInt(limit)
        };

        // Datas default: últimos 30 dias
        const now = new Date();
        const thirtyDaysAgo = new Date(now - 30 * 24 * 60 * 60 * 1000);
        body.start_date_sale = start_date || thirtyDaysAgo.toISOString().split('T')[0];
        body.end_date_sale = end_date || now.toISOString().split('T')[0];

        if (status) body.sale_status = Array.isArray(status) ? status.map(Number) : [parseInt(status)];
        if (email) body.email = email;

        const data = await ppRequest('/v1/sales/get', body);

        const sales = (data.sales?.data || []).map(sale => ({
            transaction_token: sale.transaction_token,
            status: sale.sale_status,
            payment_type: sale.payment_type,
            date_created: sale.date_created,
            date_approved: sale.date_approved,
            currency: sale.currency_enum,
            customer_email: sale.customer?.email,
            customer_name: sale.customer?.full_name,
            product: sale.product?.name,
            plan: sale.plan?.name,
            amount: sale.sale_amount,
            commissions: sale.commissions
        }));

        res.json({
            success: true,
            total: data.sales?.total_items || sales.length,
            page: data.sales?.current_page || 1,
            total_pages: data.sales?.total_pages || 1,
            sales
        });

    } catch (err) {
        console.error('[perfectpay] sales error:', err.message);
        res.status(500).json({ success: false, error: err.message });
    }
});

/**
 * POST /test-auth — Testa se o token está funcionando
 */
router.post('/test-auth', async (req, res) => {
    try {
        const token = process.env.PERFECTPAY_API_TOKEN;
        if (!token) {
            return res.json({ 
                success: false, 
                configured: false,
                error: 'PERFECTPAY_API_TOKEN não configurado no Railway' 
            });
        }

        // Tenta buscar 1 assinatura pra testar
        const data = await ppRequest('/v1/subscriptions/get', { page: 1 });

        res.json({
            success: true,
            configured: true,
            total_subscriptions: data.subscriptions?.total_items || 0
        });

    } catch (err) {
        res.json({
            success: false,
            configured: true,
            error: err.message
        });
    }
});

/**
 * GET /summary — Resumo de assinaturas por status
 */
router.get('/summary', async (req, res) => {
    try {
        const token = process.env.PERFECTPAY_API_TOKEN;
        if (!token) {
            return res.json({
                success: false,
                configured: false,
                error: 'Token não configurado'
            });
        }

        // Buscar contagem por status (1=trial, 2=active, 3=cancelled, etc)
        const statusNames = {
            1: 'trial',
            2: 'active',
            3: 'cancelled',
            4: 'awaiting_payment',
            5: 'expired',
            6: 'in_mediation',
            7: 'finished'
        };

        const counts = {};
        let totalActive = 0;
        let totalMRR = 0;

        // Busca assinaturas ativas pra calcular MRR
        const activeData = await ppRequest('/v1/subscriptions/get', { 
            subscription_status_enum: 2,
            page: 1 
        });

        const activeSubs = activeData.subscriptions?.data || [];
        totalActive = activeData.subscriptions?.total_items || activeSubs.length;

        // Calcula MRR das assinaturas ativas
        for (const sub of activeSubs) {
            const amount = parseFloat(sub.subscription_amount_float) || 0;
            // Normaliza pra mensal baseado no tipo de recorrência
            let monthlyAmount = amount;
            switch (sub.recurrent_type_enum) {
                case '7 Dias': monthlyAmount = amount * 4; break;
                case '15 Dias': monthlyAmount = amount * 2; break;
                case 'Trimestral': monthlyAmount = amount / 3; break;
                case 'Semestral': monthlyAmount = amount / 6; break;
                case 'Anual': monthlyAmount = amount / 12; break;
            }
            totalMRR += monthlyAmount;
        }

        res.json({
            success: true,
            configured: true,
            active_subscriptions: totalActive,
            mrr: totalMRR.toFixed(2),
            sample_subscriptions: activeSubs.slice(0, 5).map(s => ({
                email: s.customer?.email,
                product: s.product?.name,
                amount: s.subscription_amount,
                next_date: s.next_date_recurrent,
                charges_made: s.charges_made
            }))
        });

    } catch (err) {
        console.error('[perfectpay] summary error:', err.message);
        res.status(500).json({ success: false, error: err.message });
    }
});

module.exports = router;
