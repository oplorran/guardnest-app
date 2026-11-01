'use strict';
// Imprime só o DATABASE_URL do serviço do funil, pro shell recarregar.
const KEY = process.env.RENDER_API_KEY;
(async () => {
    const r = await fetch('https://api.render.com/v1/services/srv-da8u8dlg1s2s738jp2v0/env-vars?limit=100',
        { headers: { Authorization: `Bearer ${KEY}`, Accept: 'application/json' } });
    const j = await r.json();
    const m = new Map(j.map((x) => [(x.envVar || x).key, (x.envVar || x).value]));
    const u = m.get('DATABASE_URL') || m.get('POSTGRES_URL') || '';
    if (!u) { console.error('nao achei DATABASE_URL'); process.exit(1); }
    process.stdout.write(u);
})();
