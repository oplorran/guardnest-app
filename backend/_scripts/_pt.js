'use strict';
// READ-ONLY. O suspeito apontado (cloak de preco PT do ZapSpy) so importa se o
// PT tiver volume. Confere por funnel_language e, como o campo pode vir torto do
// backfill, tambem pela moeda/preco praticado.
const { Pool } = require('pg');
const TZ = 'America/Sao_Paulo';
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
async function q(sql) { try { return (await pool.query(sql)).rows; } catch (e) { return [{ ERRO: e.message.slice(0, 200) }]; } }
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
    show('idioma das vendas da cadeia ZapSpy (45d)', await q(`
        SELECT coalesce(funnel_language,'(vazio)') idioma, count(*)::int vendas
          FROM transactions
         WHERE lower(status)='approved'
           AND (product='ZapSpy.ai' OR product ILIKE 'X Ai%')
           AND created_at > now()-interval '45 days'
         GROUP BY 1 ORDER BY 2 DESC`));

    show('idioma SO no periodo pos-migracao (dado ao vivo, sem backfill)', await q(`
        SELECT coalesce(funnel_language,'(vazio)') idioma, count(*)::int vendas
          FROM transactions
         WHERE lower(status)='approved'
           AND (product='ZapSpy.ai' OR product ILIKE 'X Ai%')
           AND created_at >= '2026-08-28 22:00'::timestamptz
         GROUP BY 1 ORDER BY 2 DESC`));

    // Se houvesse venda PT de verdade, o preco apareceria em faixa de reais.
    show('faixas de valor da cadeia ZapSpy pos-migracao (R$ vs US$)', await q(`
        SELECT round(NULLIF(regexp_replace(replace(COALESCE(value,''),',','.'),'[^0-9.]','','g'),'')::numeric,0) valor,
               count(*)::int vendas
          FROM transactions
         WHERE lower(status)='approved'
           AND (product='ZapSpy.ai' OR product ILIKE 'X Ai%')
           AND created_at >= '2026-08-28 22:00'::timestamptz
         GROUP BY 1 ORDER BY 2 DESC LIMIT 12`));

    await pool.end();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
