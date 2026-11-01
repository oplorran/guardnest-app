'use strict';
// READ-ONLY. A queda do upsell do ZapSpy é em toda a esteira (entra menos
// gente) ou num degrau só (página quebrada)? Janelas iguais e mesmos dias da
// semana: 22-24/08 (antes) x 29-31/08 (depois).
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
const D = `(created_at AT TIME ZONE '${TZ}')::date`;
const ANTES = `${D} BETWEEN DATE '2026-08-22' AND DATE '2026-08-24'`;
const DEPOIS = `${D} BETWEEN DATE '2026-08-29' AND DATE '2026-08-31'`;

(async () => {
    show('degrau a degrau — cadeia ZapSpy (X Ai)', await q(`
        SELECT product produto,
               count(*) FILTER (WHERE ${ANTES})::int antes,
               count(*) FILTER (WHERE ${DEPOIS})::int depois
          FROM transactions
         WHERE lower(status)='approved' AND product ILIKE 'X Ai%'
         GROUP BY 1 ORDER BY 2 DESC`));

    show('degrau a degrau — cadeia InstaSpy (Gram Detect)', await q(`
        SELECT product produto,
               count(*) FILTER (WHERE ${ANTES})::int antes,
               count(*) FILTER (WHERE ${DEPOIS})::int depois
          FROM transactions
         WHERE lower(status)='approved' AND product ILIKE 'Gram Detect —%'
         GROUP BY 1 ORDER BY 2 DESC`));

    show('front ZapSpy por idioma', await q(`
        SELECT coalesce(funnel_language,'(vazio)') idioma,
               count(*) FILTER (WHERE ${ANTES})::int antes,
               count(*) FILTER (WHERE ${DEPOIS})::int depois
          FROM transactions
         WHERE lower(status)='approved' AND product='ZapSpy.ai'
         GROUP BY 1 ORDER BY 2 DESC`));

    show('upsell ZapSpy por idioma', await q(`
        SELECT coalesce(funnel_language,'(vazio)') idioma,
               count(*) FILTER (WHERE ${ANTES})::int antes,
               count(*) FILTER (WHERE ${DEPOIS})::int depois
          FROM transactions
         WHERE lower(status)='approved' AND product ILIKE 'X Ai%'
         GROUP BY 1 ORDER BY 2 DESC`));

    // O teste decisivo: de quem comprou o front, quantos compraram ao menos 1
    // upsell da mesma esteira no mesmo dia? Isso isola a esteira do tráfego.
    show('taxa de anexação: comprou front -> comprou ao menos 1 upsell', await q(`
        WITH f AS (
          SELECT lower(email) em, ${D} d,
                 CASE WHEN product='ZapSpy.ai' THEN 'zap' ELSE 'insta' END cad
            FROM transactions
           WHERE lower(status)='approved' AND product IN ('ZapSpy.ai','Gram Detect')
             AND (${ANTES} OR ${DEPOIS})
        )
        SELECT cad cadeia,
               CASE WHEN d <= DATE '2026-08-24' THEN 'antes' ELSE 'depois' END janela,
               count(*)::int compradores_front,
               count(*) FILTER (WHERE EXISTS (
                 SELECT 1 FROM transactions u
                  WHERE lower(u.email)=f.em AND lower(u.status)='approved'
                    AND (u.created_at AT TIME ZONE '${TZ}')::date = f.d
                    AND ((f.cad='zap' AND u.product ILIKE 'X Ai%')
                      OR (f.cad='insta' AND u.product ILIKE 'Gram Detect —%'))))::int com_upsell
          FROM f GROUP BY 1,2 ORDER BY 1,2 DESC`));

    await pool.end();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
