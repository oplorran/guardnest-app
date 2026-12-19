require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const pool = require('../src/database');
(async () => {
    const { rows } = await pool.query(`
        SELECT id, created_at, body FROM postback_logs
         WHERE body::jsonb->>'event' = 'order.paid' ORDER BY created_at DESC LIMIT 1`);
    if (rows.length) {
        const b = rows[0].body;
        const j = typeof b === 'string' ? JSON.parse(b) : b;
        const d = j.body && j.body.data ? j.body.data : {};
        console.log('id', rows[0].id, rows[0].created_at.toISOString());
        console.log('sig:', j.sig, '| header:', JSON.stringify(j.headers && j.headers['x-paggins-signature']));
        console.log('data.status:', d.status, '| data keys:', Object.keys(d).join(','));
        console.log('customer.email:', d.customer && d.customer.email);
        console.log('affiliateCode:', d.affiliateCode, '| comm:', JSON.stringify(j.body.commission));
    }
    const { rows: s } = await pool.query(`
        SELECT body::jsonb->>'sig' sig, COUNT(*) n FROM postback_logs
         WHERE created_at > now() - interval '2 days' GROUP BY 1 ORDER BY n DESC`);
    console.log('\n--- status de assinatura (2d) ---');
    s.forEach(r => console.log(r.sig, '=>', r.n));

    const { rows: h } = await pool.query(`
        SELECT body::jsonb->'headers'->>'x-paggins-event' e, COUNT(*) n FROM postback_logs
         WHERE created_at > now() - interval '2 days' GROUP BY 1 ORDER BY n DESC LIMIT 12`);
    console.log('\n--- x-paggins-event (2d) ---');
    h.forEach(r => console.log(r.e, '=>', r.n));
    await pool.end();
})().catch(e => { console.log('ERR', e.message); process.exit(1); });
