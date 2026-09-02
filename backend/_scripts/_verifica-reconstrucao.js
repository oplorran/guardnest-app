'use strict';
// READ-ONLY. Estado das duas reconstrucoes (dispatch_log e global_blocks).
const { Pool } = require('pg');
const p = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false }, max: 1 });
(async () => {
    const c = await p.connect();
    await c.query(`SET statement_timeout='60s'`);
    const a = await c.query(`SELECT count(*)::int n, min(created_at)::date de, max(created_at)::date ate FROM global_blocks WHERE created_by='reconstrucao-ac'`);
    console.log('global_blocks reconstrucao-ac:', a.rows[0]);
    const t = await c.query(`SELECT count(*)::int n, count(*) FILTER (WHERE active)::int ativos FROM global_blocks`);
    console.log('global_blocks total:', t.rows[0]);
    const b = await c.query(`SELECT batch_id, count(*)::int n FROM email_dispatch_log WHERE batch_id LIKE 'reconstruido-ac-%' GROUP BY 1 ORDER BY 1`);
    console.table(b.rows);
    const d = await c.query(`SELECT category, language, count(*)::int n FROM email_dispatch_log WHERE email_num=1 AND status='sent' GROUP BY 1,2 ORDER BY 3 DESC LIMIT 12`);
    console.table(d.rows);
    c.release(); await p.end();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
