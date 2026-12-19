const { Client } = require('pg');

const c = new Client({
    host: 'servxeon-64ram',
    port: 5432,
    database: 's_guardnest_app',
    user: 's_guardnest_app',
    password: '2cb7c39ccb9740cf69e3537e74040d025909',
});

(async () => {
    await c.connect();
    const r = await c.query(`select id, body from postback_logs where created_at >= now() - interval '120 minutes' order by id`);
    console.log('linhas no intervalo:', r.rows.length);

    const porCode = new Map();
    const porStatus = new Map();
    const porToken = new Map();
    let jsonRuim = 0, semEmail = 0, semToken = 0;

    for (const row of r.rows) {
        const b = row.body;
        let d;
        if (b && typeof b === 'object') d = b;
        else { try { d = JSON.parse(b); } catch { jsonRuim++; continue; } }
        if (!d) { jsonRuim++; continue; }
        const code = d.code || '(vazio)';
        porCode.set(code, (porCode.get(code) || 0) + 1);
        const st = `${d.sale_status_enum}:${d.sale_status_enum_key || '?'}`;
        porStatus.set(st, (porStatus.get(st) || 0) + 1);
        const tk = d.token ? String(d.token).slice(0, 8) : '(sem)';
        porToken.set(tk, (porToken.get(tk) || 0) + 1);
        if (!d.customer || !d.customer.email) semEmail++;
        if (!d.token) semToken++;
    }

    console.log('invalido:', jsonRuim, '| sem token:', semToken, '| sem email:', semEmail);
    console.log('\n== por status');
    console.log([...porStatus.entries()].sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} = ${v}`).join('\n'));
    console.log('\n== por token');
    console.log([...porToken.entries()].map(([k, v]) => `${k} = ${v}`).join('\n'));

    const dup = [...porCode.entries()].filter(([, n]) => n > 1).sort((a, b) => b[1] - a[1]);
    console.log('\ncodigos distintos:', porCode.size, '| repetidos:', dup.length, '| linhas repetidas:', dup.reduce((s, [, n]) => s + n, 0));
    console.log('top:', dup.slice(0, 12).map(([k, n]) => `${k} x${n}`).join(', '));

    await c.end();
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
