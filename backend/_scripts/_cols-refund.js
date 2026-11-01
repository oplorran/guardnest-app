'use strict';
// READ-ONLY. Colunas de refund_requests + amostra do que virá na lista de perda.
const { Pool } = require('pg');
(async () => {
    const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
    const c = await pool.query(`
        SELECT column_name, data_type FROM information_schema.columns
         WHERE table_name='refund_requests' ORDER BY ordinal_position`);
    console.log('\n— colunas de refund_requests');
    for (const r of c.rows) console.log('   ' + r.column_name.padEnd(22) + r.data_type);

    const s = await pool.query(`
        SELECT created_at::date dia, email, value, reason, source
          FROM refund_requests
         WHERE source IN ('perfectpay','monetizze')
         ORDER BY created_at DESC LIMIT 8`);
    console.log('\n— amostra (8 mais recentes)');
    for (const r of s.rows) console.log('   ' + [r.dia, String(r.email).slice(0, 28).padEnd(28), String(r.value).padStart(7), r.source, String(r.reason || '').slice(0, 40)].join('  '));

    const n = await pool.query(`
        SELECT count(*) n FROM refund_requests
         WHERE source IN ('perfectpay','monetizze') AND created_at > now() - interval '30 days'`);
    console.log('\n— casos nos ultimos 30 dias: ' + n.rows[0].n);
    await pool.end();
})();
