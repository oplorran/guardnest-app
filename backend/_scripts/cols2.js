require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const pool = require('../src/database');
(async () => {
    const r = await pool.query(`SELECT column_name FROM information_schema.columns WHERE table_name='afiliado_dominio' ORDER BY ordinal_position`);
    console.log(r.rows.map(x => x.column_name).join(','));
    await pool.end();
})();
