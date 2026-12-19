require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const pool = require('../src/database');
const rv = require('../src/lib/renovacao-origem');
(async () => {
    const aplicar = process.argv.includes('--aplicar');
    const res = await rv.backfill(pool, { dias: 30, aplicar, recarimbar: true });
    console.log(JSON.stringify(res));
    await pool.end();
})().catch(e => { console.error(e.message); process.exit(1); });
