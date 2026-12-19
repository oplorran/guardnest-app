require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const pool = require('../src/database');
(async () => {
    const { rows } = await pool.query(`
        SELECT pixel_id, pixel_name, capi_success,
               COUNT(*) n,
               SUM(CASE WHEN fb_events_received > 0 THEN 1 ELSE 0 END) recebidos,
               SUM(CASE WHEN fb_events_received = 0 THEN 1 ELSE 0 END) zero,
               AVG(fb_events_received) media
          FROM capi_purchase_logs
         WHERE created_at > now() - interval '10 days'
         GROUP BY 1,2,3 ORDER BY n DESC LIMIT 25`);
    console.log('--- por pixel / resultado ---');
    rows.forEach(r => console.log([r.pixel_id, (r.pixel_name||'-').slice(0,34), 'ok=' + r.capi_success, 'n=' + r.n, 'recebidos=' + r.recebidos, 'zero=' + r.zero].join(' | ')));

    const { rows: d } = await pool.query(`
        SELECT transaction_id, COUNT(*) n FROM capi_purchase_logs
         WHERE created_at > now() - interval '10 days'
         GROUP BY 1 HAVING COUNT(*) > 2 ORDER BY n DESC LIMIT 10`);
    console.log('--- transactions com 3+ logs (msg repetida?) ---');
    d.forEach(r => console.log(r.transaction_id, 'logs=' + r.n));

    const { rows: resp } = await pool.query(`
        SELECT capi_response FROM capi_purchase_logs
         WHERE pixel_id = '2620244388495518' AND created_at > now() - interval '10 days'
         ORDER BY created_at DESC LIMIT 3`);
    console.log('--- ultima resposta Meta p/ pixel dele ---');
    resp.forEach(r => console.log(String(r.capi_response).slice(0, 700)));
    await pool.end();
})().catch(e => { console.error('ERR', e.message); process.exit(1); });
