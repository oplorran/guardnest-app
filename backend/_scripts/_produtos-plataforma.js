const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });
const pool = require('../src/database');

(async () => {
    const { rows } = await pool.query(
        `SELECT nome, funil FROM paggins_produtos WHERE ativo AND funil IS NOT NULL`);
    const pp = rows.filter((r) => /centerpag|perfectpay/i.test(r.funil));
    console.log('produtos ativos:', rows.length, '| com checkout PerfectPay:', pp.length);
    for (const r of pp.slice(0, 8)) console.log(' -', r.nome, '->', r.funil);
    const amostra = rows.slice(0, 3).map((r) => r.funil);
    console.log('amostra de funis:', JSON.stringify(amostra));
    process.exit(0);
})();
