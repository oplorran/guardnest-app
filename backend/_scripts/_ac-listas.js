'use strict';
// READ-ONLY. Todas as listas do AC com quantos contatos passaram por elas
// (status=2 = ja liberados apos envio; status=1 = ainda ativos). E a base da
// reconstrucao: quem esta na lista do motor X recebeu ao menos um e-mail dele.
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

    const listas = [];
    for (let off = 0; off < 1000; off += 100) {
        const r = await ac(`lists?limit=100&offset=${off}`);
        const l = r.lists || []; listas.push(...l); if (l.length < 100) break;
    }
    console.log('listas no AC: ' + listas.length + '\n');
    console.log('id'.padStart(5) + '  ' + 'liberados'.padStart(10) + '  ' + 'ativos'.padStart(7) + '  ' + 'unsub real'.padStart(10) + '  nome');
    let totalLib = 0;
    const linhas = [];
    for (const l of listas) {
        const lib = await ac(`contacts?listid=${l.id}&status=2&limit=1`);
        const atv = await ac(`contacts?listid=${l.id}&status=1&limit=1`);
        const n2 = lib.meta ? +lib.meta.total : -1, n1 = atv.meta ? +atv.meta.total : -1;
        totalLib += Math.max(n2, 0);
        linhas.push({ id: l.id, n2, n1, unsub: l.unsubscribes ?? '?', nome: l.name });
    }
    linhas.sort((a, b) => b.n2 - a.n2).forEach(x => console.log(String(x.id).padStart(5) + '  ' + String(x.n2).padStart(10) + '  ' + String(x.n1).padStart(7) + '  ' + String(x.unsub).padStart(10) + '  ' + x.nome));
    console.log('\ntotal de passagens (contato x lista) liberadas: ' + totalLib.toLocaleString('pt-BR'));
    console.log('paginas de 100 pra puxar tudo: ' + Math.ceil(totalLib / 100).toLocaleString('pt-BR'));
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
