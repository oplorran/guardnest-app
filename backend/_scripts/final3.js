require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const pool = require('../src/database');
(async () => {
    const { rows } = await pool.query(`
        SELECT COALESCE(pixel_name,'-') pn, capi_success, COUNT(*) n, MIN(created_at) primeiro, MAX(created_at) ultimo
          FROM capi_purchase_logs WHERE created_at > now() - interval '20 hours'
         GROUP BY 1,2 ORDER BY n DESC`);
    console.log('--- logs CAPI hoje por destino ---');
    rows.forEach(r => console.log((r.pn||'-').slice(0,30), '| ok=' + r.capi_success, '| n=' + r.n,
        '|', r.primeiro.toISOString().slice(11,16), '->', r.ultimo.toISOString().slice(11,16)));

    const { rows: paid } = await pool.query(`
        SELECT MAX(created_at) ultimo FROM postback_logs
         WHERE body::jsonb->>'sale_status_enum' = '2'
            OR body::jsonb->>'event' = 'order.paid'`);
    console.log('\nultimo order.paid recebido:', paid[0].ultimo && paid[0].ultimo.toISOString());
    await pool.end();
})().catch(e => { console.log('ERR', e.message); process.exit(1); });
