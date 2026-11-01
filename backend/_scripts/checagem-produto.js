'use strict';
// READ-ONLY. Irmão do checagem-diaria.js (que cobre e-mail). Aqui é o lado do
// PRODUTO: conta criada, compra de crédito, upsell de crédito, consumo de
// crédito e uso das ferramentas. Roda em ~10s e não escreve nada.
//
// Uso: node _scripts/checagem-produto.js
const { Pool } = require('pg');
const TZ = 'America/Sao_Paulo';
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const q = async (s, p = []) => { try { return (await pool.query(s, p)).rows; } catch (e) { return [{ ERRO: e.message || e.code }]; } };
const t = (s) => console.log('\n' + '═'.repeat(78) + '\n ' + s + '\n' + '═'.repeat(78));
const dia = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d));
const p = (rows) => {
    if (!rows.length) return console.log('   (vazio)');
    if (rows[0].ERRO) return console.log('   ERRO: ' + rows[0].ERRO);
    for (const r of rows) {
        console.log('   ' + Object.entries(r).map(([k, v]) => {
            if (v instanceof Date) v = dia(v);
            return k + '=' + String(v ?? '-');
        }).join('  '));
    }
};
const D = (c) => `(${c} AT TIME ZONE '${TZ}')::date`;

// Crédito de ENTRADA (o front do console) x UPSELL de crédito (CU1..CU7).
// Lidos do postback cru, não de `transactions` — ver a nota no bloco 2.
const PROD = `COALESCE(body->'product'->>'name', body->>'productName','')`;
const COD = `COALESCE(body->>'code', body->>'transactionCode')`;
const VAL = `NULLIF(body->>'sale_amount','')::numeric`;
const PB_FRONT = `${PROD} ~* 'Spy App Credits|Gram Detect credits|Cr.ditos Gram'`;
const PB_UP = `${PROD} ~* 'Console Boost|^CU[0-9]'`;
const PB_BASE = `
    FROM postback_logs
   WHERE body->>'sale_status_enum_key'='approved'
     AND ${PROD} ~* 'Spy App Credits|Gram Detect credits|Cr.ditos Gram|Console Boost|^CU[0-9]'
     AND COALESCE(body->>'currency_enum_key','USD')='USD'`;

(async () => {
    t('1) CONTAS CRIADAS NO CONSOLE');
    p(await q(`
        SELECT ${D('created_at')} dia, count(*)::int contas,
               count(*) FILTER (WHERE credits > 0)::int com_saldo
          FROM zapspy_users WHERE created_at > now()-interval '9 days'
         GROUP BY 1 ORDER BY 1 DESC`));

    t('2) COMPRA DE CRÉDITO — front x upsell (aprovadas)');
    console.log('   ATENÇÃO À FONTE: desde 30/ago a venda de crédito NÃO entra em');
    console.log('   `transactions` — é decisão proposital do postbacks.js (crédito não');
    console.log('   é aquisição, não pode otimizar campanha). Então aqui a fonte é o');
    console.log('   postback cru, senão o número vem zerado. Só USD; moeda local fica');
    console.log('   de fora porque sale_amount mistura moedas.\n');
    p(await q(`
        SELECT ${D('created_at')} dia,
               count(DISTINCT ${COD}) FILTER (WHERE ${PB_FRONT})::int cred_front,
               round(sum(${VAL}) FILTER (WHERE ${PB_FRONT}),0) usd_front,
               count(DISTINCT ${COD}) FILTER (WHERE ${PB_UP})::int cred_upsell,
               round(sum(${VAL}) FILTER (WHERE ${PB_UP}),0) usd_upsell
          ${PB_BASE} AND created_at > now()-interval '9 days'
         GROUP BY 1 ORDER BY 1 DESC`));

    t('3) ESTEIRA DO CRÉDITO — quem compra o front chega no upsell?');
    console.log('   O upsell tem cloaking: quase todo mundo que chega deveria tentar.');
    console.log('   Janela curta de propósito — postback_logs só tem dado desde 28/ago.\n');
    p(await q(`
        WITH ev AS (
            SELECT lower(body->'customer'->>'email') em,
                   COALESCE(body->'product'->>'name', body->>'productName','') prod,
                   body->>'sale_status_enum_key' key, created_at
              FROM postback_logs
             WHERE created_at > now()-interval '9 days' AND body->'customer'->>'email' IS NOT NULL
        ), f AS (
            SELECT em, min(created_at) quando FROM ev
             WHERE prod ~* 'Spy App Credits|Gram Detect credits' AND key='approved'
             GROUP BY 1
        )
        SELECT count(*)::int comprou_front,
               count(*) FILTER (WHERE c.tentou)::int tentou_upsell,
               count(*) FILTER (WHERE c.aprovou)::int aprovou_upsell,
               round(100.0*count(*) FILTER (WHERE c.tentou)/greatest(count(*),1),1) pct_tentou,
               round(100.0*count(*) FILTER (WHERE c.aprovou)/greatest(count(*) FILTER (WHERE c.tentou),1),1) pct_aprov_de_quem_tentou
          FROM f LEFT JOIN LATERAL (
              SELECT bool_or(true) tentou, bool_or(key='approved') aprovou
                FROM ev x WHERE x.em=f.em AND x.prod ~* 'Console Boost|^CU[0-9]'
                 AND x.created_at >= f.quando
          ) c ON true`));

    t('4) CONSUMO DE CRÉDITO — o produto está sendo usado?');
    console.log('   delta<0 = crédito gasto. É o sinal mais honesto de valor entregue.\n');
    p(await q(`
        SELECT ${D('created_at')} dia,
               count(DISTINCT email) FILTER (WHERE delta < 0)::int usuarios_gastando,
               -sum(delta) FILTER (WHERE delta < 0)::int creditos_gastos,
               sum(delta) FILTER (WHERE delta > 0)::int creditos_dados
          FROM zapspy_credit_ledger WHERE created_at > now()-interval '9 days'
         GROUP BY 1 ORDER BY 1 DESC`));

    t('5) USO DAS FERRAMENTAS — o que a galera realmente aciona (7d)');
    p(await q(`
        SELECT feature ferramenta, count(*)::int usos,
               count(DISTINCT email)::int pessoas
          FROM zapspy_feature_usage WHERE created_at > now()-interval '7 days'
         GROUP BY 1 ORDER BY 2 DESC LIMIT 15`));

    t('6) ANÁLISES RODADAS por dia');
    p(await q(`
        SELECT ${D('created_at')} dia, count(*)::int analises,
               count(DISTINCT email)::int pessoas,
               count(*) FILTER (WHERE status='done' OR finished_at IS NOT NULL)::int concluidas
          FROM zapspy_analyses WHERE created_at > now()-interval '9 days'
         GROUP BY 1 ORDER BY 1 DESC`));

    t('7) ATIVAÇÃO — comprador que criou conta e nunca rodou nada');
    console.log('   É o vazamento clássico: pagou, entrou e não usou. Não vira recompra.\n');
    p(await q(`
        SELECT CASE WHEN a.hit IS NOT NULL THEN '1. rodou ao menos 1 analise'
                    WHEN g.hit IS NOT NULL THEN '2. gastou credito, sem analise'
                    ELSE '3. NUNCA usou nada' END situacao,
               count(*)::int contas
          FROM zapspy_users u
          LEFT JOIN LATERAL (SELECT 1 hit FROM zapspy_analyses x WHERE lower(x.email)=lower(u.email) LIMIT 1) a ON true
          LEFT JOIN LATERAL (SELECT 1 hit FROM zapspy_credit_ledger x WHERE lower(x.email)=lower(u.email) AND x.delta<0 LIMIT 1) g ON true
         WHERE u.created_at > now()-interval '30 days'
         GROUP BY 1 ORDER BY 1`));

    t('8) SALDO PARADO — crédito comprado e não gasto');
    console.log('   Saldo alto parado = valor não entregue e risco de reembolso.\n');
    p(await q(`
        SELECT count(*)::int contas_com_saldo,
               sum(credits)::int creditos_parados,
               round(avg(credits),1) media_por_conta,
               count(*) FILTER (WHERE last_seen_at < now()-interval '14 days')::int sumidos_ha_14d
          FROM zapspy_users WHERE credits > 0`));

    t('9) RECARGA — carrinho e recuperação');
    p(await q(`
        SELECT status, count(*)::int n,
               count(*) FILTER (WHERE recovery_emailed_at IS NOT NULL)::int com_email_recuperacao,
               round(sum(amount_cents)/100.0,0) usd
          FROM zapspy_recharges WHERE created_at > now()-interval '30 days'
         GROUP BY 1 ORDER BY 2 DESC`));

    await pool.end();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
