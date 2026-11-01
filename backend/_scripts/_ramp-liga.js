'use strict';
// Lê (e opcionalmente altera) a env BLAST_RAMP_AUTO no Render.
// Sem --ligar, só mostra o estado atual.
const KEY = process.env.RENDER_API_KEY;
const SVC = 'srv-da8u8dlg1s2s738jp2v0'; // zapspy-funnel
const H = { Authorization: `Bearer ${KEY}`, Accept: 'application/json', 'Content-Type': 'application/json' };
const ALVO = ['BLAST_RAMP_AUTO', 'BLAST_RAMP_STEPS', 'BLAST_RAMP_UP_PCT',
    'BLAST_RAMP_DOWN_PCT', 'BLAST_RAMP_CRASH_PCT', 'BLAST_DAILY_MAX'];

(async () => {
    const r = await fetch(`https://api.render.com/v1/services/${SVC}/env-vars?limit=100`, { headers: H });
    const j = await r.json();
    const arr = Array.isArray(j) ? j : (j.envVars || []); if(!Array.isArray(arr)) { console.error(JSON.stringify(j).slice(0,300)); process.exit(1); } const todas = arr.map((x) => x.envVar || x);
    console.log('\n— estado atual do ramp no Render');
    for (const k of ALVO) {
        const v = todas.find((x) => x.key === k);
        console.log('   ' + k.padEnd(24) + (v ? v.value : '(nao definida — usa o padrao do codigo)'));
    }

    if (!process.argv.includes('--ligar')) {
        console.log('\n   MODO LEITURA. Para religar: node _scripts/_ramp-liga.js --ligar');
        return;
    }
    // PUT substitui a lista inteira: preserva tudo e só troca a nossa chave.
    const novas = todas.filter((x) => x.key !== 'BLAST_RAMP_AUTO')
        .map((x) => ({ key: x.key, value: x.value }));
    novas.push({ key: 'BLAST_RAMP_AUTO', value: '1' });
    const up = await fetch(`https://api.render.com/v1/services/${SVC}/env-vars`,
        { method: 'PUT', headers: H, body: JSON.stringify(novas) });
    console.log('\n   PUT env-vars: HTTP ' + up.status + (up.ok ? ' — BLAST_RAMP_AUTO=1' : ''));
    if (!up.ok) console.log('   ' + (await up.text()).slice(0, 300));
    console.log('   variaveis enviadas: ' + novas.length + ' (antes eram ' + todas.length + ')');
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
