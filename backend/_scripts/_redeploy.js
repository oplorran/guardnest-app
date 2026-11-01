'use strict';
// Dispara um novo deploy do zapspy-funnel (mesmo commit da main) e acompanha ate terminar.
const KEY = process.env.RENDER_API_KEY;
const SVC = 'srv-da8u8dlg1s2s738jp2v0';
const H = { Authorization: `Bearer ${KEY}`, Accept: 'application/json', 'Content-Type': 'application/json' };

(async () => {
    const r = await fetch(`https://api.render.com/v1/services/${SVC}/deploys`, { method: 'POST', headers: H, body: JSON.stringify({ clearCache: 'do_not_clear' }) });
    const d = await r.json();
    if (!r.ok) { console.log('HTTP ' + r.status + ' ' + JSON.stringify(d).slice(0, 300)); process.exit(1); }
    console.log('deploy ' + d.id + '  commit ' + (d.commit && d.commit.id || '').slice(0, 8) + '  status ' + d.status);
    let ultimo = '';
    for (let i = 0; i < 60; i++) {
        await new Promise(res => setTimeout(res, 20000));
        const s = await (await fetch(`https://api.render.com/v1/services/${SVC}/deploys/${d.id}`, { headers: H })).json();
        if (s.status !== ultimo) { ultimo = s.status; console.log(new Date().toISOString().slice(11, 19) + '  ' + s.status); }
        if (/live|failed|canceled|deactivated/.test(s.status)) { console.log('FIM: ' + s.status); process.exit(/live/.test(s.status) ? 0 : 1); }
    }
    console.log('ainda rodando apos 20 min');
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
