'use strict';
const pool = require('../src/database');
(async () => {
    try {
        const r = await pool.query('SELECT count(*)::int n FROM resend_blast_domains');
        console.log('   ok, domínios:', r.rows[0].n);
    } catch (e) {
        console.log('   ERRO na query:', e.message);
    }
    console.log('   DATABASE_URL definida?', !!process.env.DATABASE_URL);
    process.exit(0);
})();
