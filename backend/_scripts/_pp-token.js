'use strict';
// READ-ONLY. A PerfectPay manda `token` no corpo do postback? Se manda, dá pra
// exigir sem quebrar nada. Se não manda, exigir derruba todo crédito de recarga.
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
(async () => {
    const r = await pool.query(`
        SELECT count(*)::int total,
               count(*) FILTER (WHERE body ? 'token')::int com_token,
               count(*) FILTER (WHERE NULLIF(body->>'token','') IS NOT NULL)::int token_preenchido
          FROM postback_logs
         WHERE created_at > now() - interval '30 days'`);
    console.log('\n— postbacks nos ultimos 30 dias');
    console.log('   total: ' + r.rows[0].total);
    console.log('   com a chave "token": ' + r.rows[0].com_token);
    console.log('   token nao-vazio: ' + r.rows[0].token_preenchido);

    const s = await pool.query(`
        SELECT left(body->>'token', 12) amostra, count(*)::int n
          FROM postback_logs
         WHERE created_at > now() - interval '30 days'
           AND NULLIF(body->>'token','') IS NOT NULL
         GROUP BY 1 ORDER BY 2 DESC LIMIT 5`);
    if (s.rowCount) {
        console.log('\n— valores distintos (primeiros 12 chars)');
        for (const x of s.rows) console.log('   ' + x.amostra + '...  ' + x.n + 'x');
    } else {
        console.log('\n   (nenhum postback traz token preenchido)');
    }

    const k = await pool.query(`
        SELECT jsonb_object_keys(body) k, count(*)::int n
          FROM postback_logs WHERE created_at > now() - interval '7 days'
         GROUP BY 1 ORDER BY 2 DESC LIMIT 30`);
    console.log('\n— campos que a PerfectPay manda (7 dias)');
    console.log('   ' + k.rows.map(x => x.k).join(', '));
    await pool.end();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
