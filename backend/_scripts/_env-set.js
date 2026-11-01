'use strict';
// Define variaveis de ambiente no Render preservando todas as demais.
// Uso: node _scripts/_env-set.js CHAVE=valor OUTRA=valor [--aplicar]
const KEY = process.env.RENDER_API_KEY;
const SVC = 'srv-da8u8dlg1s2s738jp2v0';
const H = { Authorization: `Bearer ${KEY}`, Accept: 'application/json', 'Content-Type': 'application/json' };

const APLICAR = process.argv.includes('--aplicar');
const novas = process.argv.slice(2).filter((a) => a.includes('=')).map((a) => {
    const i = a.indexOf('=');
    return { key: a.slice(0, i), value: a.slice(i + 1) };
});

(async () => {
    if (!novas.length) return console.log('   nada pra definir');
    const r = await fetch(`https://api.render.com/v1/services/${SVC}/env-vars?limit=100`, { headers: H });
    const arr = await r.json();
    const todas = (Array.isArray(arr) ? arr : []).map((x) => x.envVar || x);

    console.log('\n   variáveis existentes: ' + todas.length);
    for (const n of novas) {
        const atual = todas.find((v) => v.key === n.key);
        console.log('   ' + n.key.padEnd(26) + (atual ? atual.value : '(não definida)') + '  ->  ' + n.value);
    }
    if (!APLICAR) return console.log('\n   SIMULAÇÃO. Adicione --aplicar pra valer.\n');

    const chaves = new Set(novas.map((n) => n.key));
    const payload = todas.filter((v) => !chaves.has(v.key)).map((v) => ({ key: v.key, value: v.value }))
        .concat(novas);
    const up = await fetch(`https://api.render.com/v1/services/${SVC}/env-vars`,
        { method: 'PUT', headers: H, body: JSON.stringify(payload) });
    console.log('\n   PUT: HTTP ' + up.status + '   enviadas ' + payload.length +
        ' (antes ' + todas.length + ')');
    if (!up.ok) console.log('   ' + (await up.text()).slice(0, 300));
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
