require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const pool = require('../src/database');
(async () => {
    const r = await pool.query(`SELECT column_name, data_type FROM information_schema.columns WHERE table_name='transactions' ORDER BY ordinal_position`);
    console.log(r.rows.map(x => x.column_name + ':' + x.data_type).join('\n'));
    await pool.end();
})();
