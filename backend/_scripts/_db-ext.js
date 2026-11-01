'use strict';
// Pega a connection string EXTERNA do Postgres no Render (a interna só resolve
// dentro da rede deles).
const KEY = process.env.RENDER_API_KEY;
const H = { Authorization: `Bearer ${KEY}`, Accept: 'application/json' };
(async () => {
    const r = await fetch('https://api.render.com/v1/postgres?limit=20', { headers: H });
    const j = await r.json();
    for (const x of j) {
        const p = x.postgres || x;
        const c = await fetch(`https://api.render.com/v1/postgres/${p.id}/connection-info`, { headers: H });
        if (!c.ok) { console.error(p.name + ': HTTP ' + c.status); continue; }
        const ci = await c.json();
        const ext = ci.externalConnectionString || ci.external_connection_string || '';
        if (process.argv[2] === '--url' && ext) { process.stdout.write(ext); return; }
        console.error(p.name + '  ' + p.id + '  externa=' + (ext ? 'sim' : 'nao'));
    }
})();
