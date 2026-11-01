'use strict';
// READ-ONLY. Dois sinais na queda: menos tentativas E menor % de aprovação.
// Aqui separo os dois e vejo se é um funil/idioma específico ou tudo junto.
const { Pool } = require('pg');
const TZ = 'America/Sao_Paulo';
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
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
const CORTE = `'2026-08-28 22:00'`; // migração, em UTC

(async () => {
    show('status por dia (o que substituiu as aprovadas?)', await q(`
        SELECT (created_at AT TIME ZONE '${TZ}')::date dia, lower(status) st, count(*)::int n
          FROM transactions WHERE created_at > now()-interval '11 days'
         GROUP BY 1,2 ORDER BY 1 DESC, 3 DESC`));

    show('APROVADAS por idioma — 5d antes vs 5d depois', await q(`
        SELECT coalesce(funnel_language,'(vazio)') idioma,
               count(*) FILTER (WHERE created_at >= ${CORTE}-interval '5 days'
                                  AND created_at < ${CORTE})::int antes,
               count(*) FILTER (WHERE created_at >= ${CORTE})::int depois
          FROM transactions WHERE lower(status)='approved'
           AND created_at >= ${CORTE}-interval '5 days'
         GROUP BY 1 ORDER BY 2 DESC`));

    show('APROVADAS por origem de funil — 5d antes vs 5d depois', await q(`
        SELECT coalesce(funnel_source,'(vazio)') origem,
               count(*) FILTER (WHERE created_at >= ${CORTE}-interval '5 days'
                                  AND created_at < ${CORTE})::int antes,
               count(*) FILTER (WHERE created_at >= ${CORTE})::int depois
          FROM transactions WHERE lower(status)='approved'
           AND created_at >= ${CORTE}-interval '5 days'
         GROUP BY 1 ORDER BY 2 DESC LIMIT 20`));

    show('APROVADAS por produto — 5d antes vs 5d depois', await q(`
        SELECT coalesce(product,'(vazio)') produto,
               count(*) FILTER (WHERE created_at >= ${CORTE}-interval '5 days'
                                  AND created_at < ${CORTE})::int antes,
               count(*) FILTER (WHERE created_at >= ${CORTE})::int depois
          FROM transactions WHERE lower(status)='approved'
           AND created_at >= ${CORTE}-interval '5 days'
         GROUP BY 1 ORDER BY 2 DESC LIMIT 20`));

    show('LEADS por origem — 5d antes vs 5d depois', await q(`
        SELECT coalesce(funnel_source,'(vazio)') origem,
               count(*) FILTER (WHERE created_at >= ${CORTE}-interval '5 days'
                                  AND created_at < ${CORTE})::int antes,
               count(*) FILTER (WHERE created_at >= ${CORTE})::int depois
          FROM leads WHERE created_at >= ${CORTE}-interval '5 days'
         GROUP BY 1 ORDER BY 2 DESC LIMIT 20`));

    show('rastreio: aprovadas COM fbc/fbp/gclid (o pixel voltou?)', await q(`
        SELECT (created_at AT TIME ZONE '${TZ}')::date dia, count(*)::int aprovadas,
               count(*) FILTER (WHERE fbc IS NOT NULL AND fbc <> '')::int com_fbc,
               count(*) FILTER (WHERE fbp IS NOT NULL AND fbp <> '')::int com_fbp,
               count(*) FILTER (WHERE visitor_id IS NOT NULL)::int com_visitor
          FROM transactions WHERE lower(status)='approved'
           AND created_at > now()-interval '11 days'
         GROUP BY 1 ORDER BY 1 DESC`));

    await pool.end();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
