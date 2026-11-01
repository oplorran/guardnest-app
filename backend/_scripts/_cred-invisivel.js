'use strict';
// READ-ONLY. Desde 30/ago a venda de credito nao entra em transactions (decisao
// proposital: nao otimizar campanha em cima de credito). Efeito colateral: some
// do relatorio de faturamento. Quanto por dia esta invisivel?
const { Pool } = require('pg');
const TZ = 'America/Sao_Paulo';
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const q = async (s, p = []) => { try { return (await pool.query(s, p)).rows; } catch (e) { return [{ ERRO: e.message || e.code }]; } };
const t = (s) => console.log('\n' + '='.repeat(78) + '\n ' + s + '\n' + '='.repeat(78));
const p = (r) => { if (!r.length) return console.log('   (vazio)'); if (r[0].ERRO) return console.log('   ERRO: ' + r[0].ERRO);
    r.forEach(x => console.log('   ' + Object.entries(x).map(([k, v]) => k + '=' + (v instanceof Date ? v.toISOString().slice(0,10) : String(v ?? '-'))).join('  '))); };
const D = (c) => `(${c} AT TIME ZONE '${TZ}')::date`;

// Do postback cru, so o que e credito, aprovado, e em dolar (o resto e moeda local).
const BASE = `
    FROM postback_logs
   WHERE body->>'sale_status_enum_key'='approved'
     AND COALESCE(body->'product'->>'name', body->>'productName','') ~* 'Spy App Credits|Gram Detect credits|Console Boost|^CU[0-9]'
     AND COALESCE(body->>'currency_enum_key','USD')='USD'`;

(async () => {
    t('1) RECEITA DE CREDITO por dia — o que nao aparece no relatorio');
    p(await q(`
        SELECT ${D('created_at')} dia,
               count(DISTINCT COALESCE(body->>'code', body->>'transactionCode'))::int vendas,
               round(sum(NULLIF(body->>'sale_amount','')::numeric),0) usd
          ${BASE} AND created_at > now()-interval '9 days'
         GROUP BY 1 ORDER BY 1 DESC`));

    t('2) SEPARADO: recarga (front) x upsell CU1-CU7');
    p(await q(`
        SELECT ${D('created_at')} dia,
               count(DISTINCT COALESCE(body->>'code', body->>'transactionCode'))
                 FILTER (WHERE COALESCE(body->'product'->>'name', body->>'productName','') ~* 'Spy App Credits|Gram Detect credits')::int recarga,
               round(sum(NULLIF(body->>'sale_amount','')::numeric)
                 FILTER (WHERE COALESCE(body->'product'->>'name', body->>'productName','') ~* 'Spy App Credits|Gram Detect credits'),0) usd_recarga,
               count(DISTINCT COALESCE(body->>'code', body->>'transactionCode'))
                 FILTER (WHERE COALESCE(body->'product'->>'name', body->>'productName','') ~* 'Console Boost|^CU[0-9]')::int upsell,
               round(sum(NULLIF(body->>'sale_amount','')::numeric)
                 FILTER (WHERE COALESCE(body->'product'->>'name', body->>'productName','') ~* 'Console Boost|^CU[0-9]'),0) usd_upsell
          ${BASE} AND created_at > now()-interval '9 days'
         GROUP BY 1 ORDER BY 1 DESC`));

    t('3) O QUADRO COMPLETO: faturamento visivel + credito invisivel');
    console.log('   "visivel" = transactions (o que o relatorio mostra hoje).');
    console.log('   "credito" = postback cru (real, mas fora do relatorio).\n');
    p(await q(`
        WITH v AS (
            SELECT ${D('created_at')} dia, count(*)::int vendas,
                   round(sum(NULLIF(value,'')::numeric),0) usd
              FROM transactions
             WHERE lower(status)='approved' AND created_at > now()-interval '9 days'
               AND value ~ '^[0-9.]+$'
             GROUP BY 1
        ), c AS (
            SELECT ${D('created_at')} dia,
                   count(DISTINCT COALESCE(body->>'code', body->>'transactionCode'))::int vendas,
                   round(sum(NULLIF(body->>'sale_amount','')::numeric),0) usd
              ${BASE} AND created_at > now()-interval '9 days'
             GROUP BY 1
        )
        SELECT COALESCE(v.dia, c.dia) dia,
               COALESCE(v.vendas,0) vendas_visiveis, COALESCE(v.usd,0) usd_visivel,
               COALESCE(c.vendas,0) vendas_credito, COALESCE(c.usd,0) usd_credito,
               COALESCE(v.usd,0)+COALESCE(c.usd,0) usd_total_real,
               round(100.0*COALESCE(c.usd,0)/greatest(COALESCE(v.usd,0)+COALESCE(c.usd,0),1),1) pct_oculto
          FROM v FULL JOIN c ON c.dia=v.dia ORDER BY 1 DESC`));

    await pool.end();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
