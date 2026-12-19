require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const pool = require('../src/database');
(async () => {
    const { rows } = await pool.query(`
        SELECT split_part(regexp_replace(page_url, '^https?://', ''), '/', 1) h, COUNT(*) n, MAX(created_at) ultimo
          FROM funnel_events
         WHERE created_at > now() - interval '5 days'
           AND (page_url ILIKE '%infidelit.com%' OR page_url ILIKE '%cashlot.pro%')
         GROUP BY 1 ORDER BY n DESC`);
    console.log('--- hosts em funnel_events (5d) ---');
    rows.forEach(r => console.log(r.h, 'n=' + r.n, 'ultimo=' + r.ultimo.toISOString().slice(0, 16)));

    const { rows: ac } = await pool.query(`
        SELECT codigo, grupo FROM afiliado_codigos WHERE codigo IN ('GABRIE9726','PPA269KQ') OR grupo ILIKE '%gabrielgus2512%'`);
    console.log('--- codigos ---');
    ac.forEach(r => console.log(r.codigo, '->', r.grupo));

    const { rows: ev } = await pool.query(`
        SELECT t.transaction_id, (t.visitor_id IS NOT NULL) vid,
               t.raw_data->'_paggins'->'data'->>'affiliateCode' ac,
               (SELECT page_url FROM funnel_events f WHERE f.visitor_id = t.visitor_id ORDER BY created_at DESC LIMIT 1) pu
          FROM transactions t
         WHERE t.created_at > now() - interval '2 days'
           AND t.raw_data::text ILIKE '%GABRIE9726%'
         ORDER BY t.created_at DESC LIMIT 12`);
    console.log('--- page_url do visitante nas vendas ---');
    ev.forEach(r => console.log(r.transaction_id, '| vid=' + r.vid, '|', String(r.pu || '-').slice(0, 70)));
    await pool.end();
})().catch(e => { console.error('ERR', e.message); process.exit(1); });
