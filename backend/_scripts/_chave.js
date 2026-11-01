'use strict';
// READ-ONLY. Qual campo do webhook casa com transactions.transaction_id?
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
(async () => {
    const t = await pool.query(`
        SELECT transaction_id, email, product, value, status, created_at
          FROM transactions WHERE created_at > now()-interval '2 days'
         ORDER BY created_at DESC LIMIT 5`);
    console.log('\n— transactions recentes');
    for (const r of t.rows) console.log('   id=' + r.transaction_id + '  ' + r.email + '  ' + r.product + '  ' + r.value + '  ' + r.status);

    const w = await pool.query(`
        SELECT jsonb_object_keys(body::jsonb) k, count(*) n
          FROM postback_logs
         WHERE content_type='perfectpay_webhook' AND created_at > now()-interval '2 days'
         GROUP BY 1 ORDER BY 2 DESC`);
    console.log('\n— chaves do corpo do webhook');
    console.log('   ' + w.rows.map(r => r.k).join(', '));

    const s = await pool.query(`
        SELECT body::jsonb->>'code' code,
               body::jsonb->>'token' token,
               body::jsonb->>'sale_amount' amount,
               body::jsonb->'customer'->>'email' email,
               body::jsonb->'product'->>'name' produto
          FROM postback_logs
         WHERE content_type='perfectpay_webhook' AND created_at > now()-interval '2 days'
         ORDER BY created_at DESC LIMIT 5`);
    console.log('\n— webhooks recentes');
    for (const r of s.rows) console.log('   code=' + r.code + '  ' + r.email + '  ' + r.produto + '  ' + r.amount);

    // Esses e-mails do webhook existem em transactions?
    const m = await pool.query(`
        WITH w AS (
          SELECT DISTINCT lower(body::jsonb->'customer'->>'email') email
            FROM postback_logs
           WHERE content_type='perfectpay_webhook'
             AND body::jsonb->>'sale_status_enum' IN ('2','8','10')
             AND created_at > now()-interval '3 days')
        SELECT count(*)::int emails_webhook,
               count(*) FILTER (WHERE EXISTS (
                 SELECT 1 FROM transactions t
                  WHERE lower(t.email)=w.email AND t.created_at > now()-interval '4 days'))::int achados_por_email
          FROM w`);
    console.log('\n— casamento por e-mail (3d): ' + JSON.stringify(m.rows[0]));
    await pool.end();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
