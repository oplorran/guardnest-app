'use strict';
/**
 * CHECAGEM PRODUTO — o que acontece DEPOIS da venda: conta criada no console,
 * ativação, crédito comprado, crédito consumido e upsell de crédito.
 *
 *   cd backend && node _scripts/checagem-produto.js
 *
 * Somente leitura. É o par do `checagem-diaria.js`, que mede venda e e-mail.
 * Os limiares de decisão ficam escritos junto de cada bloco pra não depender
 * de memória.
 *
 * POR QUE ESTE ARQUIVO ESTAVA FALTANDO
 * O PENDENCIAS.md e o HANDOFF.md mandam rodar este script desde agosto, mas ele
 * foi escrito na máquina Windows e nunca chegou a ser commitado: no Mac o comando
 * morria em MODULE_NOT_FOUND. Reescrito em 3/set a partir do schema em produção.
 */
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const q = async (s, p) => (await pool.query(s, p)).rows;
const t = (s) => console.log('\n' + '═'.repeat(78) + '\n ' + s + '\n' + '═'.repeat(78));
const TZ = 'America/Sao_Paulo';
const dia = (d) => d.toISOString().slice(0, 10);
const n = (x, w = 6) => String(x ?? 0).padStart(w);
const pct = (a, b) => (b ? (100 * a / b).toFixed(1) + '%' : '—');

// Mesma definição de venda válida do checagem-diaria.js, pra os números baterem.
const VENDA_OK = `lower(status) IN ('approved','paid','completed')`;
const RECARGA_OK = `lower(status) IN ('approved','paid','completed')`;

(async () => {
    t('1) COMPRADOR → CONTA NO CONSOLE — o gargalo que a gente vigia');
    console.log('   Quem compra recebe o link do console por e-mail. Se a % cair, o problema');
    console.log('   é entrega de e-mail ou o link na página de obrigado.');
    console.log('   É COORTE, casada por e-mail: do comprador daquele dia, tem conta hoje?');
    console.log('   A razão simples (contas do dia / compradores do dia) NÃO serve mais:');
    console.log('   desde que o console aceita cadastro só com e-mail, nascem contas de quem');
    console.log('   nunca comprou e o número passa de 200%, o que não quer dizer nada.');
    console.log('   Antes de 28/ago a tabela do console não era usada — daí o ~1% no começo,');
    console.log('   que é ausência de dado e não queda de conversão.\n');
    for (const r of await q(`
        WITH compradores AS (
            SELECT lower(email) AS em, min((created_at AT TIME ZONE $1)::date) AS d
              FROM transactions
             WHERE ${VENDA_OK} AND email IS NOT NULL
               AND created_at > now() - interval '9 days'
             GROUP BY 1
        )
        SELECT c.d, count(*)::int compradores, count(u.email)::int com_conta
          FROM compradores c
          LEFT JOIN zapspy_users u ON lower(u.email) = c.em
         GROUP BY 1 ORDER BY 1 DESC`, [TZ]))
        console.log(`   ${dia(r.d)}   compradores=${n(r.compradores, 4)}   com conta=${n(r.com_conta, 4)}   ${pct(r.com_conta, r.compradores)}`);

    console.log('\n   De onde vêm as contas dos últimos 7 dias:');
    for (const r of await q(`
        SELECT count(*)::int total,
               count(*) FILTER (WHERE pp_sale_code IS NOT NULL)::int com_venda,
               count(*) FILTER (WHERE pp_sale_code IS NULL)::int sem_venda
          FROM zapspy_users WHERE created_at > now() - interval '7 days'`))
        console.log(`     total=${n(r.total, 5)}   com código de venda=${n(r.com_venda, 5)}   ` +
            `só com e-mail=${n(r.sem_venda, 5)}   (${pct(r.sem_venda, r.total)} do total)`);

    t('2) ATIVAÇÃO — a conta nova rodou alguma ferramenta?');
    console.log('   Pendência aberta: ~28% das contas nunca rodam nada. Se piorar, olhar');
    console.log('   o nudge D1 (activation_emailed_at) e o teto dele.\n');
    for (const r of await q(`
        SELECT (u.created_at AT TIME ZONE $1)::date d, count(*)::int contas,
               count(*) FILTER (WHERE EXISTS (
                   SELECT 1 FROM zapspy_credit_ledger l
                    WHERE lower(l.email) = lower(u.email) AND l.delta < 0
               ))::int usaram
          FROM zapspy_users u
         WHERE u.created_at > now() - interval '9 days'
         GROUP BY 1 ORDER BY 1 DESC`, [TZ]))
        console.log(`   ${dia(r.d)}   contas=${n(r.contas, 4)}   usaram=${n(r.usaram, 4)}   ${pct(r.usaram, r.contas)}`);

    t('3) COMPRA DE CRÉDITOS (recarga) — aprovadas por dia');
    console.log('   "tentativas" inclui recusado e pendente: é o denominador da conversão');
    console.log('   do checkout de recarga.\n');
    for (const r of await q(`
        SELECT (coalesce(approved_at, created_at) AT TIME ZONE $1)::date d,
               count(*) FILTER (WHERE ${RECARGA_OK})::int aprovadas,
               count(DISTINCT lower(email)) FILTER (WHERE ${RECARGA_OK})::int pessoas,
               coalesce(sum(credits) FILTER (WHERE ${RECARGA_OK}),0)::int creditos,
               round(coalesce(sum(amount_cents) FILTER (WHERE ${RECARGA_OK}),0)/100.0)::int receita,
               count(*)::int tentativas
          FROM zapspy_recharges
         WHERE coalesce(approved_at, created_at) > now() - interval '9 days'
         GROUP BY 1 ORDER BY 1 DESC`, [TZ]))
        console.log(`   ${dia(r.d)}   aprovadas=${n(r.aprovadas, 3)}   pessoas=${n(r.pessoas, 3)}   ` +
            `creditos=${n(r.creditos, 7)}   US$${n(r.receita, 6)}   de ${n(r.tentativas, 3)} tentativas (${pct(r.aprovadas, r.tentativas)})`);

    t('4) CRÉDITO CONSUMIDO POR FERRAMENTA — 7 dias');
    console.log('   Se uma ferramenta domina o consumo, é ela que sustenta a recarga.\n');
    for (const r of await q(`
        SELECT coalesce(nullif(service,''), coalesce(nullif(reason,''),'(sem rótulo)')) AS ferramenta,
               count(*)::int execucoes, sum(-delta)::int creditos,
               count(DISTINCT lower(email))::int pessoas
          FROM zapspy_credit_ledger
         WHERE delta < 0 AND created_at > now() - interval '7 days'
         GROUP BY 1 ORDER BY creditos DESC LIMIT 12`))
        console.log(`   ${String(r.ferramenta).slice(0, 28).padEnd(28)} execucoes=${n(r.execucoes, 6)}   creditos=${n(r.creditos, 7)}   pessoas=${n(r.pessoas, 5)}`);

    t('5) CRÉDITO PARADO — dinheiro que já foi pago e não foi usado');
    console.log('   Pendência aberta: nudge pras contas sumidas antes que vire disputa.\n');
    for (const r of await q(`
        SELECT faixa, count(*)::int contas, sum(credits)::int creditos FROM (
            SELECT credits, CASE
                     WHEN last_seen_at IS NULL THEN '4. nunca voltou'
                     WHEN last_seen_at > now() - interval '3 days'  THEN '1. ativo (3d)'
                     WHEN last_seen_at > now() - interval '7 days'  THEN '2. sumido 3-7d'
                     ELSE '3. sumido +7d' END AS faixa
              FROM zapspy_users WHERE credits > 0
        ) x GROUP BY 1 ORDER BY 1`))
        console.log(`   ${r.faixa.padEnd(20)} contas=${n(r.contas, 5)}   creditos parados=${n(r.creditos, 8)}`);

    t('6) UPSELL DE CRÉDITOS — front de recarga → cu1..cu7');
    console.log('   "tentou" = aprovado + recusado + cancelado.');
    console.log('   ATENÇÃO ao ler chegou%: ele mede quem TENTOU COMPRAR, não quem VIU a');
    console.log('   página. chegou%=61 no cu1 já foi lido como "39% não viram a oferta" e');
    console.log('   está errado: medido pelo evento de página (filtrando /credits-*/upsell/,');
    console.log('   porque upsell_N_view é compartilhado com o funil de insta), 283 recargas');
    console.log('   aprovadas geraram 286 visualizações do cu1 — cobertura ~100%. O que');
    console.log('   chegou% mostra é oferta: dos que veem, ~42% clicam em aceitar.\n');
    try {
        const { creditFunnelReport } = require('../src/lib/credit-funnel-report');
        const rep = await creditFunnelReport(pool, {});
        for (const s of rep.steps)
            console.log(`   ${String(s.etapa).padEnd(14)} chegou=${n(s.chegou, 5)}   aprov=${n(s.aprovado, 4)}   ` +
                `recus=${n(s.recusado, 4)}   tent=${n(s.tentativas, 4)}   ` +
                `aprov%=${(s.aprov_pct ?? '—')}   chegou%=${(s.chegou_vs_aprov_anterior_pct ?? '—')}`);
        console.log('\n   (janela limitada pelo postback_logs — ver credit-upsell-funnel.js pra 48h)');
    } catch (e) {
        console.log('   nao consegui montar o funil de upsell: ' + e.message);
    }

    await pool.end();
})().catch((e) => { console.error('FATAL', e.message); process.exit(1); });
