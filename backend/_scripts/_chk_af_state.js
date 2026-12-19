const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });
const pool = require('../src/database');

const EMAILS = [
    'drapha57@gmail.com',
    'pixelminds@yahoo.com',
    'c.a.digitalinternational@gmail.com',
    'modernizaestofadoscostabela@gmail.com',
    'leonardofbg99@hotmail.com',
    'marcelohpb28@gmail.com',
    'kxscalebr@gmail.com',
    'tiagodanato@gmail.com',
    'wandherllay.13@gmail.com',
    'gabrielgus2512@gmail.com',
    'luiscelsorangel@yahoo.com.br',
    'viniciuscorreiaperini@gmail.com',
    'digital.empreendimentos2021@gmail.com',
    'digitalmouraferreira@gmail.com',
];

(async () => {
    console.log('=== paggins_produtos ===');
    const { rows: prods } = await pool.query(`SELECT id, nome, funil, checkout_uuid, ativo FROM paggins_produtos ORDER BY id`);
    for (const p of prods) console.log(JSON.stringify(p));

    console.log('\n=== paggins_produto_codigo ===');
    const { rows: pc } = await pool.query(`
        SELECT pc.grupo, pc.codigo, p.nome produto, p.funil, p.ativo
          FROM paggins_produto_codigo pc JOIN paggins_produtos p ON p.id = pc.produto_id
         ORDER BY p.id, pc.grupo`);
    console.log('total paggins_produto_codigo:', pc.length);
    for (const r of pc.slice(0, 40)) console.log(JSON.stringify(r));

    console.log('\n=== paggins_afiliado_produtos ===');
    const { rows: ap } = await pool.query(`
        SELECT ap.codigo, p.nome produto, p.funil
          FROM paggins_afiliado_produtos ap JOIN paggins_produtos p ON p.id = ap.produto_id
         ORDER BY p.id, ap.codigo`);
    console.log('total paggins_afiliado_produtos:', ap.length);
    for (const r of ap.slice(0, 40)) console.log(JSON.stringify(r));

    console.log('\n=== afiliado_codigos para os emails ===');
    const { rows: ac } = await pool.query(`
        SELECT codigo, grupo, nome, email, funil, idioma, front, plataforma, origem, visto_em
          FROM afiliado_codigos
         WHERE LOWER(email) = ANY($1::text[])
            OR grupo IN (SELECT 'e:' || x FROM unnest($1::text[]) x)
         ORDER BY LOWER(email), plataforma, front DESC, codigo`, [EMAILS]);
    console.log('total:', ac.length);
    for (const r of ac) console.log(JSON.stringify(r));

    console.log('\n=== afiliado_codigos por email (contagem) ===');
    const { rows: cnt } = await pool.query(`
        SELECT LOWER(email) email, plataforma, COUNT(*) n, COUNT(*) FILTER (WHERE front) fronts, COUNT(*) FILTER (WHERE COALESCE(funil,'')<>'') com_funil
          FROM afiliado_codigos
         WHERE LOWER(email) = ANY($1::text[])
         GROUP BY 1,2 ORDER BY 1,2`, [EMAILS]);
    for (const r of cnt) console.log(JSON.stringify(r));

    await pool.end();
})().catch((e) => { console.error(e); process.exit(1); });
