'use strict';
// READ-ONLY. As vendas caíram junto com a migração (28/08). Isso é queda real
// de mercado ou algo quebrou? Compara mesmo-dia-da-semana e quebra por produto
// e origem, pra separar "caiu tudo junto" de "caiu um funil só".
const { Pool } = require('pg');
const TZ = 'America/Sao_Paulo';
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const NUM = `NULLIF(regexp_replace(replace(COALESCE(value,''),',','.'),'[^0-9.]','','g'),'')::numeric`;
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
    show('colunas de transactions', await q(`
        SELECT string_agg(column_name, ', ' ORDER BY ordinal_position) cols
          FROM information_schema.columns WHERE table_name='transactions'`));

    show('vendas por dia da semana — semana atual vs anterior', await q(`
        WITH x AS (
          SELECT (created_at AT TIME ZONE '${TZ}')::date d,
                 trim(to_char(created_at AT TIME ZONE '${TZ}', 'Day')) dow,
                 ${NUM} v
            FROM transactions
           WHERE lower(status)='approved' AND created_at > now()-interval '15 days')
        SELECT dow,
               count(*) FILTER (WHERE d > (now() AT TIME ZONE '${TZ}')::date - 7)::int esta_sem,
               count(*) FILTER (WHERE d <= (now() AT TIME ZONE '${TZ}')::date - 7
                                  AND d > (now() AT TIME ZONE '${TZ}')::date - 14)::int sem_passada
          FROM x GROUP BY dow
         ORDER BY min(d)`));

    show('vendas por produto — 5d ANTES vs 5d DEPOIS de 28/08', await q(`
        WITH x AS (
          SELECT product_name p, created_at, ${NUM} v FROM transactions
           WHERE lower(status)='approved'
             AND created_at > '2026-08-23' AND created_at < '2026-09-03')
        SELECT coalesce(p,'(sem nome)') produto,
               count(*) FILTER (WHERE created_at < '2026-08-28 19:00')::int antes,
               count(*) FILTER (WHERE created_at >= '2026-08-28 19:00')::int depois
          FROM x GROUP BY 1 HAVING count(*) > 8 ORDER BY 2 DESC LIMIT 25`));

    show('total geral antes/depois do corte (mesma janela de 5 dias)', await q(`
        SELECT count(*) FILTER (WHERE created_at >= '2026-08-23 19:00'
                                  AND created_at < '2026-08-28 19:00')::int antes_5d,
               count(*) FILTER (WHERE created_at >= '2026-08-28 19:00')::int depois_5d
          FROM transactions WHERE lower(status)='approved'`));

    show('status das transações por dia (a aprovação piorou?)', await q(`
        SELECT (created_at AT TIME ZONE '${TZ}')::date dia,
               count(*)::int total,
               count(*) FILTER (WHERE lower(status)='approved')::int aprovada,
               round(100.0*count(*) FILTER (WHERE lower(status)='approved')/greatest(count(*),1),1) pct_aprov
          FROM transactions WHERE created_at > now()-interval '12 days'
         GROUP BY 1 ORDER BY 1 DESC`));

    show('leads novos por dia (o topo do funil secou?)', await q(`
        SELECT (created_at AT TIME ZONE '${TZ}')::date dia, count(*)::int leads
          FROM leads WHERE created_at > now()-interval '12 days'
         GROUP BY 1 ORDER BY 1 DESC`));

    await pool.end();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
