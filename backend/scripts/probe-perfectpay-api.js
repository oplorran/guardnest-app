#!/usr/bin/env node
/**
 * Sondagem da API da PerfectPay — descobre endpoints disponíveis
 *
 * Testa TODOS os endpoints possíveis da API da PerfectPay pra descobrir
 * se existe algum que permita cobrar um cliente usando dados salvos (token,
 * sale_code, customer_id, etc).
 *
 * Uso:
 *   node scripts/probe-perfectpay-api.js
 *   node scripts/probe-perfectpay-api.js --sale=PP_XXXXXX    # testa com sale code real
 *   node scripts/probe-perfectpay-api.js --email=x@y.com     # testa com email real
 *   node scripts/probe-perfectpay-api.js --verbose            # mostra body completo das respostas
 *
 * Env:
 *   PERFECTPAY_API_TOKEN  — token da API (mesmo do perfectpay-api.js)
 */

require('dotenv').config();

const args = process.argv.slice(2);
const SALE_CODE = (args.find(a => a.startsWith('--sale=')) || '').split('=')[1] || '';
const EMAIL = (args.find(a => a.startsWith('--email=')) || '').split('=')[1] || '';
const VERBOSE = args.includes('--verbose');
const TOKEN = process.env.PERFECTPAY_API_TOKEN;

if (!TOKEN) {
    console.error('❌ PERFECTPAY_API_TOKEN não configurado. Configure no .env ou como env var.');
    process.exit(1);
}

const BASE = 'https://app.perfectpay.com.br/api';
const BASE_ALT = 'https://api.perfectpay.com.br'; // Domínio alternativo

// ═══════════════════════════════════════════════════════════
// Endpoints a sondar (baseado em padrões da indústria de
// plataformas de pagamento brasileiras + API pública da PP)
// ═══════════════════════════════════════════════════════════

const ENDPOINTS = [
    // ── Vendas (já sabemos que funcionam) ──
    { method: 'POST', path: '/v1/sales/get', body: { page: 1, paginate: 1 }, desc: 'Listar vendas (controle)' },

    // ── Cobrança / Charge (o que queremos descobrir) ──
    { method: 'POST', path: '/v1/charges/create', body: { sale_code: SALE_CODE || 'TEST' }, desc: '🔥 Criar cobrança' },
    { method: 'POST', path: '/v1/charges/get', body: { page: 1 }, desc: 'Listar cobranças' },
    { method: 'POST', path: '/v1/charge/create', body: { sale_code: SALE_CODE || 'TEST' }, desc: '🔥 Criar cobrança (singular)' },
    { method: 'POST', path: '/v1/sales/charge', body: { sale_code: SALE_CODE || 'TEST' }, desc: '🔥 Cobrar venda existente' },
    { method: 'POST', path: '/v1/sales/recharge', body: { sale_code: SALE_CODE || 'TEST' }, desc: '🔥 Recobrança de venda' },
    { method: 'POST', path: '/v1/sales/create', body: { email: EMAIL || 'test@test.com' }, desc: '🔥 Criar venda manual' },
    { method: 'POST', path: '/v1/sales/upsell', body: { sale_code: SALE_CODE || 'TEST' }, desc: '🔥 Upsell via API' },

    // ── Cliente / Customer ──
    { method: 'POST', path: '/v1/customers/get', body: { page: 1, paginate: 1 }, desc: 'Listar clientes' },
    { method: 'POST', path: '/v1/customers/search', body: { email: EMAIL || 'test@test.com' }, desc: 'Buscar cliente por email' },
    { method: 'POST', path: '/v1/customer/get', body: { email: EMAIL || 'test@test.com' }, desc: 'Buscar cliente (singular)' },
    { method: 'POST', path: '/v1/customers/cards', body: { email: EMAIL || 'test@test.com' }, desc: '🔥 Cartões salvos do cliente' },
    { method: 'POST', path: '/v1/customers/tokens', body: { email: EMAIL || 'test@test.com' }, desc: '🔥 Tokens do cliente' },

    // ── Assinaturas ──
    { method: 'POST', path: '/v1/subscriptions/get', body: { page: 1, paginate: 1 }, desc: 'Listar assinaturas (controle)' },
    { method: 'POST', path: '/v1/subscriptions/create', body: { email: EMAIL || 'test@test.com' }, desc: '🔥 Criar assinatura' },
    { method: 'POST', path: '/v1/subscriptions/charge', body: {}, desc: '🔥 Cobrar assinatura' },
    { method: 'POST', path: '/v1/subscriptions/cancel', body: {}, desc: 'Cancelar assinatura' },
    { method: 'POST', path: '/v1/subscriptions/renew', body: {}, desc: '🔥 Renovar assinatura' },

    // ── Pagamento direto / Payment ──
    { method: 'POST', path: '/v1/payment/create', body: { email: EMAIL || 'test@test.com' }, desc: '🔥 Criar pagamento' },
    { method: 'POST', path: '/v1/payment/charge', body: {}, desc: '🔥 Cobrar pagamento' },
    { method: 'POST', path: '/v1/payment/process', body: {}, desc: '🔥 Processar pagamento' },
    { method: 'POST', path: '/v1/payments/create', body: {}, desc: '🔥 Criar pagamento (plural)' },
    { method: 'POST', path: '/v1/payments/get', body: { page: 1 }, desc: 'Listar pagamentos' },

    // ── Checkout / Link ──
    { method: 'POST', path: '/v1/checkout/create', body: {}, desc: '🔥 Criar checkout link' },
    { method: 'POST', path: '/v1/checkout/get', body: { page: 1 }, desc: 'Listar checkouts' },
    { method: 'POST', path: '/v1/checkout-links/create', body: {}, desc: '🔥 Criar link de checkout' },
    { method: 'POST', path: '/v1/checkout-links/get', body: { page: 1 }, desc: 'Listar links de checkout' },
    { method: 'POST', path: '/v1/links/create', body: {}, desc: '🔥 Criar link de pagamento' },
    { method: 'POST', path: '/v1/links/personalized', body: { email: EMAIL || 'test@test.com' }, desc: '🔥 Link personalizado (pré-preenchido)' },

    // ── Transação / Transaction ──
    { method: 'POST', path: '/v1/transactions/get', body: { page: 1 }, desc: 'Listar transações' },
    { method: 'POST', path: '/v1/transaction/get', body: { transaction_token: SALE_CODE || 'TEST' }, desc: 'Buscar transação' },

    // ── Produto ──
    { method: 'POST', path: '/v1/products/get', body: { page: 1 }, desc: 'Listar produtos' },
    { method: 'POST', path: '/v1/plans/get', body: { page: 1 }, desc: 'Listar planos' },

    // ── Webhook / Notificação ──
    { method: 'POST', path: '/v1/webhooks/get', body: {}, desc: 'Listar webhooks' },
    { method: 'POST', path: '/v1/notifications/get', body: {}, desc: 'Listar notificações' },

    // ── Reembolso ──
    { method: 'POST', path: '/v1/refunds/create', body: { sale_code: SALE_CODE || 'TEST' }, desc: 'Criar reembolso' },
    { method: 'POST', path: '/v1/refunds/get', body: { page: 1 }, desc: 'Listar reembolsos' },
    { method: 'POST', path: '/v1/sales/refund', body: { sale_code: SALE_CODE || 'TEST' }, desc: 'Reembolsar venda' },

    // ── Comissão / Afiliado ──
    { method: 'POST', path: '/v1/affiliates/get', body: { page: 1 }, desc: 'Listar afiliados' },
    { method: 'POST', path: '/v1/commissions/get', body: { page: 1 }, desc: 'Listar comissões' },

    // ── API v2 (possível versão mais nova) ──
    { method: 'POST', path: '/v2/sales/get', body: { page: 1 }, desc: 'V2: Listar vendas' },
    { method: 'POST', path: '/v2/charges/create', body: {}, desc: '🔥 V2: Criar cobrança' },
    { method: 'POST', path: '/v2/customers/get', body: { page: 1 }, desc: 'V2: Listar clientes' },
    { method: 'POST', path: '/v2/payments/create', body: {}, desc: '🔥 V2: Criar pagamento' },

    // ── Endpoints GET (alguns podem ser GET) ──
    { method: 'GET', path: '/v1/account', body: null, desc: 'Info da conta' },
    { method: 'GET', path: '/v1/balance', body: null, desc: 'Saldo' },
    { method: 'GET', path: '/v1/me', body: null, desc: 'Info do usuário' },
    { method: 'GET', path: '/v1/products', body: null, desc: 'Produtos (GET)' },
    { method: 'GET', path: '/v1/sales', body: null, desc: 'Vendas (GET)' },

    // ── Domínio alternativo (api.perfectpay.com.br) ──
    { method: 'POST', path: '/v1/sales/get', body: { page: 1, paginate: 1 }, base: BASE_ALT, desc: '[ALT] Listar vendas' },
    { method: 'POST', path: '/v1/charges/create', body: {}, base: BASE_ALT, desc: '[ALT] 🔥 Criar cobrança' },
    { method: 'POST', path: '/v1/customers/get', body: { page: 1 }, base: BASE_ALT, desc: '[ALT] Listar clientes' },
];

// ═══════════════════════════════════════════════════════════
// Runner
// ═══════════════════════════════════════════════════════════

async function probe(endpoint) {
    const base = endpoint.base || BASE;
    const url = base + endpoint.path;
    const opts = {
        method: endpoint.method,
        headers: {
            'Authorization': `Bearer ${TOKEN}`,
            'Content-Type': 'application/json',
            'Accept': 'application/json'
        }
    };

    if (endpoint.method === 'POST' && endpoint.body) {
        opts.body = JSON.stringify(endpoint.body);
    }

    try {
        const res = await fetch(url, opts);
        const text = await res.text();

        let json = null;
        try { json = JSON.parse(text); } catch (e) {}

        return {
            ...endpoint,
            status: res.status,
            ok: res.ok,
            body: json || text.slice(0, 500),
            isJson: !!json,
            hasData: json && (json.data || json.sales || json.subscriptions || json.customers || json.products || json.charges || json.payments),
            needsParams: res.status === 422 || (json && json.errors) || (json && json.message && /required|missing|invalid|validation/i.test(json.message)),
            isNotFound: res.status === 404 || (json && /not found|not_found|route.*not/i.test(JSON.stringify(json))),
            isAuth: res.status === 401 || res.status === 403,
        };
    } catch (err) {
        return { ...endpoint, status: 0, error: err.message, ok: false };
    }
}

async function main() {
    console.log('═══════════════════════════════════════════════════════════════');
    console.log('  SONDAGEM DA API PERFECTPAY');
    console.log('═══════════════════════════════════════════════════════════════');
    console.log(`  Token: ${TOKEN.slice(0, 8)}...${TOKEN.slice(-4)}`);
    console.log(`  Sale code: ${SALE_CODE || '(nenhum — use --sale=PP_XXXXX)'}`);
    console.log(`  Email: ${EMAIL || '(nenhum — use --email=x@y.com)'}`);
    console.log(`  Verbose: ${VERBOSE}`);
    console.log(`  Endpoints a testar: ${ENDPOINTS.length}`);
    console.log('═══════════════════════════════════════════════════════════════\n');

    const results = {
        found: [],       // Endpoint existe e retornou dados
        needsParams: [], // Endpoint EXISTE mas precisa de parâmetros corretos
        notFound: [],    // 404 / endpoint não existe
        authFail: [],    // 401/403 — token não tem permissão
        error: [],       // Erro de rede
    };

    for (let i = 0; i < ENDPOINTS.length; i++) {
        const ep = ENDPOINTS[i];
        const label = `[${i + 1}/${ENDPOINTS.length}]`;

        process.stdout.write(`${label} ${ep.method} ${ep.path}... `);

        const r = await probe(ep);

        if (r.error) {
            console.log(`❌ ERRO: ${r.error}`);
            results.error.push(r);
        } else if (r.isNotFound) {
            console.log(`⬜ 404 (não existe)`);
            results.notFound.push(r);
        } else if (r.isAuth) {
            console.log(`🔒 ${r.status} (sem permissão)`);
            results.authFail.push(r);
        } else if (r.needsParams) {
            console.log(`🟡 ${r.status} EXISTE! Precisa de parâmetros corretos ← ← ←`);
            results.needsParams.push(r);
        } else if (r.ok || r.hasData) {
            console.log(`✅ ${r.status} FUNCIONA!`);
            results.found.push(r);
        } else {
            console.log(`🔸 ${r.status}`);
            // Classifica baseado no status
            if (r.status >= 400 && r.status < 500) results.needsParams.push(r);
            else results.error.push(r);
        }

        if (VERBOSE && r.body) {
            const bodyStr = typeof r.body === 'string' ? r.body : JSON.stringify(r.body, null, 2);
            console.log(`   └─ ${bodyStr.slice(0, 300)}`);
        }

        // Delay pra não bater rate-limit
        await new Promise(r => setTimeout(r, 300));
    }

    // ═══════════════════════════════════════════════════════════
    // Relatório
    // ═══════════════════════════════════════════════════════════
    console.log('\n\n═══════════════════════════════════════════════════════════════');
    console.log('  RELATÓRIO');
    console.log('═══════════════════════════════════════════════════════════════\n');

    if (results.found.length) {
        console.log(`✅ ENDPOINTS QUE FUNCIONAM (${results.found.length}):`);
        results.found.forEach(r => {
            console.log(`   ${r.method} ${r.path} — ${r.desc}`);
            if (VERBOSE) console.log(`   └─ ${JSON.stringify(r.body).slice(0, 200)}`);
        });
        console.log();
    }

    if (results.needsParams.length) {
        console.log(`🟡 ENDPOINTS QUE EXISTEM MAS PRECISAM DE PARÂMETROS (${results.needsParams.length}):`);
        console.log(`   ──── ESTES SÃO OS MAIS IMPORTANTES! ────`);
        results.needsParams.forEach(r => {
            console.log(`   ${r.method} ${r.path} — ${r.desc} (${r.status})`);
            const bodyStr = typeof r.body === 'string' ? r.body : JSON.stringify(r.body);
            console.log(`   └─ ${bodyStr.slice(0, 300)}`);
        });
        console.log();
    }

    if (results.authFail.length) {
        console.log(`🔒 ENDPOINTS COM BLOQUEIO DE PERMISSÃO (${results.authFail.length}):`);
        results.authFail.forEach(r => {
            console.log(`   ${r.method} ${r.path} — ${r.desc}`);
        });
        console.log();
    }

    console.log(`⬜ Endpoints que não existem (404): ${results.notFound.length}`);
    console.log(`❌ Erros de rede: ${results.error.length}`);

    // Recomendação
    console.log('\n═══════════════════════════════════════════════════════════════');
    console.log('  PRÓXIMOS PASSOS');
    console.log('═══════════════════════════════════════════════════════════════');

    if (results.needsParams.some(r => r.path.includes('charge') || r.path.includes('payment'))) {
        console.log('  🔥 EXISTE endpoint de cobrança! Próximo passo:');
        console.log('     1. Estudar o erro retornado pra entender os parâmetros necessários');
        console.log('     2. Montar um payload com sale_code + product_code reais');
        console.log('     3. Testar cobrança com um e-mail de teste');
    } else if (results.found.some(r => r.path.includes('customer'))) {
        console.log('  📇 API de clientes existe. Pode ter dados de token/cartão.');
        console.log('     Próximo: buscar cliente por email e ver os campos retornados.');
    } else {
        console.log('  ⚠️ Nenhum endpoint de cobrança encontrado nesta sondagem.');
        console.log('     Alternativas:');
        console.log('     A) Contatar suporte PerfectPay perguntando sobre API de cobrança recorrente');
        console.log('     B) Usar o charge-worker.js (browser automation) como fallback');
        console.log('     C) Analisar os dados do interceptor pra entender o fluxo interno');
    }

    console.log();
}

main().catch(err => {
    console.error('Erro fatal:', err);
    process.exit(1);
});
