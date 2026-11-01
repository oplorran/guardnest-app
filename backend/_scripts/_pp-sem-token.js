'use strict';
// READ-ONLY. Os 704 postbacks SEM token: quem manda? Se for tráfego legítimo
// de recarga, exigir token derruba receita. Se for outra origem, dá pra exigir.
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
(async () => {
    const k = await pool.query(`
        SELECT jsonb_object_keys(body) k, count(*)::int n
          FROM postback_logs
         WHERE created_at > now() - interval '30 days'
           AND NULLIF(body->>'token','') IS NULL
         GROUP BY 1 ORDER BY 2 DESC LIMIT 30`);
    console.log('\n— campos dos postbacks SEM token');
    console.log('   ' + (k.rows.map(x => x.k + '(' + x.n + ')').join(', ') || '(nenhum)'));

    const d = await pool.query(`
        SELECT content_type, count(*)::int n, min(created_at) de, max(created_at) ate
          FROM postback_logs
         WHERE created_at > now() - interval '30 days'
           AND NULLIF(body->>'token','') IS NULL
         GROUP BY 1 ORDER BY 2 DESC`);
    console.log('\n— content-type dos SEM token');
    for (const x of d.rows) {
        console.log('   ' + (x.content_type || '(null)') + ': ' + x.n +
            '  ' + new Date(x.de).toISOString().slice(0, 10) + ' → ' + new Date(x.ate).toISOString().slice(0, 10));
    }

    const s = await pool.query(`
        SELECT body FROM postback_logs
         WHERE created_at > now() - interval '30 days'
           AND NULLIF(body->>'token','') IS NULL
         ORDER BY created_at DESC LIMIT 3`);
    console.log('\n— amostras (SEM token)');
    for (const x of s.rows) console.log('   ' + JSON.stringify(x.body).slice(0, 320));
    await pool.end();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
