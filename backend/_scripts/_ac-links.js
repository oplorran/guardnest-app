'use strict';
// Para cada template exportado do AC: qual é o destino real do CTA e ele está
// VIVO? Se aponta pro Railway desligado, todo clique morre e a venda não sai.
const fs = require('fs');
const path = require('path');
const DIR = path.join(__dirname, '..', 'email-templates-ac');

function destinos(html) {
    const out = new Set();
    for (const m of html.matchAll(/href=["']([^"']+)/gi)) {
        let u = m[1];
        if (u.includes('UNSUBSCRIBE') || u.startsWith('mailto')) continue;
        // desembrulha o redirecionador /t/click?...&url=<destino>
        const mm = u.match(/[?&]url=([^&"']+)/i);
        if (mm) { try { u = decodeURIComponent(mm[1]); } catch (_) {} }
        out.add(u.replace(/%EMAIL%|%25EMAIL%25/g, 'x@x.com').split('#')[0]);
    }
    return [...out];
}

(async () => {
    const arquivos = fs.readdirSync(DIR).filter((f) => f.endsWith('.html')).sort();
    const hosts = new Map();
    const porTemplate = [];
    for (const f of arquivos) {
        const h = fs.readFileSync(path.join(DIR, f), 'utf8');
        const brutos = [...h.matchAll(/href=["']([^"']+)/gi)].map((m) => m[1])
            .filter((u) => !u.includes('UNSUBSCRIBE') && !u.startsWith('mailto'));
        const viaRailway = brutos.some((u) => /railway\.app/i.test(u));
        const d = destinos(h);
        porTemplate.push({ f, viaRailway, d });
        for (const u of d) { try { hosts.set(new URL(u).origin, true); } catch (_) {} }
        for (const u of brutos) { try { hosts.set(new URL(u).origin, true); } catch (_) {} }
    }

    console.log('\n— destino do CTA por template');
    for (const x of porTemplate) {
        console.log('   ' + x.f.replace('.html', '').padEnd(26) +
            (x.viaRailway ? 'PASSA PELO RAILWAY  ' : 'link direto         ') +
            (x.d[0] || '(sem link)').slice(0, 62));
    }

    console.log('\n— os domínios estão vivos?');
    for (const origin of hosts.keys()) {
        let s = '?';
        try {
            const r = await fetch(origin, { method: 'GET', redirect: 'follow', signal: AbortSignal.timeout(15000) });
            s = 'HTTP ' + r.status;
        } catch (e) { s = 'MORTO (' + e.message.slice(0, 40) + ')'; }
        console.log('   ' + origin.padEnd(56) + s);
    }

    const n = porTemplate.filter((x) => x.viaRailway).length;
    console.log('\n   ' + n + ' de ' + porTemplate.length + ' templates mandam o clique pro Railway');
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
