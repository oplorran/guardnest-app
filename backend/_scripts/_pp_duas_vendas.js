const { Client } = require('pg');
const c = new Client({
    host: 'servxeon-64ram', port: 5432, database: 's_guardnest_app',
    user: 's_guardnest_app', password: '2cb7c39ccb9740cf69e3537e74040d025909',
});
const IDS = ['PP_PPCPMTB5HOM7HCQMN7', 'PP_PPCPMTB5HOM1ACTMH4'];
(async () => {
    await c.connect();
    for (const id of IDS) {
        const t = await c.query(`select transaction_id, email, product, value, status, visitor_id,
            raw_data->'metadata'->>'aff_host' aff_host,
            raw_data->'metadata'->>'src' src, raw_data->'metadata'->>'ref' ref,
            raw_data->'metadata'->>'sck' sck,
            raw_data->'product'->>'code' pcode, created_at
            from transactions where transaction_id=$1`, [id]);
        console.log('\n=== ' + id + ' (valores REAIS gravados)');
        console.log(JSON.stringify(t.rows[0], null, 2));

        const l = await c.query(`select pixel_id, pixel_name, capi_success, event_source_url, match_method, created_at
            from capi_purchase_logs where transaction_id=$1`, [id]);
        console.log('capi:', JSON.stringify(l.rows, null, 2));

        if (t.rows[0] && t.rows[0].visitor_id) {
            const ev = await c.query(`select page_url, created_at from funnel_events
                where visitor_id=$1 order by created_at desc limit 3`, [t.rows[0].visitor_id]);
            console.log('eventos do visitante:', JSON.stringify(ev.rows.map((r) => r.page_url), null, 2));
        }
    }
    await c.end();
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
