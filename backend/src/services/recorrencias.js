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
        if (r.status === 'cancelled') { p.cancelamentos++; continue; }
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
        if (r.status === 'cancelled') {
            // A Paggins reescreve o status do MESMO pedido; o updated_at é a hora
            // do cancelamento, o created_at é a da compra.
            const em = new Date(r.updated_at || r.created_at);
            if (!s.cancelada_em || em > s.cancelada_em) s.cancelada_em = em;
            continue;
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
    // venceu[k] = assinaturas cuja k-ésima renovação já venceu; renovou[k] = quantas pagaram
    const venceu = [], renovou = [];
    const gaps = [];
    let venceu30 = 0, renovou30 = 0;
    const limite30 = agora.getTime() - 30 * DIA_MS;

    for (const s of subs.values()) {
        const pagas = s.cobrancas.filter((c) => c.status === 'approved' || c.status === 'refunded' || c.status === 'chargeback');
        if (!pagas.length) {
            // Só cancelamento, sem cobrança aprovada registrada: não é assinatura
            // que a gente tenha visto pagar. Conta o cancelamento no dia e segue.
            if (s.cancelada_em) diaDe(diaSP(s.cancelada_em)).canc++;
            continue;
        }
        pagas.sort((a, b) => a.em - b.em);
        for (let i = 0; i < pagas.length; i++) {
            const c = pagas[i];
            const d = diaDe(diaSP(c.em));
            if (c.status !== 'approved') d.estornos++;
            if (i === 0) { d.novas++; d.novasV += c.preco; } else {
                d.renov++; d.renovV += c.preco;
                gaps.push((c.em - pagas[i - 1].em) / DIA_MS);
            }
        }
        const ultima = pagas[pagas.length - 1];
        const aprovadas = pagas.filter((c) => c.status === 'approved');
        const n = pagas.length;
        const proxima = new Date(ultima.em.getTime() + ciclo * DIA_MS);
        const proximaDia = diaSP(proxima);
        const cancelada = s.cancelada_em && s.cancelada_em >= ultima.em;
        let situacao;
        if (cancelada) situacao = 'cancelada';
        else if (ultima.status !== 'approved') situacao = 'estornada';
        else if (proximaDia >= hoje) situacao = 'ativa';
        else if (proxima.getTime() > agora.getTime() - 2 * ciclo * DIA_MS) situacao = 'atraso';
        else situacao = 'perdida';
        if (cancelada) diaDe(diaSP(s.cancelada_em)).canc++;

        // Taxa de renovação: cada cobrança i define o vencimento da renovação
        // i+1 (em + ciclo). Venceu se já passou da graça e a assinatura não foi
        // cancelada antes do vencimento. Renovou se existe a cobrança i+1.
        for (let i = 0; i < pagas.length; i++) {
            if (pagas[i].status !== 'approved') break;
            const venc = pagas[i].em.getTime() + ciclo * DIA_MS;
            if (venc > limiteVencida) break;
            if (s.cancelada_em && s.cancelada_em.getTime() < venc && i === pagas.length - 1) break;
            const k = i + 1;
            venceu[k] = (venceu[k] || 0) + 1;
            const pagou = pagas[i + 1] && pagas[i + 1].status !== 'cancelled';
            if (pagou) renovou[k] = (renovou[k] || 0) + 1;
            if (venc > limite30) { venceu30++; if (pagou) renovou30++; }
        }

        lista.push({
            email: s.email, cliente: s.cliente, produto: s.produto, afiliado: s.cod || null,
            tipo: pagas[0].tipo || null,
            cobrancas: n, pagas: aprovadas.length,
            total: r2(aprovadas.reduce((t, c) => t + c.preco, 0)),
            valor: r2(ultima.preco),
            primeira: pagas[0].em.toISOString(), ultima: ultima.em.toISOString(),
            proxima: proxima.toISOString(), proximaDia,
            diasAtraso: proximaDia < hoje ? Math.round((agora.getTime() - proxima.getTime()) / DIA_MS) : 0,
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
        // Sem amostra naquele ciclo: a última taxa com amostra, senão a geral.
        for (let j = k - 1; j >= 1; j--) {
            const u = taxasCiclo.find((x) => x.ciclo === j);
            if (u && u.venceram >= AMOSTRA_MIN) return u.renovaram / u.venceram;
        }
        return taxaGeral == null ? 1 : taxaGeral;
    };

    // ---- hoje e ontem ----
    const ativas = lista.filter((x) => x.situacao === 'ativa');
    const atraso = lista.filter((x) => x.situacao === 'atraso');
    const hojeD = porDia.get(hoje) || { novas: 0, novasV: 0, renov: 0, renovV: 0, canc: 0, estornos: 0 };
    const ontemD = porDia.get(ontem) || { novas: 0, novasV: 0, renov: 0, renovV: 0, canc: 0, estornos: 0 };
    const previstasHoje = ativas.filter((x) => x.proximaDia === hoje);
    const previstasHojeV = previstasHoje.reduce((t, x) => t + x.valor, 0);
    // Ontem até a mesma hora: renovações de ontem com hora <= agora.
    const horaMin = horaSP(agora);
    let ontemAteAgora = 0, ontemAteAgoraV = 0;
    for (const s of subs.values()) {
        const pagas = s.cobrancas.filter((c) => c.status === 'approved').sort((a, b) => a.em - b.em);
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

    // ---- agenda dos próximos 7 dias (ativas por dia de vencimento) ----
    const agenda = [];
    for (let i = 0; i < 7; i++) {
        const d = somaDia(hoje, i);
        const l = ativas.filter((x) => x.proximaDia === d);
        agenda.push({ d, n: l.length, valor: r2(l.reduce((t, x) => t + x.valor, 0)) });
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
    for (const x of ativas) {
        let p = 1;
        let k = x.pagas;              // próxima cobrança é a k-ésima renovação
        let dia = x.proximaDia;
        while (dia < fim) {
            p *= taxaDe(k);
            if (dia >= hoje) {
                const w = mapaSem.get(segundaDe(dia));
                if (w) { w.cobrancas++; w.valorCheio += x.valor; w.esperadas += p; w.valorEsperado += x.valor * p; }
            }
            dia = somaDia(dia, ciclo); k++;
        }
    }
    for (const w of semanas) {
        w.valorCheio = r2(w.valorCheio); w.valorEsperado = r2(w.valorEsperado); w.esperadas = Math.round(w.esperadas);
    }

    // ---- por produto e por afiliado (ativas) ----
    const porProduto = new Map(), porAfiliado = new Map();
    for (const x of lista) {
        const pp = porProduto.get(x.produto) || { produto: x.produto, ativas: 0, valor: 0, atraso: 0, canceladas: 0, total: 0 };
        pp.total++;
        if (x.situacao === 'ativa') { pp.ativas++; pp.valor += x.valor; }
        if (x.situacao === 'atraso') pp.atraso++;
        if (x.situacao === 'cancelada') pp.canceladas++;
        porProduto.set(x.produto, pp);
        if (x.afiliado) {
            const pa = porAfiliado.get(x.afiliado) || { afiliado: x.afiliado, ativas: 0, valor: 0, total: 0 };
            pa.total++;
            if (x.situacao === 'ativa') { pa.ativas++; pa.valor += x.valor; }
            porAfiliado.set(x.afiliado, pa);
        }
    }

    // Cobranças canceladas nos últimos 7 dias e estornos, pra churn do período.
    const canc7 = serie.slice(-7).reduce((t, x) => t + x.canc, 0);
    const renov7 = serie.slice(-7).reduce((t, x) => t + x.renov, 0);
    const renov7V = serie.slice(-7).reduce((t, x) => t + x.renovV, 0);
    const renov30V = serie.reduce((t, x) => t + x.renovV, 0);
    const renov30 = serie.reduce((t, x) => t + x.renov, 0);

    gaps.sort((a, b) => a - b);
    const mediana = gaps.length ? r1(gaps[Math.floor(gaps.length / 2)]) : null;

    return {
        ok: true,
        geradoEm: agora.toISOString(), hora: horaAgora, hoje, ciclo,
        // Catálogo com a marcação atual, pra tela deixar você escolher.
        produtos: cat.map((p) => ({ ...p, recorrente: recorrentes.has(p.produto), detectado: detectados.has(p.produto) })),
        origemLista,
        resumo: {
            ativas: ativas.length,
            ativasValor: r2(ativas.reduce((t, x) => t + x.valor, 0)),
            atraso: atraso.length,
            atrasoValor: r2(atraso.reduce((t, x) => t + x.valor, 0)),
            perdidas: lista.filter((x) => x.situacao === 'perdida').length,
            canceladas: lista.filter((x) => x.situacao === 'cancelada').length,
            canceladas7: canc7,
            estornadas: lista.filter((x) => x.situacao === 'estornada').length,
            total: lista.length,
            // Receita recorrente: o que as ativas pagam por ciclo, e por mês (ciclo
            // semanal → 52/12 ciclos por mês).
            receitaCiclo: r2(ativas.reduce((t, x) => t + x.valor, 0)),
            receitaMes: r2(ativas.reduce((t, x) => t + x.valor, 0) * (ciclo === 7 ? 52 / 12 : 30 / ciclo)),
            renov7, renov7V: r2(renov7V), renov30, renov30V: r2(renov30V),
            taxaGeral: taxaGeral == null ? null : r1(100 * taxaGeral),
            taxaAmostra: venceu30,
        },
        hoje_: {
            // Quem já renovou hoje saiu de "vence hoje" (a próxima foi pra
            // frente), então o previsto do dia é o que ainda falta MAIS o que já
            // entrou. Sem isso a barra passava de 100% às 10 da manhã.
            previstas: previstasHoje.length + hojeD.renov, previstasValor: r2(previstasHojeV + hojeD.renovV),
            restantes: previstasHoje.length, restantesValor: r2(previstasHojeV),
            realizadas: hojeD.renov, realizadasValor: r2(hojeD.renovV),
            novas: hojeD.novas, novasValor: r2(hojeD.novasV),
            canceladas: hojeD.canc, estornos: hojeD.estornos,
            ontem: { renov: ontemD.renov, renovValor: r2(ontemD.renovV), novas: ontemD.novas, novasValor: r2(ontemD.novasV), canc: ontemD.canc },
            ontemAteAgora: { renov: ontemAteAgora, renovValor: r2(ontemAteAgoraV) },
        },
        serie, agenda, semanas,
        taxasCiclo,
        porProduto: [...porProduto.values()].map((p) => ({ ...p, valor: r2(p.valor) })).sort((a, b) => b.ativas - a.ativas),
        porAfiliado: [...porAfiliado.values()].map((p) => ({ ...p, valor: r2(p.valor) })).sort((a, b) => b.ativas - a.ativas),
        // Lista inteira (ativas, atraso e as encerradas recentes) ordenada pela
        // próxima cobrança; a tela filtra e pagina.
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

async function recorrencias({ dias = 120 } = {}) {
    const [rows, cfg] = await Promise.all([linhas(dias), configuracao()]);
    return { ...calcula(rows, { ciclo: cfg.ciclo || 7, produtos: cfg.produtos }), config: cfg };
}

module.exports = { recorrencias, calcula, catalogo, configuracao, gravaConfiguracao };
