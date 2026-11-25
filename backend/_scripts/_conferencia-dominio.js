'use strict';
require('dotenv').config({ path: require('path').join(__dirname, '../../.env') });
const pool = require('../src/database');
const dominio = require('../src/services/afiliado-dominio');
const mapa = require('../src/services/afiliados-mapa');

(async () => {
    const t = await pool.query("SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_name LIKE '%afiliad%'");
    console.log('TABELAS:', t.rows.map((x) => x.table_name).join(', '));

    const donos = await pool.query('SELECT email, host, status FROM afiliado_dominio ORDER BY email');
    console.log('DONOS:', donos.rows);

    const conta = await pool.query("SELECT * FROM afiliado_codigos WHERE email IN (SELECT email FROM afiliado_dominio) LIMIT 3");
    console.log('CONTAS (cols):', Object.keys(conta.rows[0] || {}));
    console.log('CONTAS:', conta.rows.map((r) => ({ email: r.email, code: r.codigo })));

    console.log('liberado(qualquer email):', dominio.liberado('x@y.com'));
    console.log('permiteHost infidelit:', dominio.permiteHost('infidelit.com'));
    console.log('certificado ativo:', await dominio.certificadoPermitido('infidelit.com'));
    console.log('certificado inativo:', await dominio.certificadoPermitido('naoexiste-teste.com'));
    console.log('basesDe:', await dominio.basesDe('x@y.com'));

    // resolução de código+e-mail
    if (conta.rows[0]) {
        const email = conta.rows[0].email;
        const code = conta.rows[0].codigo;
        console.log('resolve:', await mapa.resolve(code, email, { plataforma: 'paggins' }));
        console.log('consulta:', JSON.stringify(await dominio.consultar(email)));
    }
    process.exit(0);
})().catch((e) => { console.error('FALHOU:', e.message); process.exit(1); });
