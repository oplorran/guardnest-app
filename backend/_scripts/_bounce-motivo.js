'use strict';
// READ-ONLY. O que os servidores estao respondendo nos bounces de cada dominio.
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const q = async (s, p) => (await pool.query(s, p)).rows;

(async () => {
    console.log('\nMOTIVO dos bounces por domínio (14 dias)\n');
    for (const r of await q(`
        SELECT substring(lower(raw->'data'->>'from') from '([a-z0-9._%+-]+@[a-z0-9.-]+)') dom,
               coalesce(raw->'data'->'bounce'->>'type','?') tipo,
               coalesce(raw->'data'->'bounce'->>'subType', raw->'data'->'bounce'->>'sub_type','?') sub,
               left(coalesce(raw->'data'->'bounce'->>'message',''), 150) msg,
               count(*)::int n
          FROM resend_events
         WHERE event_type='email.bounced' AND created_at >= now() - interval '14 days'
         GROUP BY 1,2,3,4 ORDER BY 1, 5 DESC LIMIT 40`)) {
        console.log('   ' + String(r.dom).padEnd(24) + String(r.tipo).padEnd(12) + String(r.sub).padEnd(18) + 'x' + r.n);
        if (r.msg) console.log('        ' + r.msg);
    }

    console.log('\nDESTINO dos bounces do agenciagram (o provedor do lado de lá)\n');
    for (const r of await q(`
        SELECT split_part(lower(raw->'data'->'to'->>0),'@',2) provedor, count(*)::int n
          FROM resend_events
         WHERE event_type='email.bounced' AND created_at >= now()-interval '14 days'
           AND lower(raw->'data'->>'from') LIKE '%agenciagram%'
         GROUP BY 1 ORDER BY 2 DESC LIMIT 12`))
        console.log('   ' + String(r.provedor).padEnd(30) + r.n);
    await pool.end();
})().catch(e => { console.error('FATAL', e.message || e); process.exit(1); });
