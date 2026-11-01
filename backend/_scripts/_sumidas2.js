'use strict';
// READ-ONLY. Agora com a chave certa: transactions.transaction_id = 'PP_'||code.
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
const APROV = `body::jsonb->>'sale_status_enum' IN ('2','8','10')`;
const W = `
  WITH w AS (
    SELECT DISTINCT ON (body::jsonb->>'code')
           body::jsonb->>'code' sale,
           (created_at AT TIME ZONE '${TZ}')::date dia,
           coalesce(body::jsonb->'product'->>'name','(sem nome)') produto,
           lower(body::jsonb->'customer'->>'email') email,
           NULLIF(body::jsonb->>'sale_amount','')::numeric valor
      FROM postback_logs
     WHERE content_type='perfectpay_webhook' AND ${APROV}
       AND created_at > now()-interval '7 days'
     ORDER BY body::jsonb->>'code', created_at)`;

(async () => {
    show('por dia: webhook aprovado x registrado em transactions', await q(`${W}
        SELECT dia, count(*)::int webhook,
               count(*) FILTER (WHERE EXISTS (
                 SELECT 1 FROM transactions t WHERE t.transaction_id = 'PP_'||w.sale))::int registrado,
               count(*) FILTER (WHERE NOT EXISTS (
                 SELECT 1 FROM transactions t WHERE t.transaction_id = 'PP_'||w.sale))::int sumido
          FROM w GROUP BY 1 ORDER BY 1 DESC`));

    show('das registradas, quantas ficaram como approved?', await q(`${W}
        SELECT dia, count(*)::int webhook_aprovado,
               count(*) FILTER (WHERE EXISTS (
                 SELECT 1 FROM transactions t
                  WHERE t.transaction_id='PP_'||w.sale AND lower(t.status)='approved'))::int trans_approved,
               count(*) FILTER (WHERE EXISTS (
                 SELECT 1 FROM transactions t
                  WHERE t.transaction_id='PP_'||w.sale AND lower(t.status)<>'approved'))::int trans_outro_status
          FROM w GROUP BY 1 ORDER BY 1 DESC`));

    show('quando NAO fica approved, que status recebeu?', await q(`${W}
        SELECT lower(t.status) status_na_transactions, count(*)::int n
          FROM w JOIN transactions t ON t.transaction_id='PP_'||w.sale
         WHERE lower(t.status) <> 'approved'
         GROUP BY 1 ORDER BY 2 DESC`));

    show('sumidas por produto (7d)', await q(`${W}
        SELECT produto, count(*)::int total,
               count(*) FILTER (WHERE NOT EXISTS (
                 SELECT 1 FROM transactions t WHERE t.transaction_id='PP_'||w.sale))::int sumidas
          FROM w GROUP BY 1 HAVING count(*) FILTER (WHERE NOT EXISTS (
                 SELECT 1 FROM transactions t WHERE t.transaction_id='PP_'||w.sale)) > 0
         ORDER BY 3 DESC LIMIT 20`));

    await pool.end();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
