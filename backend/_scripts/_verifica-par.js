const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });
const pool = require('../src/database');

(async () => {
    try {
        const { rows } = await pool.query(
            `SELECT codigo, grupo, email, plataforma, front, funil, idioma
               FROM afiliado_codigos WHERE codigo IN ('TESTE9X42','PPATESTE9X')`);
        console.log('linhas:', JSON.stringify(rows));
        const p = await pool.query(
            `SELECT codigo FROM paggins_afiliado_produtos WHERE codigo IN ('TESTE9X42','PPATESTE9X')`);
        console.log('produtos:', p.rows.length, JSON.stringify(p.rows.map((r) => r.codigo)));
    } catch (e) {
        console.log('ERRO:', e.message);
    }
    process.exit(0);
})();
