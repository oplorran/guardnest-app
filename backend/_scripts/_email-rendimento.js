'use strict';
/**
 * READ-ONLY. Quanto cada família de disparo rende POR MIL EMAILS.
 *
 * ATENÇÃO A DUAS ARMADILHAS que já me fizeram concluir errado aqui:
 *
 * 1) Não dá para medir receita juntando `email_dispatch_log` com `transactions`
 *    por email numa janela de 7 dias. Duas coisas quebram: o log só tem dados
 *    de ago/2026 pra cá, e o `src` cola no lead — a venda de hoje pode vir de
 *    um clique de julho. Medido assim, o blast v3 aparecia com 37 vendas /
 *    US$ 1,7 mil; pelo `funnel_source` real são 243 vendas / US$ 9,9 mil.
 *    Receita vem do `funnel_source`, que é a atribuição de verdade.
 *
 * 2) Janela de 7 dias por email superestima quem já estava comprando:
 *    `sale_cancelled` e `funnel_abandon` são disparados PARA quem está no meio
 *    da compra, então qualquer venda cai no colo deles. Aquela conta dava
 *    US$ 7,5 mil por mil enviados, o que é atribuição, não efeito.
 *
 * 3) A data do envio é `sent_at`, NÃO `created_at`. 383.981 das 522 mil linhas
 *    do log são backfill (`batch_id LIKE 'reconstruido%'`), inseridas em 2/set
 *    para recuperar o histórico de jul/ago que se perdeu — o `created_at` delas
 *    é a hora da inserção. Filtrando por `created_at`, aparece um pico de
 *    409.793 "envios" em 2/set contra 15 mil/dia normais, e eu quase reportei
 *    isso como um estouro de 27x do teto de aquecimento. O envio real é de 12 a
 *    27 mil/dia. `sent_at` está preenchido em 100% do backfill.
 *
 * Uso: node _scripts/_email-rendimento.js
 */
const { Client } = require('pg');

// src (funnel_source) -> família de disparo (category do dispatch_log).
// O mapa vive em admin-dispatch.js; replicado aqui só para leitura.
const FAMILIA = [
    { fam: 'blast_recovery_v4', srcs: ['email_blast_v4%', 'ac_blast_v4%'], cats: ['blast_recovery_v4', 'blast_recovery_v4_sb'] },
    { fam: 'blast_recovery_v3', srcs: ['email_blast_en%', 'email_blast_es%'], cats: ['blast_recovery_v3'] },
    { fam: 'blast_insta', srcs: ['ac_blast_insta', 'email_blast_insta'], cats: ['blast_insta_v1'] },
    { fam: 'blast_insta_recovery', srcs: ['ac_blast_insta_recov%', 'email_blast_insta_re%'], cats: ['blast_insta_recovery_v1'] },
    { fam: 'blast_openers', srcs: ['email_blast_openers%'], cats: ['blast_openers_v1', 'blast_openers_2', 'blast_openers_3'] },
    { fam: 'blast_clickers', srcs: ['email_blast_clickers%'], cats: ['blast_clickers_v1'] },
    { fam: 'blast_cross_zap', srcs: ['email_blast_cross_za%'], cats: ['blast_cross_zap_v1'] },
];

const DIAS = parseInt(process.env.DIAS || '30', 10);
const n = (x, w) => String(x).padStart(w);

(async () => {
    const c = new Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
    await c.connect();

    const VAL = `NULLIF(regexp_replace(value,'[^0-9.]','','g'),'')::numeric`;
    const linhas = [];
    for (const f of FAMILIA) {
        const cond = f.srcs.map((s, i) => `funnel_source ILIKE $${i + 1}`).join(' OR ');
        const rec = await c.query(
            `SELECT COUNT(*) vendas, COALESCE(SUM(${VAL}),0) receita
               FROM transactions
              WHERE status='approved' AND created_at > NOW() - INTERVAL '${DIAS} days'
                AND (${cond})`, f.srcs,
        );
        const env = await c.query(
            `SELECT COUNT(*) envios, COUNT(DISTINCT lower(email)) pessoas
               FROM email_dispatch_log
              WHERE status='sent'
                AND COALESCE(sent_at, created_at) > NOW() - INTERVAL '${DIAS} days'
                AND category = ANY($1)`, [f.cats],
        );
        linhas.push({
            fam: f.fam,
            envios: +env.rows[0].envios,
            pessoas: +env.rows[0].pessoas,
            vendas: +rec.rows[0].vendas,
            receita: +rec.rows[0].receita,
        });
    }

    for (const l of linhas) l.porMil = l.envios > 0 ? (l.receita / l.envios * 1000) : 0;

    const tEnv = linhas.reduce((a, l) => a + l.envios, 0);
    const tRec = linhas.reduce((a, l) => a + l.receita, 0);

    console.log(`=== RENDIMENTO POR FAMÍLIA DE DISPARO (${DIAS} dias) ===`);
    console.log('   receita pelo funnel_source; envios pelo dispatch_log\n');
    console.log('   família                 envios   pessoas  vendas   receita   por mil   % envio  % receita');
    for (const l of [...linhas].sort((a, b) => b.porMil - a.porMil)) {
        console.log(`   ${l.fam.padEnd(22)}${n(l.envios.toLocaleString('pt-BR'), 9)}${n(l.pessoas.toLocaleString('pt-BR'), 10)}`
            + `${n(l.vendas, 8)}${n('US$ ' + Math.round(l.receita).toLocaleString('pt-BR'), 10)}`
            + `${n('US$ ' + l.porMil.toFixed(0), 10)}${n((l.envios / tEnv * 100).toFixed(1) + '%', 10)}`
            + `${n((l.receita / tRec * 100).toFixed(1) + '%', 11)}`);
    }
    console.log(`   ${'TOTAL'.padEnd(22)}${n(tEnv.toLocaleString('pt-BR'), 9)}${n('', 10)}`
        + `${n(linhas.reduce((a, l) => a + l.vendas, 0), 8)}${n('US$ ' + Math.round(tRec).toLocaleString('pt-BR'), 10)}`
        + `${n('US$ ' + (tRec / tEnv * 1000).toFixed(0), 10)}`);

    // Massa (todo mundo) contra engajado (abriu/clicou antes).
    const engaj = ['blast_openers', 'blast_clickers', 'blast_cross_zap'];
    const eng = linhas.filter(l => engaj.includes(l.fam));
    const mas = linhas.filter(l => !engaj.includes(l.fam));
    const soma = (ls, k) => ls.reduce((a, l) => a + l[k], 0);
    console.log('\n=== MASSA vs ENGAJADO ===');
    console.log(`   massa    : ${soma(mas, 'envios').toLocaleString('pt-BR')} envios  →  US$ ${Math.round(soma(mas, 'receita')).toLocaleString('pt-BR')}`
        + `   (US$ ${(soma(mas, 'receita') / soma(mas, 'envios') * 1000).toFixed(0)} por mil)`);
    console.log(`   engajado : ${soma(eng, 'envios').toLocaleString('pt-BR')} envios  →  US$ ${Math.round(soma(eng, 'receita')).toLocaleString('pt-BR')}`
        + `   (US$ ${(soma(eng, 'receita') / soma(eng, 'envios') * 1000).toFixed(0)} por mil)`);
    const razao = (soma(eng, 'receita') / soma(eng, 'envios')) / (soma(mas, 'receita') / soma(mas, 'envios'));
    console.log(`\n   o email para engajado rende ${razao.toFixed(1)}x mais por envio,`);
    console.log(`   e representa só ${(soma(eng, 'envios') / tEnv * 100).toFixed(1)}% do volume.`);

    await c.end();
})().catch(e => { console.error('ERRO: ' + e.message); process.exit(1); });
