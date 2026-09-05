/**
 * (A) Quanto o painel distorce: reproduz o CASE do admin-stats.js e compara com
 *     a conta honesta (tudo em dólar, tudo convertido).
 *
 * (B) Receita por campanha com a jornada inteira. O metadata.ref só existe na
 *     venda de entrada, então o upsell é ligado pelo e-mail do comprador — sem
 *     isso a campanha aparece valendo só o front e a decisão de escala sai
 *     errada, porque o dinheiro está na esteira.
 */
const { Client } = require('pg');
const db = new Client({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: false }, statement_timeout: 240000,
});

const CAMBIO = 1 / 0.18; // mesmo CONVERSION_BRL_TO_USD default do backend
const REF = `(raw_data::jsonb -> 'metadata' ->> 'ref')`;
const NUM = `value ~ '^[0-9]+(\\.[0-9]+)?$'`;
const FRONT = `(product IN ('ZapSpy.ai','Gram Detect','Gram Espião','Gram Espía','Detector de Infidelidad'))`;

(async () => {
    await db.connect();

    console.log('(A) o que o painel MOSTRA vs a receita REAL, em BRL\n');
    const a = await db.query(`
        SELECT created_at::date dia,
               ROUND(SUM(CASE WHEN funnel_source='perfectpay'
                              THEN value::numeric * ${CAMBIO.toFixed(2)}
                              ELSE value::numeric END), 0) painel,
               ROUND(SUM(value::numeric) * ${CAMBIO.toFixed(2)}, 0) real_brl
          FROM transactions
         WHERE status='approved' AND ${NUM} AND created_at > now()-interval '19 days'
         GROUP BY 1 ORDER BY 1`);
    console.log('   dia          painel mostra    receita real    subestima em');
    a.rows.forEach((x) => {
        const perda = Number(x.real_brl) - Number(x.painel);
        const pct = (100 * perda / Number(x.real_brl)).toFixed(0);
        console.log('   ' + new Date(x.dia).toISOString().slice(0, 10) +
            String(x.painel).padStart(14) + String(x.real_brl).padStart(16) +
            String(perda + ' (' + pct + '%)').padStart(18));
    });

    console.log('\n(B) RECEITA POR CAMPANHA com jornada completa — 14 dias\n');
    const b = await db.query(`
        WITH fronts AS (
            SELECT DISTINCT ON (lower(email)) lower(email) em, ${REF} ref, created_at
              FROM transactions
             WHERE status='approved' AND ${NUM} AND ${FRONT} AND ${REF} IS NOT NULL
               AND created_at > now()-interval '14 days'
             ORDER BY lower(email), created_at),
        jornada AS (
            SELECT f.ref, f.em,
                   SUM(t.value::numeric) gasto,
                   COUNT(*) FILTER (WHERE NOT ${FRONT}) upsells
              FROM fronts f
              JOIN transactions t ON lower(t.email) = f.em AND t.status='approved' AND ${NUM}
                                AND t.created_at >= f.created_at
             GROUP BY 1, 2)
        SELECT ref,
               COUNT(*)::int compradores,
               ROUND(SUM(gasto), 0) receita_total,
               ROUND(AVG(gasto), 2) por_comprador,
               ROUND(AVG(upsells), 2) upsells_por_front,
               ROUND(100.0*COUNT(*) FILTER (WHERE upsells = 0)/COUNT(*), 0) pct_sem_upsell
          FROM jornada GROUP BY 1 HAVING COUNT(*) >= 10
         ORDER BY por_comprador DESC`);
    console.log('   campanha     compradores  receita   $/comprador  upsell/front  sem upsell');
    b.rows.forEach((x) => console.log('   ' + String(x.ref).padEnd(13) + String(x.compradores).padStart(9) +
        String(x.receita_total).padStart(10) + String(x.por_comprador).padStart(13) +
        String(x.upsells_por_front).padStart(13) + String(x.pct_sem_upsell + '%').padStart(12)));

    const tot = b.rows.reduce((s, x) => s + Number(x.compradores), 0);
    const rec = b.rows.reduce((s, x) => s + Number(x.receita_total), 0);
    console.log(`\n   ${tot} compradores nessas campanhas, $${rec} — media $${(rec / tot).toFixed(2)}/comprador`);
    console.log('   melhor: ' + b.rows[0].ref + ' ($' + b.rows[0].por_comprador + ')  |  pior: ' +
        b.rows[b.rows.length - 1].ref + ' ($' + b.rows[b.rows.length - 1].por_comprador + ')');

    await db.end();
})().catch((e) => { console.error('ERRO ' + e.message); process.exit(1); });
