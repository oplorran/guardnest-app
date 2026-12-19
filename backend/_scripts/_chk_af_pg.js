const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });
const pool = require('../src/database');

(async () => {
    const { rows: pg } = await pool.query(`
        SELECT codigo, grupo, nome, email, funil, idioma, front, plataforma, origem, visto_em
          FROM afiliado_codigos WHERE plataforma = 'paggins' ORDER BY visto_em DESC NULLS LAST LIMIT 40`);
    console.log('=== afiliado_codigos plataforma paggins (últimos 40) ===', pg.length);
    for (const r of pg) console.log(JSON.stringify(r));

    const { rows: cnt } = await pool.query(`SELECT plataforma, COUNT(*) n, COUNT(*) FILTER (WHERE front) f FROM afiliado_codigos GROUP BY 1`);
    console.log('\n=== afiliado_codigos por plataforma ===');
    for (const r of cnt) console.log(JSON.stringify(r));

    const { rows: pf } = await pool.query(`SELECT nome, funil FROM paggins_produtos ORDER BY id`);
    console.log('\n=== paggins_produtos ===');
    for (const r of pf) console.log(JSON.stringify(r));

    const { rows: ap } = await pool.query(`SELECT COUNT(*)::int n FROM paggins_afiliado_produtos`);
    console.log('\npaggins_afiliado_produtos count:', ap[0].n);
    const { rows: apc } = await pool.query(`SELECT COUNT(*)::int n FROM paggins_produto_codigo`);
    console.log('paggins_produto_codigo count:', apc[0].n);

    await pool.end();
})().catch((e) => { console.error(e); process.exit(1); });
