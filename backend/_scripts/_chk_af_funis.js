const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });
const pool = require('../src/database');

(async () => {
    const { rows: dist } = await pool.query(
        `SELECT funil, idioma, COUNT(*) n, COUNT(*) FILTER (WHERE front) fronts
           FROM afiliado_codigos GROUP BY 1,2 ORDER BY 1,2`);
    console.log('=== afiliado_codigos funil/idioma ===');
    for (const r of dist) console.log(JSON.stringify(r));

    const { rows: v } = await pool.query(
        `SELECT codigo, grupo, email, funil, idioma, front, plataforma, origem
           FROM afiliado_codigos WHERE funil IN ('vireon','cashclub') OR funil ILIKE '%vireon%' OR funil ILIKE '%cash%' LIMIT 30`);
    console.log('\n=== rows com funil vireon/cashclub ===', v.length);
    for (const r of v) console.log(JSON.stringify(r));

    const { rows: codes } = await pool.query(
        `SELECT codigo FROM afiliado_codigos WHERE codigo IN ('PPA269MD','PPA269KM','PPA269KI','PPA269J6')`);
    console.log('\n=== amostra sheet codes existentes ===', codes.length);

    await pool.end();
})().catch((e) => { console.error(e); process.exit(1); });
