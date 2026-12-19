require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const pool = require('../src/database');
(async () => {
    const { rows } = await pool.query(`
        SELECT date_trunc('hour', created_at) h, COUNT(*) n
          FROM funnel_events
         WHERE created_at > now() - interval '30 hours'
           AND page_url ILIKE '%aff=GABRIE9726%'
         GROUP BY 1 ORDER BY 1 DESC LIMIT 24`);
    console.log('--- pageviews com aff=GABRIE9726 por hora ---');
    rows.forEach(r => console.log(r.h.toISOString().slice(5,16), 'n=' + r.n));

    const { rows: any } = await pool.query(`
        SELECT COUNT(*) n FROM funnel_events
         WHERE created_at > now() - interval '6 hours' AND page_url ILIKE '%aff=%'`);
    console.log('\npageviews 6h com qualquer aff:', any[0].n);

    const { rows: raw } = await pool.query(`
        SELECT transaction_id, raw_data FROM transactions WHERE transaction_id = 'PP_PG_63734'`);
    if (raw.length) {
        const d = raw[0].raw_data._paggins.data;
        console.log('\n63734 conversionData:', JSON.stringify(d.conversionData));
        console.log('63734 metadata:', JSON.stringify(raw[0].raw_data.metadata));
        console.log('63734 affiliateId:', d.affiliateId, '| sdkSessionId:', d.sdkSessionId, '| checkoutSessionId:', d.checkoutSessionId);
        console.log('63734 isSubscriptionRenewal:', d.isSubscriptionRenewal, '| parentOrderId:', d.parentOrderId, '| subscriptionId:', d.subscriptionId);
    }
    await pool.end();
})().catch(e => { console.error('ERR', e.message); process.exit(1); });
