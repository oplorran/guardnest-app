require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const pool = require('../src/database');
(async () => {
    const { rows } = await pool.query(`
        SELECT created_at::date d, COUNT(*) n,
               COUNT(*) FILTER (WHERE status = 'approved') ap,
               COUNT(*) FILTER (WHERE raw_data::text ILIKE '%GABRIE9726%') doGab
          FROM transactions WHERE created_at > now() - interval '9 days'
         GROUP BY 1 ORDER BY 1 DESC`);
    console.log('dia | total | approved | do_gabriel');
    rows.forEach(r => console.log(r.d.toISOString().slice(0,10), '|', r.n, '|', r.ap, '|', r.doGab));

    const { rows: p } = await pool.query(`
        SELECT created_at::date d, COUNT(*) FILTER (WHERE body::jsonb->>'event' = 'order.paid') paid,
               COUNT(*) FILTER (WHERE body::jsonb->>'event' = 'order.chargeback_alert') cb,
               COUNT(*) FILTER (WHERE body::jsonb->>'event' = 'order.refunded') rf
          FROM postback_logs WHERE created_at > now() - interval '9 days'
         GROUP BY 1 ORDER BY 1 DESC`);
    console.log('\ndia | paggins_paid | chargeback | refund');
    p.forEach(r => console.log(r.d.toISOString().slice(0,10), '|', r.paid, '|', r.cb, '|', r.rf));
    await pool.end();
})().catch(e => { console.log('ERR', e.message); process.exit(1); });
