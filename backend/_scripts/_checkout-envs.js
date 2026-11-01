'use strict';
// READ-ONLY. Lista as URLs de checkout configuradas na Render (fonte da verdade)
// e as que estao chumbadas nas paginas de upsell. Base pro mapa plano->checkout.
const fs = require('fs'), path = require('path');
const KEY = process.env.RENDER_API_KEY;
const SVC = { 'zapspy-funnel': 'srv-da8u8dlg1s2s738jp2v0' };

(async () => {
    for (const [nome, id] of Object.entries(SVC)) {
        const r = await fetch(`https://api.render.com/v1/services/${id}/env-vars?limit=100`,
            { headers: { Authorization: `Bearer ${KEY}`, Accept: 'application/json' } });
        if (!r.ok) { console.log(nome + ': HTTP ' + r.status); continue; }
        const j = await r.json();
        console.log('--- ' + nome + ' — envs de checkout ---');
        const list = j.map(x => x.envVar || x)
            .filter(x => /CHECKOUT|PPU/i.test(x.key) || /go\.(centerpag|perfectpay)/i.test(String(x.value || '')))
            .sort((a, b) => a.key.localeCompare(b.key));
        for (const x of list) console.log('  ' + x.key.padEnd(42) + String(x.value || '').slice(0, 70));
        if (!list.length) console.log('  (nenhuma)');
    }

    // As paginas de upsell tem o link chumbado; e de onde sai o PPU de cada UP.
    console.log('\n--- PPU nas paginas de upsell (public/) ---');
    const base = path.resolve(__dirname, '..', 'public');
    const achados = new Map();
    const anda = (dir) => {
        for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
            const full = path.join(dir, e.name);
            if (e.isDirectory()) { anda(full); continue; }
            if (!/\.html?$/i.test(e.name)) continue;
            const txt = fs.readFileSync(full, 'utf8');
            for (const m of txt.matchAll(/go\.(?:centerpag\.com|perfectpay\.com\.br)\/(PPU[A-Z0-9]+)/g)) {
                const rel = path.relative(base, full).replace(/\\/g, '/');
                if (!achados.has(rel)) achados.set(rel, new Set());
                achados.get(rel).add(m[1]);
            }
        }
    };
    anda(base);
    const linhas = [...achados.entries()]
        .filter(([k]) => /upsell|up\d/i.test(k))
        .sort((a, b) => a[0].localeCompare(b[0]));
    for (const [arq, set] of linhas) console.log('  ' + arq.padEnd(58) + [...set].join(' '));
    console.log(`\n(${linhas.length} paginas de upsell com link; ${achados.size} arquivos com PPU no total)`);
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
