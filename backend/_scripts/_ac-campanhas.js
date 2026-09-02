'use strict';
// READ-ONLY. Inventario das campanhas do AC: nome, data, enviados, aberturas,
// descadastros. E o mapa do que da pra reconstruir no email_dispatch_log.
const https = require('https');
const RK = process.env.RENDER_API_KEY;
const rget = (path) => new Promise((res, rej) => {
    https.get({ host: 'api.render.com', path, headers: { Authorization: 'Bearer ' + RK, Accept: 'application/json' } }, r => {
        let b = ''; r.on('data', d => b += d); r.on('end', () => { try { res(JSON.parse(b)); } catch (e) { rej(new Error(b.slice(0, 200))); } });
    }).on('error', rej);
});

(async () => {
    const svcs = await rget('/v1/services?limit=50');
    const funnel = (Array.isArray(svcs) ? svcs : []).map(x => x.service || x).find(s => s && s.name === 'zapspy-funnel');
    const envs = await rget(`/v1/services/${funnel.id}/env-vars?limit=100`);
    const vars = (Array.isArray(envs) ? envs : []).map(x => x.envVar || x);
    const AC_URL = (vars.find(v => v.key === 'AC_API_URL') || {}).value;
    const AC_KEY = (vars.find(v => v.key === 'AC_API_KEY') || {}).value;
    const host = AC_URL.replace(/^https?:\/\//, '').replace(/\/.*$/, '');
    const ac = (path) => new Promise((res) => {
        https.get({ host, path: '/api/3/' + path, headers: { 'Api-Token': AC_KEY, Accept: 'application/json' } }, r => {
            let b = ''; r.on('data', d => b += d);
            r.on('end', () => { try { res(JSON.parse(b)); } catch (e) { res({}); } });
        }).on('error', () => res({}));
    });

    const todas = [];
    for (let off = 0; off < 2000; off += 100) {
        const r = await ac(`campaigns?limit=100&offset=${off}&orders[sdate]=DESC`);
        const c = r.campaigns || [];
        todas.push(...c);
        if (c.length < 100) break;
    }
    console.log('campanhas no AC: ' + todas.length + '\n');

    const grupo = (n) => {
        if (/insta launch/i.test(n)) return 'insta launch';
        if (/insta recovery/i.test(n)) return 'insta recovery';
        if (/recovery blast v4/i.test(n)) return 'v4';
        if (/recovery blast v3|blast v3/i.test(n)) return 'v3';
        if (/blast v2|recovery blast(?! v)/i.test(n)) return 'v2';
        if (/nudge/i.test(n)) return 'nudge';
        if (/funnel abandon|sale cancelled|checkout abandon/i.test(n)) return 'automacao AC';
        if (/openers|clickers|cross/i.test(n)) return 'segmentos';
        if (/app|console/i.test(n)) return 'app';
        return 'outros';
    };
    const agg = {};
    for (const c of todas) {
        const g = grupo(c.name || '');
        const sd = (c.sdate || c.cdate || '').slice(0, 10);
        const pre = sd && sd < '2026-08-28';
        const k = g + (pre ? ' | ANTES 28/ago' : ' | depois');
        agg[k] = agg[k] || { campanhas: 0, enviados: 0, abertos: 0, unsub: 0, de: '9999', ate: '0000' };
        const a = agg[k];
        a.campanhas++; a.enviados += +c.send_amount || 0; a.abertos += +c.uniqueopens || 0; a.unsub += +c.unsubscribes || 0;
        if (sd && sd < a.de) a.de = sd; if (sd && sd > a.ate) a.ate = sd;
    }
    console.log('grupo'.padEnd(32) + 'camp'.padStart(5) + 'enviados'.padStart(10) + 'abertos'.padStart(9) + 'unsub'.padStart(7) + '   periodo');
    Object.entries(agg).sort().forEach(([k, a]) => console.log(k.padEnd(32) + String(a.campanhas).padStart(5) + String(a.enviados).padStart(10) + String(a.abertos).padStart(9) + String(a.unsub).padStart(7) + '   ' + a.de + ' a ' + a.ate));

    console.log('\n=== as 25 maiores campanhas ANTES de 28/ago (o que precisa voltar pro dispatch_log) ===');
    todas.filter(c => (c.sdate || '').slice(0, 10) < '2026-08-28').sort((a, b) => (+b.send_amount || 0) - (+a.send_amount || 0)).slice(0, 25)
        .forEach(c => console.log((c.sdate || '').slice(0, 10) + '  ' + String(c.send_amount || 0).padStart(7) + '  id=' + String(c.id).padEnd(6) + ' ' + (c.name || '').slice(0, 50)));

    console.log('\ntotal enviado ANTES de 28/ago: ' + todas.filter(c => (c.sdate || '').slice(0, 10) < '2026-08-28').reduce((s, c) => s + (+c.send_amount || 0), 0).toLocaleString('pt-BR'));
    console.log('total de descadastros reais registrados pelo AC: ' + todas.reduce((s, c) => s + (+c.unsubscribes || 0), 0).toLocaleString('pt-BR'));
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
