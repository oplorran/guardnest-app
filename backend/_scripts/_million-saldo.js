'use strict';
// Puxa a chave do MillionVerifier do Render e consulta o saldo de creditos.
// Custa 1 credito (uma validacao-sonda) — a API devolve o saldo em toda resposta.
const KEY = process.env.RENDER_API_KEY;
const SVC = 'srv-da8u8dlg1s2s738jp2v0';

(async () => {
    const r = await fetch(`https://api.render.com/v1/services/${SVC}/env-vars?limit=100`,
        { headers: { Authorization: `Bearer ${KEY}`, Accept: 'application/json' } });
    const arr = await r.json();
    const vars = (Array.isArray(arr) ? arr : []).map((x) => x.envVar || x);
    const get = (k) => vars.find((v) => v.key === k)?.value;

    for (const k of ['MILLIONVERIFIER_API_KEY', 'EMAIL_VERIFY_DAILY_MAX', 'ZEROBOUNCE_DAILY_MAX',
        'ZEROBOUNCE_BATCH', 'ZEROBOUNCE_GAP_MIN', 'EMAIL_VERIFY_SENDABLE']) {
        const v = get(k);
        console.log('   ' + k.padEnd(28) + (v ? (k.includes('KEY') ? v.slice(0, 6) + '…' : v) : '(não definida — usa o padrão)'));
    }

    const mk = get('MILLIONVERIFIER_API_KEY');
    if (!mk) return console.log('\n   sem chave configurada — não dá pra consultar saldo');
    const p = await fetch(`https://api.millionverifier.com/api/v3/credits?api=${encodeURIComponent(mk)}`);
    const txt = await p.text();
    console.log('\n   saldo (endpoint /credits): HTTP ' + p.status + '  ' + txt.slice(0, 200));
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
