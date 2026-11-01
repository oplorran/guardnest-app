'use strict';
// Onde o /t/click está vivo hoje? É pra lá que os 18 templates precisam apontar.
const alvo = 'https://go.zappdetect.com/ingles/recovery/';
const q = '/t/click?e=x%40x.com&c=checkout_abandon&l=en&n=1&url=' + encodeURIComponent(alvo);
const hosts = [
    'https://go.zappdetect.com',
    'https://api.zappdetect.com',
    'https://zapspy-funnel.onrender.com',
    'https://zapspy-funnel-production.up.railway.app',
];
(async () => {
    console.log('\n— /t/click responde onde?');
    for (const h of hosts) {
        try {
            const r = await fetch(h + q, { redirect: 'manual', signal: AbortSignal.timeout(15000) });
            const loc = r.headers.get('location');
            console.log('   ' + h.padEnd(50) + 'HTTP ' + r.status + (loc ? '  -> ' + loc.slice(0, 60) : ''));
        } catch (e) { console.log('   ' + h.padEnd(50) + 'ERRO ' + e.message.slice(0, 40)); }
    }
    console.log('\n— rodapé (link de privacidade dos templates)');
    for (const u of ['https://xaimonitor.com/privacy', 'https://zaimonitor.com/privacy']) {
        try {
            const r = await fetch(u, { redirect: 'follow', signal: AbortSignal.timeout(15000) });
            console.log('   ' + u.padEnd(50) + 'HTTP ' + r.status);
        } catch (e) { console.log('   ' + u.padEnd(50) + 'ERRO ' + e.message.slice(0, 40)); }
    }
})();
