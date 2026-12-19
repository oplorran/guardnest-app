require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const pool = require('../src/database');
(async () => {
    const { rows } = await pool.query(`
        SELECT content_type, COUNT(*) n, MIN(created_at) primeiro, MAX(created_at) ultimo
          FROM postback_logs WHERE created_at > now() - interval '14 hours'
         GROUP BY 1`);
    console.log('--- content_type hoje ---');
    rows.forEach(r => console.log(r.content_type, '| n=' + r.n, '|', r.primeiro.toISOString().slice(11,16), '->', r.ultimo.toISOString().slice(11,16)));

    const { rows: st } = await pool.query(`
        SELECT (body::jsonb->>'sale_status_enum') st, (body::jsonb->'_paggins'->'data'->>'status') pag,
               COUNT(*) n
          FROM postback_logs WHERE content_type = 'perfectpay_webhook' AND created_at > now() - interval '14 hours'
         GROUP BY 1,2 ORDER BY n DESC`);
    console.log('\n--- status no handler PP hoje ---');
    st.forEach(r => console.log('sale_status_enum=' + r.st, '| paggins.status=' + r.pag, '| n=' + r.n));
    await pool.end();
})().catch(e => { console.log('ERR', e.message); process.exit(1); });
