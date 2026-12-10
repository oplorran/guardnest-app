'use strict';

/**
 * Recorrências da Paggins: assinaturas, cobranças do dia, renovação, previsão,
 * coortes, receita líquida, alertas e saúde dos dados.
 *
 * Na Paggins só alguns produtos são assinatura semanal. O webhook marca a
 * renovação (isSubscriptionRenewal) mas não traz um id de assinatura na
 * primeira cobrança, então a assinatura aqui é o par e-mail + produto, e a
 * renovação é deduzida pela sequência: a segunda cobrança paga do mesmo par é
 * a 1ª renovação, a terceira é a 2ª, e assim por diante.
 *
 * Status, como chegam no banco (postbacks.js reescreve o MESMO pedido):
 *   approved            cobrança paga
 *   refunded/chargeback cobrança paga e depois estornada
 *   cancelled           com paidAmount > 0: paga e a assinatura foi cancelada
 *                       (updated_at). Quando o cancelamento vem segundos depois
 *                       da cobrança é a Paggins encerrando a recorrência de um
 *                       upsell pontual, não churn de assinante.
 *                       com status FAILED/REFUSED (paidAmount 0): cobrança
 *                       recusada — tentativa, não pagamento nem cancelamento.
 *   pending_payment     pedido criado e nunca pago (tentativa)
 *
 * Situações de uma assinatura:
 *   ativa      próxima cobrança (última + ciclo) ainda não passou
 *   atraso     próxima já passou, há menos de 2 ciclos
 *   perdida    mais de 2 ciclos sem pagar
 *   cancelada  Paggins mandou order.cancelled depois da última paga
 *   estornada  última cobrança virou reembolso/chargeback
 *
 * Dinheiro: preço em dólar (originalPrice) e comissão do afiliado em dólar
 * (affiliateCommission ÷ totalAmount × originalPrice). Renovação sem código de
 * afiliado herda a taxa da primeira cobrança daquela assinatura. "Casa" é o que
 * sobra depois da comissão.
 *
 * Uma consulta só (pedidos Paggins dos últimos 120 dias) e o resto em memória.
 */

const pool = require('../database');
const poolLeitura = pool.leitura || pool;

const TZ = 'America/Sao_Paulo';
const DIA_MS = 864e5;
const GRACA_DIAS = 3;        // renovação conta como "venceu" só depois disto
const AMOSTRA_MIN = 20;      // taxa por ciclo só com esta amostra; senão, geral
const SEMANAS_PREVISAO = 8;
const CANCEL_IMEDIATO_MS = 60 * 60 * 1000; // cancelado até 1 h após pagar = upsell pontual
const Z = 1.96;              // intervalo de 95% nas taxas

function diaSP(d) {
    return new Date(d).toLocaleDateString('en-CA', { timeZone: TZ });
}
function horaSP(d) {
    return new Date(d).toLocaleTimeString('pt-BR', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false });
}
function horaInt(d) {
    return Number(new Date(d).toLocaleTimeString('en-US', { timeZone: TZ, hour: '2-digit', hour12: false }).slice(0, 2)) % 24;
}
// Soma dias a um 'YYYY-MM-DD' no calendário de Brasília.
function somaDia(iso, n) {
    const [y, m, d] = iso.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d + n, 15)).toLocaleDateString('en-CA', { timeZone: TZ });
}
function segundaDe(iso) {
    const [y, m, d] = iso.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d, 15));
    const wd = dt.getUTCDay();
    dt.setUTCDate(dt.getUTCDate() + (wd === 0 ? -6 : 1 - wd));
    return dt.toLocaleDateString('en-CA', { timeZone: TZ });
}
const r2 = (n) => Math.round((n || 0) * 100) / 100;
const r1 = (n) => Math.round((n || 0) * 10) / 10;
const soma = (l, f) => l.reduce((t, x) => t + (f(x) || 0), 0);

async function linhas(dias) {
    const { rows } = await poolLeitura.query(`
        SELECT t.transaction_id, t.status, t.created_at, t.updated_at,
               LOWER(COALESCE(
                   NULLIF(t.raw_data::jsonb #>> '{_paggins,data,customer,email}', ''),
                   NULLIF(t.raw_data::jsonb #>> '{customer,email}', ''),
                   NULLIF(t.email, ''))) AS email,
               COALESCE(
                   NULLIF(t.raw_data::jsonb #>> '{_paggins,data,customer,fullName}', ''),
                   NULLIF(t.raw_data::jsonb #>> '{customer,fullName}', ''),
                   NULLIF(t.name, '')) AS cliente,
               btrim(regexp_replace(COALESCE(
                   NULLIF(t.raw_data::jsonb #>> '{_paggins,data,productName}', ''),
                   NULLIF(t.raw_data::jsonb #>> '{productName}', ''),
                   NULLIF(t.product, ''), 'Sem nome'), '[[:space:]]+', ' ', 'g')) AS produto,
               CASE
                 WHEN (t.raw_data::jsonb #>> '{_paggins,data,originalPrice}') ~ '^[0-9]+(\\.[0-9]+)?$'
                   THEN (t.raw_data::jsonb #>> '{_paggins,data,originalPrice}')::numeric
                 WHEN (t.raw_data::jsonb #>> '{originalPrice}') ~ '^[0-9]+(\\.[0-9]+)?$'
                   THEN (t.raw_data::jsonb #>> '{originalPrice}')::numeric
                 WHEN t.value ~ '^[0-9]+(\\.[0-9]+)?$' THEN t.value::numeric
                 ELSE 0 END::float8 AS preco,
               -- Comissão do afiliado em dólar: taxa local × preço em dólar.
               CASE
                 WHEN COALESCE(t.raw_data::jsonb #>> '{_paggins,data,affiliateCode}', '') <> ''
                  AND (t.raw_data::jsonb #>> '{_paggins,data,affiliateCommission}') ~ '^[0-9]+(\\.[0-9]+)?$'
                  AND (t.raw_data::jsonb #>> '{_paggins,data,totalAmount}') ~ '^[0-9]+(\\.[0-9]+)?$'
                  AND (t.raw_data::jsonb #>> '{_paggins,data,totalAmount}')::numeric > 0
                  AND (t.raw_data::jsonb #>> '{_paggins,data,originalPrice}') ~ '^[0-9]+(\\.[0-9]+)?$'
                   THEN (t.raw_data::jsonb #>> '{_paggins,data,originalPrice}')::numeric
                        * LEAST((t.raw_data::jsonb #>> '{_paggins,data,affiliateCommission}')::numeric
                                / (t.raw_data::jsonb #>> '{_paggins,data,totalAmount}')::numeric, 1)
                 ELSE NULL END::float8 AS comissao,
               (t.funnel_source = 'credit_recharge'
                OR COALESCE(t.raw_data::jsonb #>> '{_paggins,data,productName}',
                            t.raw_data::jsonb #>> '{productName}', '') ~* 'credit') AS credito,
               UPPER(COALESCE(t.raw_data::jsonb #>> '{_paggins,data,orderType}',
                              t.raw_data::jsonb #>> '{orderType}', '')) AS tipo,
               COALESCE(t.raw_data::jsonb #>> '{_paggins,event}', '') AS evento,
               UPPER(COALESCE(t.raw_data::jsonb #>> '{_paggins,data,status}', '')) AS status_pg,
               CASE WHEN (t.raw_data::jsonb #>> '{_paggins,data,paidAmount}') ~ '^[0-9]+(\\.[0-9]+)?$'
                    THEN (t.raw_data::jsonb #>> '{_paggins,data,paidAmount}')::numeric ELSE NULL END::float8 AS pago_pg,
               CASE WHEN (t.raw_data::jsonb #>> '{_paggins,data,orderNumber}') ~ '^[0-9]+$'
                    THEN (t.raw_data::jsonb #>> '{_paggins,data,orderNumber}')::int ELSE NULL END AS numero,
               COALESCE(NULLIF(t.raw_data::jsonb #>> '{_paggins,data,affiliateCode}', ''),
                        NULLIF(t.raw_data::jsonb #>> '{affiliateCode}', ''), '') AS cod,
               lower(COALESCE(t.raw_data::jsonb #>> '{_paggins,data,isSubscriptionRenewal}',
                              t.raw_data::jsonb #>> '{isSubscriptionRenewal}', '')) IN ('true', 't', '1') AS flag_renov,
               NULLIF(COALESCE(t.raw_data::jsonb #>> '{_paggins,data,subscriptionId}',
                               t.raw_data::jsonb #>> '{subscriptionId}', ''), '') AS sub_id
          FROM transactions t
         WHERE t.transaction_id LIKE 'PP_PG_%'
           AND t.status IN ('approved', 'refunded', 'chargeback', 'cancelled', 'pending_payment', 'unknown')
           AND t.created_at > NOW() - ($1::int * INTERVAL '1 day')
         ORDER BY t.created_at`, [dias]);
    return rows;
}

/** O pedido foi pago? (cancelado com paidAmount > 0 foi pago e depois cancelado) */
function pagou(r) {
    if (r.status === 'approved' || r.status === 'refunded' || r.status === 'chargeback') return true;
    if (r.status === 'cancelled') {
        if (/FAILED|REFUSED|DECLINED|REJECTED/.test(r.status_pg || '')) return false;
        if (r.pago_pg != null) return r.pago_pg > 0;
        return r.status_pg === 'CANCELLED';
    }
    return false;
}
/** Tentativa que não virou pagamento: recusada, pendente, criada e abandonada. */
function tentativaFalha(r) {
    return !pagou(r);
}

/**
 * Catálogo de produtos vistos nos pedidos, com o que indica recorrência.
 */
function catalogo(rows) {
    const porProduto = new Map();
    const vistos = new Map();
    for (const r of rows) {
        if (r.credito) continue;
        const p = porProduto.get(r.produto) || { produto: r.produto, pedidos: 0, clientes: new Set(), renovacoes: 0, renovFlag: 0, cancelamentos: 0, preco: 0 };
        porProduto.set(r.produto, p);
        if (!pagou(r)) continue;
        if (r.status === 'cancelled') p.cancelamentos++;
        p.pedidos++;
        if (Number(r.preco) > 0) p.preco = Number(r.preco);
        if (r.flag_renov) p.renovFlag++;
        if (!r.email) continue;
        p.clientes.add(r.email);
        const k = r.email + '|' + r.produto;
        const n = (vistos.get(k) || 0) + 1;
        vistos.set(k, n);
        if (n > 1) p.renovacoes++;
    }
    return [...porProduto.values()]
        .map((p) => ({ produto: p.produto, pedidos: p.pedidos, clientes: p.clientes.size, renovacoes: p.renovacoes, renovFlag: p.renovFlag, cancelamentos: p.cancelamentos, preco: r2(p.preco) }))
        .sort((a, b) => b.pedidos - a.pedidos);
}

function detectaRecorrentes(cat) {
    const comFlag = cat.filter((p) => p.renovFlag > 0);
    if (comFlag.length) return new Set(comFlag.map((p) => p.produto));
    return new Set(cat.filter((p) => p.renovacoes >= 3 && p.clientes > 0 && p.renovacoes / p.clientes >= 0.05).map((p) => p.produto));
}

// Intervalo de confiança (Wilson) de uma proporção, pra previsão pessimista/otimista.
function intervalo(k, n) {
    if (!n) return { p: null, lo: null, hi: null };
    const p = k / n, z2 = Z * Z;
    const den = 1 + z2 / n;
    const centro = (p + z2 / (2 * n)) / den;
    const meia = (Z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / den;
    return { p, lo: Math.max(0, centro - meia), hi: Math.min(1, centro + meia) };
}

/** Família do produto sem o sufixo de desconto ("Gram Detect | 2027 - 50%" → "Gram Detect | 2027"). */
function familia(produto) {
    const m = /^(.*?)\s*[-–—]\s*(\d{1,2})\s*%\s*$/.exec(produto);
    return m ? { base: m[1].trim(), desconto: Number(m[2]) } : { base: produto, desconto: 0 };
}

function calcula(rows, { ciclo = 7, agora = new Date(), produtos = null, contatos = {} } = {}) {
    const hoje = diaSP(agora);
    const ontem = somaDia(hoje, -1);
    const horaAgora = horaSP(agora);
    const limiteVencida = agora.getTime() - GRACA_DIAS * DIA_MS;
    const limite30 = agora.getTime() - 30 * DIA_MS;

    const cat = catalogo(rows);
    const marcados = Array.isArray(produtos) && produtos.length ? new Set(produtos) : null;
    const detectados = detectaRecorrentes(cat);
    const recorrentes = marcados || detectados;
    const origemLista = marcados ? 'marcados' : 'detectados';

    // ---- agrupa em assinaturas ----
    const subs = new Map();
    const diag = { eventos: {}, tipos: {}, flagRenov: 0, comSubId: 0, linhas: rows.length, credito: 0, semEmail: 0, pontuais: 0, tentativas: 0 };
    let numeroMax = 0; const numeros = new Set();
    for (const r of rows) {
        diag.eventos[r.evento || '(vazio)'] = (diag.eventos[r.evento || '(vazio)'] || 0) + 1;
        diag.tipos[r.tipo || '(vazio)'] = (diag.tipos[r.tipo || '(vazio)'] || 0) + 1;
        if (r.flag_renov) diag.flagRenov++;
        if (r.sub_id) diag.comSubId++;
        if (r.numero) { numeros.add(r.numero); if (r.numero > numeroMax) numeroMax = r.numero; }
        if (r.credito) { diag.credito++; continue; }
        if (!r.email) { diag.semEmail++; continue; }
        if (!recorrentes.has(r.produto)) { diag.pontuais++; continue; }
        const k = r.email + '|' + r.produto;
        let s = subs.get(k);
        if (!s) {
            s = { email: r.email, cliente: r.cliente || '', produto: r.produto, cobrancas: [], tentativas: [], cancelada_em: null, cod: '' };
            subs.set(k, s);
        }
        if (!s.cliente && r.cliente) s.cliente = r.cliente;
        if (!s.cod && r.cod) s.cod = r.cod;
        if (!pagou(r)) {
            diag.tentativas++;
            s.tentativas.push({ em: new Date(r.updated_at || r.created_at), status: r.status_pg || r.status });
            continue;
        }
        const em = new Date(r.created_at);
        if (r.status === 'cancelled') {
            const cem = new Date(r.updated_at || r.created_at);
            if (!s.cancelada_em || cem > s.cancelada_em) s.cancelada_em = cem;
        }
        s.cobrancas.push({
            em, preco: Number(r.preco) || 0, comissao: r.comissao == null ? null : Number(r.comissao),
            status: r.status, tipo: r.tipo, flag_renov: r.flag_renov, hora: horaInt(em),
        });
    }

    // ---- por assinatura ----
    const lista = [];
    const porDia = new Map();
    const diaDe = (d) => {
        let x = porDia.get(d);
        if (!x) { x = { d, novas: 0, novasV: 0, novasC: 0, renov: 0, renovV: 0, renovC: 0, canc: 0, cancImed: 0, estornos: 0, estornosRenov: 0, estornosV: 0, tentativas: 0 }; porDia.set(d, x); }
        return x;
    };
    const venceu = [], renovou = [];
    const gaps = [];                 // dias entre cobranças consecutivas
    const atrasoRecup = { total: 0, d0: 0, d1: 0, d2: 0, d3: 0, d4: 0 }; // quando a renovação chegou, com quantos dias de atraso
    let venceu30 = 0, renovou30 = 0;
    const r1Prod = new Map(), r1Af = new Map();
    const conta = (m, k, pg) => { const x = m.get(k) || { venceram: 0, renovaram: 0 }; x.venceram++; if (pg) x.renovaram++; m.set(k, x); };
    const horasHoje = new Array(24).fill(0), horasOntem = new Array(24).fill(0);
    const horasHojeV = new Array(24).fill(0), horasOntemV = new Array(24).fill(0);
    const eventos = [];              // pra abrir "quem renovou/cancelou naquele dia"
    const limiteEventos = agora.getTime() - 30 * DIA_MS;
    // Vencimentos por dia (passado): cada cobrança paga marca um vencimento em
    // em + ciclo. Com o realizado do dia, dá "entrou X de Y previstas".
    const vencDia = new Map();
    const vencDe = (d) => { let x = vencDia.get(d); if (!x) { x = { n: 0, valor: 0 }; vencDia.set(d, x); } return x; };
    const coortes = new Map();       // semana da 1ª cobrança -> { n, venc[k], ren[k], total, casa }

    for (const s of subs.values()) {
        const pagas = s.cobrancas;
        if (!pagas.length) {
            // Só tentativas, nunca pagou: não é assinatura. Conta a tentativa no dia.
            for (const t of s.tentativas) diaDe(diaSP(t.em)).tentativas++;
            continue;
        }
        pagas.sort((a, b) => a.em - b.em);
        // Taxa de comissão da assinatura: a primeira cobrança com código; sem
        // nenhuma, 0 (casa fica com tudo).
        const comCod = pagas.find((c) => c.comissao != null && c.preco > 0);
        const taxaAf = comCod ? Math.min(1, comCod.comissao / comCod.preco) : 0;
        for (const c of pagas) {
            if (c.comissao == null) c.comissao = c.preco * taxaAf;
            c.casa = Math.max(0, c.preco - c.comissao);
        }
        for (let i = 0; i < pagas.length; i++) {
            const c = pagas[i];
            const dd = diaSP(c.em);
            const d = diaDe(dd);
            const estorno = c.status === 'refunded' || c.status === 'chargeback';
            if (!estorno && !(s.cancelada_em && (s.cancelada_em.getTime() - c.em.getTime()) < CANCEL_IMEDIATO_MS)) {
                const vd = vencDe(diaSP(new Date(c.em.getTime() + ciclo * DIA_MS)));
                vd.n++; vd.valor += c.preco;
            }
            if (estorno) { d.estornos++; d.estornosV += c.preco; if (i > 0) d.estornosRenov++; }
            if (i === 0) { d.novas++; d.novasV += c.preco; d.novasC += c.casa; } else {
                d.renov++; d.renovV += c.preco; d.renovC += c.casa;
                const gap = (c.em - pagas[i - 1].em) / DIA_MS;
                gaps.push(gap);
                const atrasoD = Math.max(0, Math.round(gap - ciclo));
                atrasoRecup.total++;
                atrasoRecup[atrasoD <= 0 ? 'd0' : atrasoD === 1 ? 'd1' : atrasoD === 2 ? 'd2' : atrasoD === 3 ? 'd3' : 'd4']++;
                if (dd === hoje) { horasHoje[c.hora]++; horasHojeV[c.hora] += c.preco; }
                if (dd === ontem) { horasOntem[c.hora]++; horasOntemV[c.hora] += c.preco; }
            }
            if (c.em.getTime() > limiteEventos) {
                eventos.push({ d: dd, hora: horaSP(c.em), tipo: i === 0 ? 'nova' : 'renovacao', email: s.email, cliente: s.cliente, produto: s.produto, valor: r2(c.preco), casa: r2(c.casa), ciclo: i, estorno });
            }
        }
        for (const t of s.tentativas) {
            const dd = diaSP(t.em);
            diaDe(dd).tentativas++;
            if (t.em.getTime() > limiteEventos) eventos.push({ d: dd, hora: horaSP(t.em), tipo: 'tentativa', email: s.email, cliente: s.cliente, produto: s.produto, valor: 0, casa: 0, ciclo: pagas.length, status: t.status });
        }
        const ultima = pagas[pagas.length - 1];
        const n = pagas.length;
        const proxima = new Date(ultima.em.getTime() + ciclo * DIA_MS);
        const proximaDia = diaSP(proxima);
        const cancelada = !!s.cancelada_em;
        const cancelImediato = cancelada && (s.cancelada_em.getTime() - ultima.em.getTime()) < CANCEL_IMEDIATO_MS;
        let situacao;
        if (cancelada) situacao = 'cancelada';
        else if (ultima.status === 'refunded' || ultima.status === 'chargeback') situacao = 'estornada';
        else if (proximaDia >= hoje) situacao = 'ativa';
        else if (proxima.getTime() > agora.getTime() - 2 * ciclo * DIA_MS) situacao = 'atraso';
        else situacao = 'perdida';
        if (cancelada) {
            const dc = diaDe(diaSP(s.cancelada_em));
            dc.canc++; if (cancelImediato) dc.cancImed++;
            if (s.cancelada_em.getTime() > limiteEventos) eventos.push({ d: diaSP(s.cancelada_em), hora: horaSP(s.cancelada_em), tipo: cancelImediato ? 'cancel_imediato' : 'cancelamento', email: s.email, cliente: s.cliente, produto: s.produto, valor: r2(ultima.preco), casa: 0, ciclo: n - 1 });
        }
        // Tentativa falha depois da última paga = cobrança recusada na renovação.
        const tentDepois = s.tentativas.filter((t) => t.em > ultima.em);
        const recusada = tentDepois.length > 0;

        // Taxa de renovação por ciclo. Cancelamento imediato de upsell não é
        // "vencimento": a assinatura nunca chegou a ter uma renovação possível.
        const sem = segundaDe(diaSP(pagas[0].em));
        const co = coortes.get(sem) || { semana: sem, n: 0, venc: [], ren: [], total: 0, casa: 0, canceladas: 0, cancelImed: 0 };
        co.n++; co.total += soma(pagas.filter((c) => c.status !== 'refunded' && c.status !== 'chargeback'), (c) => c.preco); co.casa += soma(pagas.filter((c) => c.status !== 'refunded' && c.status !== 'chargeback'), (c) => c.casa);
        if (cancelada) { co.canceladas++; if (cancelImediato) co.cancelImed++; }
        coortes.set(sem, co);
        if (!cancelImediato) {
            for (let i = 0; i < pagas.length; i++) {
                if (pagas[i].status === 'refunded' || pagas[i].status === 'chargeback') break;
                const venc = pagas[i].em.getTime() + ciclo * DIA_MS;
                const temProxima = !!pagas[i + 1];
                const canceladaAntes = cancelada && !temProxima && s.cancelada_em.getTime() < venc;
                if (!temProxima && venc > limiteVencida && !canceladaAntes) break;
                const k = i + 1;
                const pg = temProxima;
                venceu[k] = (venceu[k] || 0) + 1;
                if (pg) renovou[k] = (renovou[k] || 0) + 1;
                co.venc[k] = (co.venc[k] || 0) + 1; if (pg) co.ren[k] = (co.ren[k] || 0) + 1;
                if (venc > limite30 || (canceladaAntes && s.cancelada_em.getTime() > limite30)) { venceu30++; if (pg) renovou30++; }
                if (k === 1) { conta(r1Prod, s.produto, pg); if (s.cod) conta(r1Af, s.cod, pg); }
            }
        }

        const diasAtraso = proximaDia < hoje ? Math.round((agora.getTime() - proxima.getTime()) / DIA_MS) : 0;
        const pagasOk = pagas.filter((c) => c.status !== 'refunded' && c.status !== 'chargeback');
        lista.push({
            email: s.email, cliente: s.cliente, produto: s.produto, afiliado: s.cod || null,
            tipo: pagas[0].tipo || null,
            cobrancas: n, pagas: n,
            renovou: n >= 2,
            total: r2(soma(pagasOk, (c) => c.preco)),
            totalCasa: r2(soma(pagasOk, (c) => c.casa)),
            valor: r2(ultima.preco), valorCasa: r2(ultima.casa),
            taxaAfiliado: r1(100 * taxaAf),
            primeira: pagas[0].em.toISOString(), ultima: ultima.em.toISOString(),
            proxima: proxima.toISOString(), proximaDia,
            diasAtraso,
            atrasoFaixa: situacao !== 'atraso' ? null : diasAtraso <= 3 ? '1-3' : diasAtraso <= 7 ? '4-7' : '8-14',
            situacao,
            recusada, tentativas: tentDepois.length,
            ultimaTentativa: tentDepois.length ? tentDepois[tentDepois.length - 1].em.toISOString() : null,
            cancelImediato,
            canceladaEm: s.cancelada_em ? s.cancelada_em.toISOString() : null,
            contatadoEm: contatos[s.email] || null,
            _pagas: pagas, _taxaAf: taxaAf,
        });
    }

    // ---- taxas e retenção ----
    const taxaGeral = venceu30 ? renovou30 / venceu30 : null;
    const taxasCiclo = [];
    for (let k = 1; k < venceu.length; k++) {
        if (!venceu[k]) continue;
        const iv = intervalo(renovou[k] || 0, venceu[k]);
        taxasCiclo.push({ ciclo: k, venceram: venceu[k], renovaram: renovou[k] || 0, taxa: r1(100 * iv.p), lo: r1(100 * iv.lo), hi: r1(100 * iv.hi) });
    }
    const taxaDeBase = (k, campo) => {
        const t = taxasCiclo.find((x) => x.ciclo === k);
        if (t && t.venceram >= AMOSTRA_MIN) return t[campo] / 100;
        for (let j = k - 1; j >= 1; j--) {
            const u = taxasCiclo.find((x) => x.ciclo === j);
            if (u && u.venceram >= AMOSTRA_MIN) return u[campo] / 100;
        }
        if (taxaGeral == null) return 1;
        const iv = intervalo(renovou30, venceu30);
        return campo === 'lo' ? iv.lo : campo === 'hi' ? iv.hi : taxaGeral;
    };
    const taxaDe = (k) => taxaDeBase(k, 'taxa');
    const retencao = [{ ciclo: 0, pct: 100, amostra: venceu[1] || 0 }];
    let acum = 1;
    for (const t of taxasCiclo) {
        if (t.venceram < 5) break;
        acum *= t.renovaram / t.venceram;
        retencao.push({ ciclo: t.ciclo, pct: r1(100 * acum), amostra: t.venceram });
    }
    const vidaMedia = retencao.reduce((t, x) => t + x.pct / 100, 0); // cobranças por assinatura

    // ---- hoje e ontem ----
    const ativas = lista.filter((x) => x.situacao === 'ativa');
    const atraso = lista.filter((x) => x.situacao === 'atraso');
    const vazio = () => ({ novas: 0, novasV: 0, novasC: 0, renov: 0, renovV: 0, renovC: 0, canc: 0, cancImed: 0, estornos: 0, estornosRenov: 0, estornosV: 0, tentativas: 0 });
    const hojeD = porDia.get(hoje) || vazio();
    const ontemD = porDia.get(ontem) || vazio();
    const previstasHoje = ativas.filter((x) => x.proximaDia === hoje);
    const hAtual = horaInt(agora);
    let ontemAteAgora = 0, ontemAteAgoraV = 0;
    for (let h = 0; h <= hAtual; h++) { ontemAteAgora += horasOntem[h]; ontemAteAgoraV += horasOntemV[h]; }
    // Curva acumulada hora a hora (hoje até agora, ontem inteiro).
    const ritmoHoras = [];
    let accH = 0, accO = 0, accHV = 0, accOV = 0;
    for (let h = 0; h < 24; h++) {
        accO += horasOntem[h]; accOV += horasOntemV[h];
        if (h <= hAtual) { accH += horasHoje[h]; accHV += horasHojeV[h]; }
        ritmoHoras.push({ h, hoje: h <= hAtual ? accH : null, hojeV: h <= hAtual ? r2(accHV) : null, ontem: accO, ontemV: r2(accOV) });
    }

    // ---- série diária 30 dias ----
    const serie = [];
    for (let i = 29; i >= 0; i--) {
        const d = somaDia(hoje, -i);
        const x = porDia.get(d) || vazio();
        serie.push({ d, novas: x.novas, novasV: r2(x.novasV), novasC: r2(x.novasC), renov: x.renov, renovV: r2(x.renovV), renovC: r2(x.renovC),
            canc: x.canc, cancImed: x.cancImed, estornos: x.estornos, estornosRenov: x.estornosRenov, estornosV: r2(x.estornosV), tentativas: x.tentativas });
    }

    // ---- agenda 14 dias ----
    const agenda = [];
    for (let i = 0; i < 14; i++) {
        const d = somaDia(hoje, i);
        const l = ativas.filter((x) => x.proximaDia === d);
        agenda.push({ d, n: l.length, valor: r2(soma(l, (x) => x.valor)), casa: r2(soma(l, (x) => x.valorCasa)),
            esperado: r2(soma(l, (x) => x.valor * taxaDe(x.pagas))),
            pessimista: r2(soma(l, (x) => x.valor * taxaDeBase(x.pagas, 'lo'))),
            otimista: r2(soma(l, (x) => x.valor * taxaDeBase(x.pagas, 'hi'))) });
    }

    // ---- 7 dias passados: previsto (vencimentos) × realizado (renovações) ----
    const agendaPassada = [];
    for (let i = 7; i >= 1; i--) {
        const dd = somaDia(hoje, -i);
        const v = vencDia.get(dd) || { n: 0, valor: 0 };
        const x = porDia.get(dd) || vazio();
        agendaPassada.push({ d: dd, previstas: v.n, previstasValor: r2(v.valor), realizadas: x.renov, realizadasValor: r2(x.renovV), canc: x.canc - x.cancImed });
    }

    // ---- previsão 8 semanas ----
    const semanas = [];
    const mapaSem = new Map();
    const inicio = segundaDe(hoje);
    for (let s = 0; s < SEMANAS_PREVISAO; s++) {
        const de = somaDia(inicio, s * 7);
        const w = { de, ate: somaDia(de, 6), agora: s === 0, cobrancas: 0, valorCheio: 0, casaCheia: 0, esperadas: 0, valorEsperado: 0, casaEsperada: 0, pessimista: 0, otimista: 0 };
        semanas.push(w); mapaSem.set(de, w);
    }
    const fim = somaDia(inicio, SEMANAS_PREVISAO * 7);
    const fim30 = somaDia(hoje, 30);
    let esperado30 = 0, cheio30 = 0, casaEsperada30 = 0, pess30 = 0, otim30 = 0;
    for (const x of ativas) {
        let p = 1, lo = 1, hi = 1;
        let k = x.pagas;
        let dia = x.proximaDia;
        while (dia < fim || dia < fim30) {
            p *= taxaDe(k); lo *= taxaDeBase(k, 'lo'); hi *= taxaDeBase(k, 'hi');
            if (dia >= hoje) {
                const w = mapaSem.get(segundaDe(dia));
                if (w && dia < fim) {
                    w.cobrancas++; w.valorCheio += x.valor; w.casaCheia += x.valorCasa; w.esperadas += p;
                    w.valorEsperado += x.valor * p; w.casaEsperada += x.valorCasa * p; w.pessimista += x.valor * lo; w.otimista += x.valor * hi;
                }
                if (dia < fim30) { esperado30 += x.valor * p; cheio30 += x.valor; casaEsperada30 += x.valorCasa * p; pess30 += x.valor * lo; otim30 += x.valor * hi; }
            }
            dia = somaDia(dia, ciclo); k++;
        }
    }
    for (const w of semanas) {
        ['valorCheio', 'casaCheia', 'valorEsperado', 'casaEsperada', 'pessimista', 'otimista'].forEach((c) => { w[c] = r2(w[c]); });
        w.esperadas = Math.round(w.esperadas);
    }

    // ---- coortes por semana de entrada ----
    const coortesLista = [...coortes.values()].sort((a, b) => a.semana.localeCompare(b.semana)).slice(-10).map((c) => {
        const taxas = [];
        for (let k = 1; k <= 4; k++) {
            taxas.push({ ciclo: k, venceram: c.venc[k] || 0, renovaram: c.ren[k] || 0, taxa: c.venc[k] >= 5 ? r1((100 * (c.ren[k] || 0)) / c.venc[k]) : null });
        }
        return { semana: c.semana, n: c.n, ltv: r2(c.total / c.n), ltvCasa: r2(c.casa / c.n), total: r2(c.total), canceladas: c.canceladas, cancelImed: c.cancelImed, taxas };
    });

    // ---- por produto e por afiliado ----
    const porProduto = new Map(), porAfiliado = new Map();
    const novoAgg = (chave, campo) => ({ [campo]: chave, ativas: 0, novatas: 0, renovaram: 0, valor: 0, casa: 0, atraso: 0, recusadas: 0, canceladas: 0, cancelImed: 0, perdidas: 0, estornadas: 0, total: 0, ltvSoma: 0 });
    const agrega = (pp, x) => {
        pp.total++; pp.ltvSoma += x.total;
        if (x.situacao === 'ativa') { pp.ativas++; pp.valor += x.valor; pp.casa += x.valorCasa; if (x.renovou) pp.renovaram++; else pp.novatas++; }
        if (x.situacao === 'atraso') { pp.atraso++; if (x.recusada) pp.recusadas++; }
        if (x.situacao === 'cancelada') { pp.canceladas++; if (x.cancelImediato) pp.cancelImed++; }
        if (x.situacao === 'perdida') pp.perdidas++;
        if (x.situacao === 'estornada') pp.estornadas++;
    };
    for (const x of lista) {
        const pp = porProduto.get(x.produto) || novoAgg(x.produto, 'produto'); agrega(pp, x); porProduto.set(x.produto, pp);
        if (x.afiliado) { const pa = porAfiliado.get(x.afiliado) || novoAgg(x.afiliado, 'afiliado'); agrega(pa, x); porAfiliado.set(x.afiliado, pa); }
    }
    const comTaxa = (m, r1m, campo) => [...m.values()].map((p) => {
        const t = r1m.get(p[campo]);
        return { ...p, valor: r2(p.valor), casa: r2(p.casa), ltv: r2(p.ltvSoma / (p.total || 1)), ltvSoma: undefined,
            venceram1: t ? t.venceram : 0, renovaram1: t ? t.renovaram : 0,
            taxa1: t && t.venceram >= 5 ? r1((100 * t.renovaram) / t.venceram) : null };
    }).sort((a, b) => b.ativas - a.ativas);
    const produtosOut = comTaxa(porProduto, r1Prod, 'produto');

    // Preço cheio × desconto: mesma família, taxa da 1ª renovação lado a lado.
    const fams = new Map();
    for (const p of produtosOut) {
        const f = familia(p.produto);
        const g = fams.get(f.base) || { base: f.base, itens: [] };
        g.itens.push({ produto: p.produto, desconto: f.desconto, taxa1: p.taxa1, venceram1: p.venceram1, ativas: p.ativas, ltv: p.ltv });
        fams.set(f.base, g);
    }
    const precoVsDesconto = [...fams.values()].filter((g) => g.itens.length > 1 && g.itens.some((i) => i.desconto > 0))
        .map((g) => ({ ...g, itens: g.itens.sort((a, b) => a.desconto - b.desconto) }));

    // ---- recuperação de atraso ----
    const recup = atrasoRecup.total ? {
        total: atrasoRecup.total,
        noDia: r1((100 * atrasoRecup.d0) / atrasoRecup.total),
        d1: r1((100 * atrasoRecup.d1) / atrasoRecup.total),
        d2: r1((100 * atrasoRecup.d2) / atrasoRecup.total),
        d3: r1((100 * atrasoRecup.d3) / atrasoRecup.total),
        d4mais: r1((100 * atrasoRecup.d4) / atrasoRecup.total),
        // Das que atrasaram ao menos 1 dia e acabaram pagando, quantas pagaram até D+3.
        ate3dias: (atrasoRecup.total - atrasoRecup.d0) ? r1((100 * (atrasoRecup.d1 + atrasoRecup.d2 + atrasoRecup.d3)) / (atrasoRecup.total - atrasoRecup.d0)) : null,
    } : null;

    // ---- estornos sobre renovação (30 dias) ----
    const est30 = { total: soma(serie, (x) => x.estornos), renov: soma(serie, (x) => x.estornosRenov), valor: r2(soma(serie, (x) => x.estornosV)) };
    const renov30 = soma(serie, (x) => x.renov);
    est30.pctRenov = renov30 ? r1((100 * est30.renov) / renov30) : null;

    // ---- saúde dos dados ----
    gaps.sort((a, b) => a - b);
    const mediana = gaps.length ? r1(gaps[Math.floor(gaps.length / 2)]) : null;
    const foraDoCiclo = gaps.filter((g) => g < ciclo - 1 || g > ciclo + 1).length;
    const saude = {
        numeroMax, recebidos: numeros.size, faltando: numeroMax > numeros.size ? numeroMax - numeros.size : 0,
        pctFaltando: numeroMax ? r1((100 * (numeroMax - numeros.size)) / numeroMax) : null,
        gapsForaCiclo: foraDoCiclo, gapsTotal: gaps.length, pctForaCiclo: gaps.length ? r1((100 * foraDoCiclo) / gaps.length) : null,
        gapMediano: mediana,
        tentativas30: soma(serie, (x) => x.tentativas),
    };

    // ---- resumo ----
    const ativasRenovaram = ativas.filter((x) => x.renovou);
    const ativasNovatas = ativas.filter((x) => !x.renovou);
    const somaV = (l) => r2(soma(l, (x) => x.valor));
    const somaCasa = (l) => r2(soma(l, (x) => x.valorCasa));
    const canc7 = soma(serie.slice(-7), (x) => x.canc), cancImed7 = soma(serie.slice(-7), (x) => x.cancImed);
    const renov7 = soma(serie.slice(-7), (x) => x.renov), renov7V = soma(serie.slice(-7), (x) => x.renovV), renov7C = soma(serie.slice(-7), (x) => x.renovC);
    const renov30V = soma(serie, (x) => x.renovV), renov30C = soma(serie, (x) => x.renovC);
    const ltvMedio = lista.length ? r2(soma(lista, (x) => x.total) / lista.length) : 0;
    const precoMedio = ativas.length ? soma(ativas, (x) => x.valor) / ativas.length : 0;
    const casaMedia = ativas.length ? soma(ativas, (x) => x.valorCasa) / ativas.length : 0;

    const resumo = {
        ativas: ativas.length, ativasValor: somaV(ativas), ativasCasa: somaCasa(ativas),
        renovaram: ativasRenovaram.length, renovaramValor: somaV(ativasRenovaram), renovaramCasa: somaCasa(ativasRenovaram),
        novatas: ativasNovatas.length, novatasValor: somaV(ativasNovatas), novatasCasa: somaCasa(ativasNovatas),
        atraso: atraso.length, atrasoValor: somaV(atraso),
        atrasoRecusadas: atraso.filter((x) => x.recusada).length,
        atrasoFaixas: {
            '1-3': atraso.filter((x) => x.atrasoFaixa === '1-3').length,
            '4-7': atraso.filter((x) => x.atrasoFaixa === '4-7').length,
            '8-14': atraso.filter((x) => x.atrasoFaixa === '8-14').length,
        },
        perdidas: lista.filter((x) => x.situacao === 'perdida').length,
        canceladas: lista.filter((x) => x.situacao === 'cancelada').length,
        canceladasImediatas: lista.filter((x) => x.situacao === 'cancelada' && x.cancelImediato).length,
        canceladas7: canc7, canceladasImediatas7: cancImed7,
        estornadas: lista.filter((x) => x.situacao === 'estornada').length,
        total: lista.length,
        receitaCiclo: somaV(ativas), receitaCicloCasa: somaCasa(ativas),
        receitaMes: r2(somaV(ativas) * (ciclo === 7 ? 52 / 12 : 30 / ciclo)),
        receitaMesEsperada: r2(esperado30), receitaMesEsperadaCasa: r2(casaEsperada30), receitaMesCheia: r2(cheio30),
        receitaMesPessimista: r2(pess30), receitaMesOtimista: r2(otim30),
        renov7, renov7V: r2(renov7V), renov7C: r2(renov7C), renov30, renov30V: r2(renov30V), renov30C: r2(renov30C),
        taxaGeral: taxaGeral == null ? null : r1(100 * taxaGeral),
        taxaAmostra: venceu30,
        // LTV: realizado (total pago médio por assinatura vista) e projetado
        // (preço médio × vida média pela curva de retenção).
        ltvMedio, ltvProjetado: r2(precoMedio * vidaMedia), ltvProjetadoCasa: r2(casaMedia * vidaMedia), vidaMedia: r1(vidaMedia),
        cpaMaximo: r2(casaMedia * vidaMedia),
        estornos30: est30,
    };

    const hoje_ = {
        previstas: previstasHoje.length + hojeD.renov, previstasValor: r2(soma(previstasHoje, (x) => x.valor) + hojeD.renovV),
        previstasCasa: r2(soma(previstasHoje, (x) => x.valorCasa) + hojeD.renovC),
        restantes: previstasHoje.length, restantesValor: r2(soma(previstasHoje, (x) => x.valor)),
        restantesEsperado: r2(soma(previstasHoje, (x) => x.valor * taxaDe(x.pagas))),
        realizadas: hojeD.renov, realizadasValor: r2(hojeD.renovV), realizadasCasa: r2(hojeD.renovC),
        novas: hojeD.novas, novasValor: r2(hojeD.novasV), novasCasa: r2(hojeD.novasC),
        canceladas: hojeD.canc, canceladasImediatas: hojeD.cancImed, estornos: hojeD.estornos, tentativas: hojeD.tentativas,
        ontem: { renov: ontemD.renov, renovValor: r2(ontemD.renovV), renovCasa: r2(ontemD.renovC), novas: ontemD.novas, novasValor: r2(ontemD.novasV), canc: ontemD.canc, cancImed: ontemD.cancImed, tentativas: ontemD.tentativas },
        ontemAteAgora: { renov: ontemAteAgora, renovValor: r2(ontemAteAgoraV) },
        amanha: agenda[1] || null,
        ritmoHoras,
    };

    // ---- alertas ----
    const alertas = [];
    if (hAtual >= 10 && ontemAteAgora >= 10 && hojeD.renov < 0.6 * ontemAteAgora) {
        alertas.push({ nivel: 'alto', chave: 'renov_abaixo', titulo: `Renovações hoje ${Math.round(100 * (1 - hojeD.renov / ontemAteAgora))}% abaixo de ontem até esta hora`,
            texto: `${hojeD.renov} até ${horaAgora}, contra ${ontemAteAgora} ontem no mesmo horário. Se a Paggins estiver com problema de cobrança, aparece aqui primeiro.` });
    }
    const cancAnt = serie.slice(-8, -1).map((x) => x.canc - x.cancImed);
    const mediaCanc = cancAnt.length ? cancAnt.reduce((a, b) => a + b, 0) / cancAnt.length : 0;
    const cancHojeReal = hojeD.canc - hojeD.cancImed;
    if (cancHojeReal >= 10 && cancHojeReal > 2 * mediaCanc) {
        alertas.push({ nivel: 'alto', chave: 'pico_cancel', titulo: `Pico de cancelamentos: ${cancHojeReal} hoje (média de ${r1(mediaCanc)} por dia)`,
            texto: 'Sem contar o cancelamento automático de upsell pontual. Vale olhar quem cancelou (clique no dia no gráfico) e o produto.' });
    }
    for (const p of produtosOut) {
        if (p.taxa1 != null && p.venceram1 >= 30 && p.taxa1 < 15) {
            alertas.push({ nivel: 'medio', chave: 'produto_' + p.produto, titulo: `${p.produto}: só ${pctTxt(p.taxa1)} renovam a 1ª vez (${p.venceram1} vencimentos)`,
                texto: 'Produto que quase não renova custa tráfego sem recorrência. Compare com a versão sem desconto em "Preço cheio × desconto".' });
        }
    }
    for (const a of comTaxa(porAfiliado, r1Af, 'afiliado')) {
        if (a.taxa1 != null && a.venceram1 >= 20 && a.taxa1 < 15) {
            alertas.push({ nivel: 'medio', chave: 'afiliado_' + a.afiliado, titulo: `Afiliado ${a.afiliado}: ${pctTxt(a.taxa1)} de 1ª renovação em ${a.venceram1} assinaturas`,
                texto: 'Traz primeira compra, não assinante. Vale olhar o criativo e a promessa do anúncio.' });
        }
    }
    if (saude.pctFaltando != null && saude.pctFaltando > 10) {
        alertas.push({ nivel: 'medio', chave: 'webhook_gap', titulo: `${saude.faltando} pedidos da Paggins (${pctTxt(saude.pctFaltando)}) nunca chegaram pelo webhook`,
            texto: 'Numeração de pedido com buracos. Tudo nesta aba é calculado só com o que chegou; renovações e cancelamentos podem estar subcontados.' });
    }
    if (saude.pctForaCiclo != null && saude.gapsTotal >= 30 && saude.pctForaCiclo > 25) {
        alertas.push({ nivel: 'baixo', chave: 'ciclo_irregular', titulo: `${pctTxt(saude.pctForaCiclo)} das renovações fora do ciclo de ${ciclo} dias`,
            texto: 'Intervalo entre cobranças longe do esperado: ou a Paggins cobra em outro ciclo pra alguns produtos, ou há recompra manual sendo lida como renovação.' });
    }
    if (resumo.atrasoRecusadas >= 10) {
        alertas.push({ nivel: 'baixo', chave: 'recusadas', titulo: `${resumo.atrasoRecusadas} assinaturas em atraso com cobrança recusada`,
            texto: 'Cartão recusado na renovação, não cancelamento. São as mais recuperáveis: um aviso pra atualizar o cartão costuma resolver parte.' });
    }

    return {
        ok: true,
        geradoEm: agora.toISOString(), hora: horaAgora, hoje, ciclo,
        produtos: cat.map((p) => ({ ...p, recorrente: recorrentes.has(p.produto), detectado: detectados.has(p.produto) })),
        origemLista,
        resumo, hoje_,
        serie, agenda, agendaPassada, semanas,
        taxasCiclo, retencao, coortes: coortesLista, precoVsDesconto, recuperacao: recup,
        porProduto: produtosOut,
        porAfiliado: comTaxa(porAfiliado, r1Af, 'afiliado'),
        alertas, saude,
        eventos: eventos.sort((a, b) => (a.d + a.hora).localeCompare(b.d + b.hora)),
        lista: lista
            .filter((x) => x.situacao === 'ativa' || x.situacao === 'atraso'
                || new Date(x.canceladaEm || x.ultima).getTime() > agora.getTime() - 30 * DIA_MS)
            .sort((a, b) => (a.situacao === b.situacao ? 0 : a.situacao === 'ativa' ? -1 : b.situacao === 'ativa' ? 1 : 0)
                || a.proxima.localeCompare(b.proxima))
            .map((x) => { const { _pagas, _taxaAf, ...resto } = x; return resto; }),
        diagnostico: { ...diag, assinaturas: subs.size, gapMedianoDias: mediana, gaps: gaps.length },
    };
}
function pctTxt(v) { return String(v).replace('.', ',') + '%'; }

const CHAVE_CONFIG = 'recorrencia_produtos';

async function configuracao() {
    const mapa = require('./afiliados-mapa');
    const c = await mapa.config(CHAVE_CONFIG);
    return c && Array.isArray(c.produtos) ? c : { produtos: [], ciclo: 7 };
}
async function gravaConfiguracao({ produtos, ciclo }) {
    const mapa = require('./afiliados-mapa');
    const atual = await configuracao();
    const nova = {
        produtos: Array.isArray(produtos) ? [...new Set(produtos.map((p) => String(p).trim()).filter(Boolean))].slice(0, 200) : atual.produtos,
        ciclo: [7, 14, 30].includes(Number(ciclo)) ? Number(ciclo) : (atual.ciclo || 7),
        em: new Date().toISOString(),
    };
    await mapa.gravaConfig(CHAVE_CONFIG, nova);
    return nova;
}

/** Nome do afiliado por código, pra lista mostrar gente e não GABRIE9726. */
async function nomesAfiliados() {
    try {
        const { rows } = await poolLeitura.query(
            `SELECT codigo, MAX(nome) AS nome FROM afiliado_codigos WHERE nome IS NOT NULL GROUP BY codigo`);
        const m = {};
        for (const r of rows) m[r.codigo] = r.nome;
        return m;
    } catch (e) {
        console.error('[recorrencias] nomes:', e.message);
        return {};
    }
}

/** Último "contatado" por cliente, gravado nas notas com grupo 'cliente:<email>'. */
async function contatosClientes() {
    try {
        const mapa = require('./afiliados-mapa');
        await mapa.garanteTabela();
        const { rows } = await poolLeitura.query(
            `SELECT substring(grupo from 9) AS email, MAX(criado_em) AS em
               FROM afiliado_codigos_notas WHERE grupo LIKE 'cliente:%' AND tipo = 'contato' GROUP BY grupo`);
        const m = {};
        for (const r of rows) m[r.email] = r.em;
        return m;
    } catch (e) {
        console.error('[recorrencias] contatos:', e.message);
        return {};
    }
}

async function recorrencias({ dias = 120 } = {}) {
    const [rows, cfg, nomes, contatos] = await Promise.all([linhas(dias), configuracao(), nomesAfiliados(), contatosClientes()]);
    const agora = new Date();
    const atual = calcula(rows, { ciclo: cfg.ciclo || 7, produtos: cfg.produtos, contatos });
    // Comparativo: a mesma conta como estava há 7 dias, pra cada bloco dizer se
    // subiu ou caiu. Barato: é a mesma lista em memória.
    let semanaPassada = null;
    try {
        const r7 = calcula(rows.filter((r) => new Date(r.created_at).getTime() <= agora.getTime() - 7 * DIA_MS),
            { ciclo: cfg.ciclo || 7, produtos: cfg.produtos, agora: new Date(agora.getTime() - 7 * DIA_MS) });
        semanaPassada = {
            ativas: r7.resumo.ativas, renovaram: r7.resumo.renovaram, novatas: r7.resumo.novatas, atraso: r7.resumo.atraso,
            renov7: r7.resumo.renov7, renov7V: r7.resumo.renov7V, canceladas7: r7.resumo.canceladas7,
            taxaGeral: r7.resumo.taxaGeral, receitaMesEsperada: r7.resumo.receitaMesEsperada, ltvMedio: r7.resumo.ltvMedio,
            hojeRenov: r7.hoje_.realizadas, hojeRenovV: r7.hoje_.realizadasValor,
        };
    } catch (e) { console.error('[recorrencias] comparativo:', e.message); }
    return { ...atual, config: cfg, afiliadosNomes: nomes, semanaPassada };
}

module.exports = { recorrencias, calcula, catalogo, configuracao, gravaConfiguracao };
