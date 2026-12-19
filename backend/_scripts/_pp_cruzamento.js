const { Client } = require('pg');

const c = new Client({
    host: 'servxeon-64ram',
    port: 5432,
    database: 's_guardnest_app',
    user: 's_guardnest_app',
    password: '2cb7c39ccb9740cf69e3537e74040d025909',
});

const CODES = ['PPA269JB', 'PPA269NH', 'PPA269L5', 'PPA269KQ', 'PPA269JC', 'PPA269NI', 'PPA269NJ', 'PPA269L6', 'PPA269KR'];

(async () => {
    await c.connect();
    console.log('code | existe em afiliado_codigos | email | tem host com pixel');

    for (const code of CODES) {
        const r = await c.query(`select codigo, email, grupo from afiliado_codigos where codigo = $1`, [code]);
        if (!r.rows.length) { console.log(`${code} | NAO | - | -`); continue; }
        const email = r.rows[0].email;
        let host = '-';
        if (email) {
            const d = await c.query(`select host, pixel_id is not null p from afiliado_dominio where lower(email)=lower($1)`, [email]);
            host = d.rows.length ? d.rows.map((x) => `${x.host}${x.p ? '(pixel)' : '(SEM pixel)'}`).join(' ') : 'SEM DOMINIO';
        }
        console.log(`${code} | sim | ${email || '(email nulo)'} | ${host}`);
    }

    const totals = await c.query(`select count(*) total, count(email) com_email from afiliado_codigos`);
    console.log('\nafiliado_codigos: total', totals.rows[0].total, '| com email', totals.rows[0].com_email);
    await c.end();
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
