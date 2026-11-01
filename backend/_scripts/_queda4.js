'use strict';
// READ-ONLY. Comparação honesta: dias inteiros, mesmo dia da semana, e SEM os
// produtos de crédito (que hoje moram em zapspy_recharges e antes vinham no
// backfill da PerfectPay dentro de transactions — misturar os dois inventa
// uma queda que não existe).
const { Pool } = require('pg');
const TZ = 'America/Sao_Paulo';
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const NUM = `NULLIF(regexp_replace(replace(COALESCE(value,''),',','.'),'[^0-9.]','','g'),'')::numeric`;
// Produtos de crédito: recarga do console + upsells CU1..CU7.
const CRED = `(product ILIKE '%credits%' OR product ILIKE 'CU_ - Console Boost%')`;
async function q(sql, p = []) { try { return (await pool.query(sql, p)).rows; } catch (e) { return [{ ERRO: e.message.slice(0, 200) }]; } }
function show(t, rows) {
    console.log('\n=== ' + t + ' ===');
    if (!rows.length) return console.log('  (vazio)');
    if (rows[0].ERRO) return console.log('  ERRO: ' + rows[0].ERRO);
    for (const r of rows) console.log('  ' + Object.entries(r).map(([k, v]) => {
        if (v instanceof Date) v = v.toISOString().slice(0, 10);
        return `${k}=${v}`;
    }).join('  '));
}
(async () => {
    show('APROVADAS por dia, SEM crédito (dias inteiros; hoje é parcial)', await q(`
        SELECT (created_at AT TIME ZONE '${TZ}')::date dia,
               trim(to_char(created_at AT TIME ZONE '${TZ}','Dy')) dow,
               count(*)::int vendas,
               round(coalesce(sum(${NUM}),0),0) receita
          FROM transactions
         WHERE lower(status)='approved' AND NOT ${CRED}
           AND created_at > now()-interval '13 days'
         GROUP BY 1,2 ORDER BY 1 DESC`));

    show('mesmo dia da semana: semana atual x anterior (sem crédito, sem hoje)', await q(`
        WITH x AS (
          SELECT (created_at AT TIME ZONE '${TZ}')::date d,
                 trim(to_char(created_at AT TIME ZONE '${TZ}','Dy')) dow
            FROM transactions
           WHERE lower(status)='approved' AND NOT ${CRED}
             AND created_at > now()-interval '15 days'
             AND (created_at AT TIME ZONE '${TZ}')::date < (now() AT TIME ZONE '${TZ}')::date)
        SELECT dow,
               count(*) FILTER (WHERE d > (now() AT TIME ZONE '${TZ}')::date - 8)::int atual,
               count(*) FILTER (WHERE d <= (now() AT TIME ZONE '${TZ}')::date - 8
                                  AND d > (now() AT TIME ZONE '${TZ}')::date - 15)::int anterior
          FROM x GROUP BY dow ORDER BY min(d)`));

    show('upsells: cadeia ZapSpy (X Ai) x cadeia InstaSpy (Gram Detect), 4 dias cheios', await q(`
        WITH x AS (
          SELECT product p, (created_at AT TIME ZONE '${TZ}')::date d
            FROM transactions WHERE lower(status)='approved' AND NOT ${CRED})
        SELECT CASE WHEN p ILIKE 'X Ai%' THEN 'upsell ZapSpy (X Ai)'
                    WHEN p ILIKE 'Gram Detect —%' THEN 'upsell InstaSpy (Gram Detect)'
                    WHEN p = 'ZapSpy.ai' THEN 'front ZapSpy'
                    WHEN p = 'Gram Detect' THEN 'front InstaSpy'
                    ELSE 'outros' END grupo,
               count(*) FILTER (WHERE d BETWEEN DATE '2026-08-29' AND DATE '2026-08-31')::int depois_3d,
               count(*) FILTER (WHERE d BETWEEN DATE '2026-08-22' AND DATE '2026-08-24')::int antes_3d
          FROM x GROUP BY 1 ORDER BY 2 DESC`));

    show('receita total por dia: transactions (sem crédito) + recargas de crédito', await q(`
        WITH t AS (
          SELECT (created_at AT TIME ZONE '${TZ}')::date d, sum(${NUM}) rs
            FROM transactions WHERE lower(status)='approved' AND NOT ${CRED}
             AND created_at > now()-interval '7 days' GROUP BY 1
        ), r AS (
          SELECT (coalesce(approved_at,created_at) AT TIME ZONE '${TZ}')::date d,
                 sum(amount_cents)/100.0 usd
            FROM zapspy_recharges WHERE status='approved'
             AND coalesce(approved_at,created_at) > now()-interval '7 days' GROUP BY 1
        )
        SELECT coalesce(t.d,r.d) dia,
               round(coalesce(t.rs,0),0) transactions_rs,
               round(coalesce(r.usd,0),0) creditos_usd
          FROM t FULL JOIN r ON t.d=r.d ORDER BY 1 DESC`));

    await pool.end();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
