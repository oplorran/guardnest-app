'use strict';

/**
 * Conferência diária com a API da PerfectPay.
 *
 * O webhook é a fonte principal, mas ele falha calado de vez em quando: em
 * 09/2026 perdeu 305 postbacks (uma coluna curta derrubava o INSERT e a resposta
 * saía 200, então a PerfectPay não reenviava), e produto novo às vezes vende
 * antes de o webhook estar configurado. Esta rotina fecha o buraco: puxa as
 * vendas do dia pela API, compara com o banco e REPROCESSA pelo próprio handler
 * do webhook o que faltar ou estiver com status velho.
 *
 * Passar pelo handler, e não gravar direto, é de propósito: entrega de acesso,
 * atribuição, ponte de crédito e afins ficam num lugar só. O handler é
 * idempotente (ON CONFLICT), então reprocessar o que já está certo não duplica.
 *
 * Limite conhecido: /v1/sales/get NÃO devolve `commission_amount` por afiliado
 * nem `affiliation_code` no formato do webhook — só `metadata.src` (o código) e
 * `commissions[].value`. Então a comissão de uma venda de afiliado recuperada
 * por aqui sai ESTIMADA, marcada com `_fonte`, igual ao histórico importado. É
 * raro (só quando o webhook falhou), e melhor que a venda não existir.
 */

const pool = require('../database');

const API_BASE = 'https://app.perfectpay.com.br/api';

// texto da API -> sale_status_enum do webhook (ver postbacks.js).
const STATUS_ENUM = {
    approved: 2, pending: 1, in_process: 3, in_mediation: 4, rejected: 5,
    cancelled: 6, refunded: 7, authorized: 8, charged_back: 9, completed: 10,
    checkout_error: 11, precheckout: 12, expired: 13, in_review: 16,
};
// e o status já mapeado que o banco guarda, pra comparar sem reprocessar à toa.
const STATUS_DB = {
    approved: 'approved', completed: 'approved', authorized: 'approved',
    refunded: 'refunded', charged_back: 'chargeback',
    cancelled: 'cancelled', rejected: 'rejected', expired: 'expired',
    in_review: 'review', pending: 'pending', in_process: 'review',
};

async function ppRequest(endpoint, body) {
    const token = process.env.PERFECTPAY_API_TOKEN;
    if (!token) throw new Error('PERFECTPAY_API_TOKEN não configurado');
    const res = await fetch(`${API_BASE}${endpoint}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(30000),
    });
    if (res.status === 429) { await new Promise((r) => setTimeout(r, 60000)); return ppRequest(endpoint, body); }
    if (!res.ok) throw new Error(`PerfectPay API ${res.status}: ${(await res.text()).slice(0, 160)}`);
    return res.json();
}

const first = (v) => (Array.isArray(v) ? (v[0] || {}) : (v || {}));

/**
 * Converte uma venda da API pro corpo que o handler do webhook espera.
 *
 * O array `commission` é remontado no formato do webhook. A API só dá o tipo
 * (1=produtor, 5 não aparece — vem como metadata.src) e o valor, então:
 *   - produtor (affiliation_type 1) vira type_enum 1, com o valor real;
 *   - se metadata.src é um PPA, cria a linha do afiliado (type_enum 5) com o
 *     código e o valor estimado ausente (null): o handler ainda grava a venda,
 *     e o painel usa o histórico. Marca `_fonte` pra não confundir com o real.
 */
function toWebhookBody(sale) {
    const cust = first(sale.customer);
    const plan = first(sale.plan);
    const md = sale.metadata || {};
    const src = String(md.src || '').trim();
    const ehPPA = /^PPA[0-9A-Z]{3,}$/i.test(src);

    const commission = [];
    for (const c of (sale.commissions || [])) {
        // A API traz produtor (1) e a PerfectPay (0). O afiliado (5) não vem
        // aqui — só como metadata.src. Preserva produtor e taxa com o valor real.
        const enumType = c.affiliation_type;
        commission.push({
            affiliation_type_enum: enumType,
            affiliation_type_enum_key: enumType === 1 ? 'producer' : (enumType === 0 ? 'platform' : 'affiliate'),
            commission_amount: c.value != null ? Number(c.value) : null,
            affiliation_code: null,
            _fonte: 'perfectpay_api',
        });
    }
    if (ehPPA && !commission.some((c) => c.affiliation_type_enum === 5)) {
        // Venda de afiliado: registra o código pra o mapa/painel enxergarem.
        // commission_amount fica null — a API não o dá; o painel estima.
        commission.unshift({
            affiliation_type_enum: 5,
            affiliation_type_enum_key: 'affiliate',
            affiliation_code: src.toUpperCase(),
            commission_amount: null,
            _fonte: 'perfectpay_api',
        });
    }

    return {
        token: process.env.PERFECTPAY_WEBHOOK_TOKEN || undefined,
        code: sale.transaction_token,
        sale_amount: Number(sale.value) || 0,
        sale_status_enum: STATUS_ENUM[sale.sale_status] ?? 0,
        sale_status_detail: sale.sale_status,
        payment_type_enum: sale.payment_type || 0,
        date_created: sale.date_created || null,
        date_approved: sale.date_approved || null,
        product: { code: sale.product_code || null, name: sale.product_name || 'Unknown Product' },
        plan: { code: plan.plan_code || null, name: plan.plan_name || null },
        customer: {
            full_name: cust.full_name || null,
            email: cust.email || null,
            phone_number: cust.phone || null,
            country: cust.country || null,
            state: cust.state || null,
            city: cust.city || null,
            language: cust.language || null,
        },
        metadata: md,
        _reconciled: true,
    };
}

/** Puxa TODAS as vendas de um intervalo, em todos os status que nos interessam. */
async function buscaVendas({ inicio, fim, status = [2, 7, 9, 16], maxPaginas = 400 }) {
    const out = [];
    for (const st of status) {
        for (let page = 1; page <= maxPaginas; page++) {
            const d = await ppRequest('/v1/sales/get', {
                start_date_sale: inicio, end_date_sale: fim, sale_status: [st], page, paginate: 100,
            });
            const vendas = (d.sales && d.sales.data) || [];
            out.push(...vendas);
            const totalPages = (d.sales && d.sales.total_pages) || 1;
            if (page >= totalPages || !vendas.length) break;
            await new Promise((r) => setTimeout(r, 500)); // respeita o rate limit
        }
    }
    return out;
}

/**
 * Confere um intervalo e reprocessa o que faltar.
 * @param {Function} handler  o handler do webhook (injetado pra evitar ciclo de require)
 */
async function reconcilia({ inicio, fim, handler, aplicar = true, status }) {
    const vendas = await buscaVendas({ inicio, fim, status });
    if (!vendas.length) return { vendas: 0, faltando: 0, statusVelho: 0, reprocessadas: 0, falhas: 0 };

    const ids = vendas.map((s) => 'PP_' + s.transaction_token);
    const { rows } = await pool.query(
        `SELECT transaction_id, status FROM transactions WHERE transaction_id = ANY($1)`, [ids]);
    const noBanco = new Map(rows.map((r) => [r.transaction_id, r.status]));

    const alvo = [];
    for (const s of vendas) {
        const id = 'PP_' + s.transaction_token;
        const querDb = STATUS_DB[s.sale_status];
        const temDb = noBanco.get(id);
        if (temDb === undefined) alvo.push({ s, motivo: 'faltando' });
        else if (querDb && temDb !== querDb && !(querDb === 'approved' && temDb === 'review')) {
            alvo.push({ s, motivo: 'status', de: temDb, para: querDb });
        }
    }

    const faltando = alvo.filter((a) => a.motivo === 'faltando').length;
    const statusVelho = alvo.filter((a) => a.motivo === 'status').length;
    let ok = 0; let falhas = 0;
    if (aplicar && handler) {
        for (const { s } of alvo) {
            const body = toWebhookBody(s);
            const req = {
                method: 'POST', headers: { 'content-type': 'application/json' }, body,
                query: {}, ip: '127.0.0.1', get(h) { return this.headers[String(h).toLowerCase()]; },
            };
            const res = {
                code: 200, status(c) { this.code = c; return this; },
                json() { return this; }, send() { return this; }, set() { return this; },
            };
            try { await handler(req, res); ok++; }
            catch (e) { falhas++; console.error('[reconcile] falhou', s.transaction_token, e.message); }
        }
    }
    return { vendas: vendas.length, faltando, statusVelho, reprocessadas: ok, falhas };
}

module.exports = { reconcilia, buscaVendas, toWebhookBody, ppRequest, STATUS_ENUM, STATUS_DB };
