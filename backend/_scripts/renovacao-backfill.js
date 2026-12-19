require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const pool = require('../src/database');
const { backfill } = require('../src/lib/renovacao-origem');
(async () => {
    const aplicar = process.argv.includes('--aplicar');
    const res = await backfill(pool, { dias: 7, aplicar });
    console.log(JSON.stringify(res, null, 1));
    await pool.end();
})().catch(e => { console.error(e.message); process.exit(1); });
