'use strict';
// READ-ONLY. A "queda de anexação" do ZapSpy pode ser artefato do email bump:
// se o e-mail gravado no front e no upsell divergir depois da migração, o
// cruzamento por e-mail quebra e inventa queda. Teste pelo lado inverso:
// de quem comprou UPSELL, quantos acham o front do mesmo dia?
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

(async () => {
    show('de quem comprou UPSELL, quantos acham o front do mesmo dia?', await q(`
        WITH u AS (
          SELECT lower(email) em, ${D} d,
                 CASE WHEN product ILIKE 'X Ai%' THEN 'zap' ELSE 'insta' END cad
            FROM transactions
           WHERE lower(status)='approved'
             AND (product ILIKE 'X Ai%' OR product ILIKE 'Gram Detect —%')
             AND ${D} BETWEEN DATE '2026-08-22' AND DATE '2026-08-31'
        )
        SELECT cad cadeia,
               CASE WHEN d <= DATE '2026-08-24' THEN 'antes' ELSE 'depois' END janela,
               count(*)::int upsells,
               count(*) FILTER (WHERE EXISTS (
                 SELECT 1 FROM transactions f
                  WHERE lower(f.email)=u.em AND lower(f.status)='approved'
                    AND ${D.replace(/created_at/g, 'f.created_at')} = u.d
                    AND ((u.cad='zap' AND f.product='ZapSpy.ai')
                      OR (u.cad='insta' AND f.product='Gram Detect'))))::int achou_front
          FROM u WHERE d <= DATE '2026-08-24' OR d >= DATE '2026-08-29'
         GROUP BY 1,2 ORDER BY 1,2 DESC`));

    show('o e-mail do front e do upsell batem? (amostra depois da migracao)', await q(`
        SELECT ${D} dia, product, email
          FROM transactions
         WHERE lower(status)='approved'
           AND ${D} = DATE '2026-08-31'
           AND (product='ZapSpy.ai' OR product ILIKE 'X Ai%')
         ORDER BY email LIMIT 14`));

    show('quantos e-mails distintos por dia em cada cadeia (front x upsell)', await q(`
        SELECT ${D} dia,
               count(distinct lower(email)) FILTER (WHERE product='ZapSpy.ai')::int em_front_zap,
               count(distinct lower(email)) FILTER (WHERE product ILIKE 'X Ai%')::int em_upsell_zap,
               count(distinct lower(email)) FILTER (WHERE product='Gram Detect')::int em_front_insta,
               count(distinct lower(email)) FILTER (WHERE product ILIKE 'Gram Detect —%')::int em_upsell_insta
          FROM transactions
         WHERE lower(status)='approved' AND created_at > now()-interval '11 days'
         GROUP BY 1 ORDER BY 1 DESC`));

    await pool.end();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
