'use strict';

/**
 * Recorrências da Paggins: assinaturas, cobranças do dia, renovação e previsão.
 *
 * Na Paggins cada venda paga (front e upsell) é uma assinatura semanal. O
 * webhook NÃO traz um id de assinatura confiável na primeira cobrança, então a
 * assinatura aqui é o par e-mail + produto, e a renovação é deduzida pela
 * sequência: a segunda cobrança aprovada do mesmo par é a 1ª renovação, a
 * terceira é a 2ª, e assim por diante. Não depende de nenhum campo do payload —
 * se a Paggins passar a mandar `isSubscriptionRenewal`, o diagnóstico mostra,
 * mas a conta não muda.
 *
 * O que sai:
 *   - ativas: próxima cobrança (última + ciclo) ainda não passou;
 *   - atraso: próxima já passou, há menos de 2 ciclos;
 *   - perdida: mais de 2 ciclos sem pagar;
 *   - cancelada: a Paggins mandou order.cancelled depois da última aprovada;
 *   - estornada: última cobrança virou reembolso/chargeback.
 *   - hoje: previsto × realizado até agora (Brasília), novas, canceladas;
 *   - série diária (30 d): novas, renovações, canceladas, estornos;
 *   - taxa de renovação por ciclo (1ª, 2ª, 3ª… renovação), com amostra;
 *   - previsão 8 semanas: 100% (todo mundo renova) e esperada (pela taxa
 *     observada em cada ciclo — sem amostra, usa a taxa geral).
 *
 * Uma consulta só, leve (pedidos Paggins dos últimos 120 dias, sem o jsonb
 * inteiro), e o resto em memória: são poucos milhares de linhas, e a lógica de
 * sequência é bem mais simples em JS do que em window functions.
 */

const pool = require('../database');
const poolLeitura = pool.leitura || pool;

const TZ = 'America/Sao_Paulo';
const DIA_MS = 864e5;
const GRACA_DIAS = 3;        // renovação conta como "venceu" só depois disto
const AMOSTRA_MIN = 20;      // taxa por ciclo só com esta amostra; senão, geral
const SEMANAS_PREVISAO = 8;

function diaSP(d) {
    return new Date(d).toLocaleDateString('en-CA', { timeZone: TZ });
}
function horaSP(d) {
    return new Date(d).toLocaleTimeString('pt-BR', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false });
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
               (t.funnel_source = 'credit_recharge'
                OR COALESCE(t.raw_data::jsonb #>> '{_paggins,data,productName}',
                            t.raw_data::jsonb #>> '{productName}', '') ~* 'credit') AS credito,
               UPPER(COALESCE(t.raw_data::jsonb #>> '{_paggins,data,orderType}',
                              t.raw_data::jsonb #>> '{orderType}', '')) AS tipo,
               COALESCE(t.raw_data::jsonb #>> '{_paggins,event}', '') AS evento,
               COALESCE(NULLIF(t.raw_data::jsonb #>> '{_paggins,data,affiliateCode}', ''),
                        NULLIF(t.raw_data::jsonb #>> '{affiliateCode}', ''), '') AS cod,
               lower(COALESCE(t.raw_data::jsonb #>> '{_paggins,data,isSubscriptionRenewal}',
                              t.raw_data::jsonb #>> '{isSubscriptionRenewal}', '')) IN ('true', 't', '1') AS flag_renov,
               NULLIF(COALESCE(t.raw_data::jsonb #>> '{_paggins,data,subscriptionId}',
                               t.raw_data::jsonb #>> '{subscriptionId}', ''), '') AS sub_id
          FROM transactions t
         WHERE t.transaction_id LIKE 'PP_PG_%'
           AND t.status IN ('approved', 'refunded', 'chargeback', 'cancelled')
           AND t.created_at > NOW() - ($1::int * INTERVAL '1 day')
         ORDER BY t.created_at`, [dias]);
    return rows;
}

/**
 * Catálogo de produtos vistos nos pedidos, com o que indica recorrência: quantas
 * vezes o MESMO cliente pagou o mesmo produto de novo (renovação observada).
 * É daqui que sai a sugestão de "quais produtos são assinatura" quando você
 * ainda não marcou nenhum.
 */
function catalogo(rows) {
    const porProduto = new Map();
    const vistos = new Map(); // email|produto -> n cobranças aprovadas
    for (const r of rows) {
        if (r.credito) continue;
        const p = porProduto.get(r.produto) || { produto: r.produto, pedidos: 0, clientes: new Set(), renovacoes: 0, renovFlag: 0, cancelamentos: 0, preco: 0 };
        porProduto.set(r.produto, p);
        // Cancelado foi pago e depois cancelado: conta como pedido também.
        if (r.status === 'cancelled') p.cancelamentos++;
        p.pedidos++;
        if (Number(r.preco) > 0) p.preco = Number(r.preco);
        // A Paggins marca a renovação (isSubscriptionRenewal) — é o sinal forte
        // de que o produto é assinatura; a segunda compra solta pode ser só
        // recompra de upsell.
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

/**
 * Produtos que parecem assinatura, sem marcação manual. Primeiro o sinal da
 * própria Paggins (renovação marcada no webhook); se nenhum pedido vier
 * marcado, cai pra sequência: 3+ recompras do mesmo cliente e ao menos 5% dos
 * clientes recomprando.
 */
function detectaRecorrentes(cat) {
    const comFlag = cat.filter((p) => p.renovFlag > 0);
    if (comFlag.length) return new Set(comFlag.map((p) => p.produto));
    return new Set(cat.filter((p) => p.renovacoes >= 3 && p.clientes > 0 && p.renovacoes / p.clientes >= 0.05).map((p) => p.produto));
}

function calcula(rows, { ciclo = 7, agora = new Date(), produtos = null } = {}) {
    const hoje = diaSP(agora);
    const ontem = somaDia(hoje, -1);
    const horaAgora = horaSP(agora);
    const limiteVencida = agora.getTime() - GRACA_DIAS * DIA_MS;

    // Só alguns produtos são assinatura na Paggins. Com a lista marcada na tela,
    // vale ela; sem lista, vale o que os dados mostram: produto em que algum
    // cliente já pagou uma segunda vez é recorrente.
    const cat = catalogo(rows);
    const marcados = Array.isArray(produtos) && produtos.length ? new Set(produtos) : null;
    const detectados = detectaRecorrentes(cat);
    const recorrentes = marcados || detectados;
    const origemLista = marcados ? 'marcados' : 'detectados';

    // ---- agrupa em assinaturas (e-mail + produto), sem crédito do console ----
    const subs = new Map();
    const diag = { eventos: {}, tipos: {}, flagRenov: 0, comSubId: 0, linhas: rows.length, credito: 0, semEmail: 0, pontuais: 0 };
    for (const r of rows) {
        diag.eventos[r.evento || '(vazio)'] = (diag.eventos[r.evento || '(vazio)'] || 0) + 1;
        diag.tipos[r.tipo || '(vazio)'] = (diag.tipos[r.tipo || '(vazio)'] || 0) + 1;
        if (r.flag_renov) diag.flagRenov++;
        if (r.sub_id) diag.comSubId++;
        if (r.credito) { diag.credito++; continue; }
        if (!r.email) { diag.semEmail++; continue; }
        if (!recorrentes.has(r.produto)) { diag.pontuais++; continue; }
        const k = r.email + '|' + r.produto;
        let s = subs.get(k);
        if (!s) {
            s = { email: r.email, cliente: r.cliente || '', produto: r.produto, cobrancas: [], cancelada_em: null, cod: '' };
            subs.set(k, s);
        }
        if (!s.cliente && r.cliente) s.cliente = r.cliente;
        if (!s.cod && r.cod) s.cod = r.cod;
        // order.cancelled reescreve o status do MESMO pedido que foi pago: o
        // pedido continua sendo uma cobrança paga (created_at), e a assinatura
        // foi cancelada em updated_at. Tratar como "não pago" sumia com a
        // assinatura inteira: 47 cancelamentos no dia e 1 na base.
        if (r.status === 'cancelled') {
            const em = new Date(r.updated_at || r.created_at);
            if (!s.cancelada_em || em > s.cancelada_em) s.cancelada_em = em;
        }
        s.cobrancas.push({
            em: new Date(r.created_at), preco: Number(r.preco) || 0, status: r.status,
            tipo: r.tipo, flag_renov: r.flag_renov,
        });
    }

    // ---- por assinatura: situação, próxima, ciclo ----
    const lista = [];
    const porDia = new Map();      // dia -> { novas, novasV, renov, renovV, canc, estornos }
    const diaDe = (d) => { let x = porDia.get(d); if (!x) { x = { d, novas: 0, novasV: 0, renov: 0, renovV: 0, canc: 0, estornos: 0 }; porDia.set(d, x); } return x; };
    // venceu[k] = assinaturas cuja k-ésima renovação já venceu (ou foram
    // canceladas antes); renovou[k] = quantas pagaram.
    const venceu = [], renovou = [];
    const gaps = [];
    let venceu30 = 0, renovou30 = 0;
    const limite30 = agora.getTime() - 30 * DIA_MS;
    // Renovação por produto e por afiliado (só a 1ª renovação, que é onde se
    // perde 84% e onde produto e tráfego fazem diferença).
    const r1Prod = new Map(), r1Af = new Map();
    const conta = (m, k, pagou) => { const x = m.get(k) || { venceram: 0, renovaram: 0 }; x.venceram++; if (pagou) x.renovaram++; m.set(k, x); };

    for (const s of subs.values()) {
        const pagas = s.cobrancas.filter((c) => c.status !== 'pending');
        if (!pagas.length) continue;
        pagas.sort((a, b) => a.em - b.em);
        for (let i = 0; i < pagas.length; i++) {
            const c = pagas[i];
            const d = diaDe(diaSP(c.em));
            if (c.status === 'refunded' || c.status === 'chargeback') d.estornos++;
            if (i === 0) { d.novas++; d.novasV += c.preco; } else {
                d.renov++; d.renovV += c.preco;
                gaps.push((c.em - pagas[i - 1].em) / DIA_MS);
            }
        }
        const ultima = pagas[pagas.length - 1];
        const n = pagas.length;
        const proxima = new Date(ultima.em.getTime() + ciclo * DIA_MS);
        const proximaDia = diaSP(proxima);
        const cancelada = !!s.cancelada_em;
        let situacao;
        if (cancelada) situacao = 'cancelada';
        else if (ultima.status === 'refunded' || ultima.status === 'chargeback') situacao = 'estornada';
        else if (proximaDia >= hoje) situacao = 'ativa';
        else if (proxima.getTime() > agora.getTime() - 2 * ciclo * DIA_MS) situacao = 'atraso';
        else situacao = 'perdida';
        if (cancelada) diaDe(diaSP(s.cancelada_em)).canc++;

        // Taxa de renovação: cada cobrança i define o vencimento da renovação
        // i+1 (em + ciclo). Conta como "venceu" quando passou da graça, ou
        // quando a assinatura foi cancelada antes (cancelar é não renovar).
        for (let i = 0; i < pagas.length; i++) {
            if (pagas[i].status === 'refunded' || pagas[i].status === 'chargeback') break;
            const venc = pagas[i].em.getTime() + ciclo * DIA_MS;
            const temProxima = !!pagas[i + 1];
            const canceladaAntes = cancelada && !temProxima && s.cancelada_em.getTime() < venc;
            if (!temProxima && venc > limiteVencida && !canceladaAntes) break;
            const k = i + 1;
            const pagou = temProxima;
            venceu[k] = (venceu[k] || 0) + 1;
            if (pagou) renovou[k] = (renovou[k] || 0) + 1;
            if (venc > limite30 || (canceladaAntes && s.cancelada_em.getTime() > limite30)) { venceu30++; if (pagou) renovou30++; }
            if (k === 1) { conta(r1Prod, s.produto, pagou); if (s.cod) conta(r1Af, s.cod, pagou); }
        }

        const diasAtraso = proximaDia < hoje ? Math.round((agora.getTime() - proxima.getTime()) / DIA_MS) : 0;
        lista.push({
            email: s.email, cliente: s.cliente, produto: s.produto, afiliado: s.cod || null,
            tipo: pagas[0].tipo || null,
            cobrancas: n, pagas: n,
            renovou: n >= 2,
            total: r2(pagas.filter((c) => c.status === 'approved' || c.status === 'cancelled').reduce((t, c) => t + c.preco, 0)),
            valor: r2(ultima.preco),
            primeira: pagas[0].em.toISOString(), ultima: ultima.em.toISOString(),
            proxima: proxima.toISOString(), proximaDia,
            diasAtraso,
            atrasoFaixa: situacao !== 'atraso' ? null : diasAtraso <= 3 ? '1-3' : diasAtraso <= 7 ? '4-7' : '8-14',
            situacao,
            canceladaEm: s.cancelada_em ? s.cancelada_em.toISOString() : null,
        });
    }

    // ---- taxas ----
    const taxaGeral = venceu30 ? renovou30 / venceu30 : null;
    const taxasCiclo = [];
    for (let k = 1; k < venceu.length; k++) {
        if (!venceu[k]) continue;
        taxasCiclo.push({ ciclo: k, venceram: venceu[k], renovaram: renovou[k] || 0, taxa: r1((100 * (renovou[k] || 0)) / venceu[k]) });
    }
    const taxaDe = (k) => {
        const t = taxasCiclo.find((x) => x.ciclo === k);
        if (t && t.venceram >= AMOSTRA_MIN) return t.renovaram / t.venceram;
        for (let j = k - 1; j >= 1; j--) {
            const u = taxasCiclo.find((x) => x.ciclo === j);
            if (u && u.venceram >= AMOSTRA_MIN) return u.renovaram / u.venceram;
        }
        return taxaGeral == null ? 1 : taxaGeral;
    };
    // Curva de retenção acumulada: de 100 assinaturas novas, quantas chegam
    // pagando à 1ª, 2ª, 3ª renovação. Para quando a amostra do ciclo some.
    const retencao = [{ ciclo: 0, pct: 100, amostra: venceu[1] || 0 }];
    let acum = 1;
    for (const t of taxasCiclo) {
        if (t.venceram < 5) break;
        acum *= t.renovaram / t.venceram;
        retencao.push({ ciclo: t.ciclo, pct: r1(100 * acum), amostra: t.venceram });
    }

    // ---- hoje e ontem ----
    const ativas = lista.filter((x) => x.situacao === 'ativa');
    const atraso = lista.filter((x) => x.situacao === 'atraso');
    const hojeD = porDia.get(hoje) || { novas: 0, novasV: 0, renov: 0, renovV: 0, canc: 0, estornos: 0 };
    const ontemD = porDia.get(ontem) || { novas: 0, novasV: 0, renov: 0, renovV: 0, canc: 0, estornos: 0 };
    const previstasHoje = ativas.filter((x) => x.proximaDia === hoje);
    const previstasHojeV = previstasHoje.reduce((t, x) => t + x.valor, 0);
    const horaMin = horaSP(agora);
    let ontemAteAgora = 0, ontemAteAgoraV = 0;
    for (const s of subs.values()) {
        const pagas = s.cobrancas.filter((c) => c.status !== 'pending').sort((a, b) => a.em - b.em);
        for (let i = 1; i < pagas.length; i++) {
            if (diaSP(pagas[i].em) === ontem && horaSP(pagas[i].em) <= horaMin) { ontemAteAgora++; ontemAteAgoraV += pagas[i].preco; }
        }
    }

    // ---- série diária 30 dias ----
    const serie = [];
    for (let i = 29; i >= 0; i--) {
        const d = somaDia(hoje, -i);
        const x = porDia.get(d) || { novas: 0, novasV: 0, renov: 0, renovV: 0, canc: 0, estornos: 0 };
        serie.push({ d, novas: x.novas, novasV: r2(x.novasV), renov: x.renov, renovV: r2(x.renovV), canc: x.canc, estornos: x.estornos });
    }

    // ---- agenda dos próximos 7 dias ----
    const agenda = [];
    for (let i = 0; i < 7; i++) {
        const d = somaDia(hoje, i);
        const l = ativas.filter((x) => x.proximaDia === d);
        agenda.push({ d, n: l.length, valor: r2(l.reduce((t, x) => t + x.valor, 0)),
            esperado: r2(l.reduce((t, x) => t + x.valor * taxaDe(x.pagas), 0)) });
    }

    // ---- previsão 8 semanas (segunda a domingo) ----
    const semanas = [];
    const mapaSem = new Map();
    const inicio = segundaDe(hoje);
    for (let s = 0; s < SEMANAS_PREVISAO; s++) {
        const de = somaDia(inicio, s * 7);
        const w = { de, ate: somaDia(de, 6), agora: s === 0, cobrancas: 0, valorCheio: 0, esperadas: 0, valorEsperado: 0 };
        semanas.push(w); mapaSem.set(de, w);
    }
    const fim = somaDia(inicio, SEMANAS_PREVISAO * 7);
    // Também os próximos 30 dias corridos, pra receita esperada do mês.
    const fim30 = somaDia(hoje, 30);
    let esperado30 = 0, cheio30 = 0;
    for (const x of ativas) {
        let p = 1;
        let k = x.pagas;
        let dia = x.proximaDia;
        while (dia < fim || dia < fim30) {
            p *= taxaDe(k);
            if (dia >= hoje) {
                const w = mapaSem.get(segundaDe(dia));
                if (w && dia < fim) { w.cobrancas++; w.valorCheio += x.valor; w.esperadas += p; w.valorEsperado += x.valor * p; }
                if (dia < fim30) { esperado30 += x.valor * p; cheio30 += x.valor; }
            }
            dia = somaDia(dia, ciclo); k++;
        }
    }
    for (const w of semanas) {
        w.valorCheio = r2(w.valorCheio); w.valorEsperado = r2(w.valorEsperado); w.esperadas = Math.round(w.esperadas);
    }

    // ---- por produto e por afiliado ----
    const porProduto = new Map(), porAfiliado = new Map();
    const novoAgg = (chave, campo) => ({ [campo]: chave, ativas: 0, novatas: 0, renovaram: 0, valor: 0, atraso: 0, canceladas: 0, perdidas: 0, total: 0 });
    for (const x of lista) {
        const pp = porProduto.get(x.produto) || novoAgg(x.produto, 'produto');
        pp.total++;
        if (x.situacao === 'ativa') { pp.ativas++; pp.valor += x.valor; if (x.renovou) pp.renovaram++; else pp.novatas++; }
        if (x.situacao === 'atraso') pp.atraso++;
        if (x.situacao === 'cancelada') pp.canceladas++;
        if (x.situacao === 'perdida') pp.perdidas++;
        porProduto.set(x.produto, pp);
        if (x.afiliado) {
            const pa = porAfiliado.get(x.afiliado) || novoAgg(x.afiliado, 'afiliado');
            pa.total++;
            if (x.situacao === 'ativa') { pa.ativas++; pa.valor += x.valor; if (x.renovou) pa.renovaram++; else pa.novatas++; }
            if (x.situacao === 'atraso') pa.atraso++;
            if (x.situacao === 'cancelada') pa.canceladas++;
            if (x.situacao === 'perdida') pa.perdidas++;
            porAfiliado.set(x.afiliado, pa);
        }
    }
    const comTaxa = (m, r1m, campo) => [...m.values()].map((p) => {
        const t = r1m.get(p[campo]);
        return { ...p, valor: r2(p.valor), venceram1: t ? t.venceram : 0, renovaram1: t ? t.renovaram : 0,
            taxa1: t && t.venceram >= 5 ? r1((100 * t.renovaram) / t.venceram) : null };
    }).sort((a, b) => b.ativas - a.ativas);

    const canc7 = serie.slice(-7).reduce((t, x) => t + x.canc, 0);
    const renov7 = serie.slice(-7).reduce((t, x) => t + x.renov, 0);
    const renov7V = serie.slice(-7).reduce((t, x) => t + x.renovV, 0);
    const renov30V = serie.reduce((t, x) => t + x.renovV, 0);
    const renov30 = serie.reduce((t, x) => t + x.renov, 0);

    gaps.sort((a, b) => a - b);
    const mediana = gaps.length ? r1(gaps[Math.floor(gaps.length / 2)]) : null;

    const ativasRenovaram = ativas.filter((x) => x.renovou);
    const ativasNovatas = ativas.filter((x) => !x.renovou);
    const somaV = (l) => r2(l.reduce((t, x) => t + x.valor, 0));

    return {
        ok: true,
        geradoEm: agora.toISOString(), hora: horaAgora, hoje, ciclo,
        produtos: cat.map((p) => ({ ...p, recorrente: recorrentes.has(p.produto), detectado: detectados.has(p.produto) })),
        origemLista,
        resumo: {
            ativas: ativas.length,
            ativasValor: somaV(ativas),
            // Quem já renovou ao menos uma vez é assinante; quem está na 1ª
            // semana ainda não foi testado (84% não passam).
            renovaram: ativasRenovaram.length, renovaramValor: somaV(ativasRenovaram),
            novatas: ativasNovatas.length, novatasValor: somaV(ativasNovatas),
            atraso: atraso.length,
            atrasoValor: somaV(atraso),
            atrasoFaixas: {
                '1-3': atraso.filter((x) => x.atrasoFaixa === '1-3').length,
                '4-7': atraso.filter((x) => x.atrasoFaixa === '4-7').length,
                '8-14': atraso.filter((x) => x.atrasoFaixa === '8-14').length,
            },
            perdidas: lista.filter((x) => x.situacao === 'perdida').length,
            canceladas: lista.filter((x) => x.situacao === 'cancelada').length,
            canceladas7: canc7,
            estornadas: lista.filter((x) => x.situacao === 'estornada').length,
            total: lista.length,
            receitaCiclo: somaV(ativas),
            receitaMes: r2(somaV(ativas) * (ciclo === 7 ? 52 / 12 : 30 / ciclo)),
            receitaMesEsperada: r2(esperado30),
            receitaMesCheia: r2(cheio30),
            renov7, renov7V: r2(renov7V), renov30, renov30V: r2(renov30V),
            taxaGeral: taxaGeral == null ? null : r1(100 * taxaGeral),
            taxaAmostra: venceu30,
        },
        hoje_: {
            previstas: previstasHoje.length + hojeD.renov, previstasValor: r2(previstasHojeV + hojeD.renovV),
            restantes: previstasHoje.length, restantesValor: r2(previstasHojeV),
            restantesEsperado: r2(previstasHoje.reduce((t, x) => t + x.valor * taxaDe(x.pagas), 0)),
            realizadas: hojeD.renov, realizadasValor: r2(hojeD.renovV),
            novas: hojeD.novas, novasValor: r2(hojeD.novasV),
            canceladas: hojeD.canc, estornos: hojeD.estornos,
            ontem: { renov: ontemD.renov, renovValor: r2(ontemD.renovV), novas: ontemD.novas, novasValor: r2(ontemD.novasV), canc: ontemD.canc },
            ontemAteAgora: { renov: ontemAteAgora, renovValor: r2(ontemAteAgoraV) },
        },
        serie, agenda, semanas,
        taxasCiclo, retencao,
        porProduto: comTaxa(porProduto, r1Prod, 'produto'),
        porAfiliado: comTaxa(porAfiliado, r1Af, 'afiliado'),
        lista: lista
            .filter((x) => x.situacao === 'ativa' || x.situacao === 'atraso'
                || new Date(x.canceladaEm || x.ultima).getTime() > agora.getTime() - 30 * DIA_MS)
            .sort((a, b) => (a.situacao === b.situacao ? 0 : a.situacao === 'ativa' ? -1 : b.situacao === 'ativa' ? 1 : 0)
                || a.proxima.localeCompare(b.proxima)),
        diagnostico: { ...diag, assinaturas: subs.size, gapMedianoDias: mediana, gaps: gaps.length },
    };
}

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

async function recorrencias({ dias = 120 } = {}) {
    const [rows, cfg, nomes] = await Promise.all([linhas(dias), configuracao(), nomesAfiliados()]);
    return { ...calcula(rows, { ciclo: cfg.ciclo || 7, produtos: cfg.produtos }), config: cfg, afiliadosNomes: nomes };
}

module.exports = { recorrencias, calcula, catalogo, configuracao, gravaConfiguracao };
