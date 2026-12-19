require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const pool = require('../src/database');
(async () => {
    const { rows } = await pool.query(`
        SELECT event_source_url, has_email, has_fbc, has_fbp, has_ip, has_user_agent, match_method, lead_found, COUNT(*) n
          FROM capi_purchase_logs
         WHERE pixel_id = '2620244388495518' AND created_at > now() - interval '10 days'
         GROUP BY 1,2,3,4,5,6,7,8 ORDER BY n DESC LIMIT 10`);
    console.log('--- contexto dos envios p/ pixel dele ---');
    rows.forEach(r => console.log(['n=' + r.n, (r.event_source_url || '-').slice(0, 60),
        'em=' + r.has_email, 'fbc=' + r.has_fbc, 'fbp=' + r.has_fbp, 'ip=' + r.has_ip,
        'ua=' + r.has_user_agent, 'm=' + (r.match_method || '-'), 'lead=' + r.lead_found].join(' | ')));

    const { rows: dup } = await pool.query(`
        SELECT transaction_id, array_agg(event_id) evs, array_agg(pixel_id) pxs, COUNT(*) n
          FROM capi_purchase_logs
         WHERE created_at > now() - interval '10 days'
         GROUP BY 1 HAVING COUNT(*) > 1 ORDER BY n DESC LIMIT 8`);
    console.log('--- mesma transacao com mais de um log ---');
    dup.forEach(r => console.log(r.transaction_id, '|', r.pxs.join(','), '|', r.evs.join(' , ')));
    await pool.end();
})().catch(e => { console.error('ERR', e.message); process.exit(1); });
