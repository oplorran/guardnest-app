'use strict';
// READ-ONLY. No AC, status=2 mistura (a) quem clicou em "descadastrar" e (b) quem
// NOS liberamos apos o envio pra nao pagar contato ativo. Preciso do motivo do
// descadastro por lista (contactLists.unsubreason / sourceid) pra separar.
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
    const AC_KEY = (vars.find(v => v.key === 'AC_API_URL') && vars.find(v => v.key === 'AC_API_KEY') || {}).value;
    const host = AC_URL.replace(/^https?:\/\//, '').replace(/\/.*$/, '');
    const ac = (path) => new Promise((res) => {
        https.get({ host, path: '/api/3/' + path, headers: { 'Api-Token': AC_KEY, Accept: 'application/json' } }, r => {
            let b = ''; r.on('data', d => b += d);
            r.on('end', () => { try { res(JSON.parse(b)); } catch (e) { res({}); } });
        }).on('error', () => res({}));
    });

    console.log('=== 1) contactLists de descadastrados: que campos existem e que motivos aparecem ===\n');
    const amostra = await ac('contacts?limit=40&status=2&offset=50000');
    const contatos = (amostra.contacts || []);
    const motivos = {}, fontes = {};
    let mostrou = 0;
    for (const ct of contatos) {
        const cl = await ac(`contacts/${ct.id}/contactLists`);
        for (const l of (cl.contactLists || [])) {
            if (String(l.status) !== '2') continue;
            const motivo = (l.unsubreason || '(vazio)').slice(0, 60);
            motivos[motivo] = (motivos[motivo] || 0) + 1;
            fontes[l.sourceid ?? '?'] = (fontes[l.sourceid ?? '?'] || 0) + 1;
            if (mostrou < 4) { mostrou++; console.log('   exemplo: ' + JSON.stringify({ list: l.list, status: l.status, sourceid: l.sourceid, unsubreason: l.unsubreason, udate: l.udate, sdate: l.sdate }).slice(0, 300)); }
        }
    }
    console.log('\n   motivos (unsubreason) na amostra:'); Object.entries(motivos).sort((a, b) => b[1] - a[1]).forEach(([k, v]) => console.log('     ' + String(v).padStart(4) + '  ' + k));
    console.log('\n   sourceid na amostra:'); Object.entries(fontes).forEach(([k, v]) => console.log('     ' + String(v).padStart(4) + '  ' + k));

    console.log('\n=== 2) Motivos de descadastro que o AC oferece como filtro ===');
    console.log('   (pra um numero global, sem pagina por pagina)');
    for (const [rot, path] of [
        ['status=2 total', 'contacts?limit=1&status=2'],
        ['status=2 + email nao-marketing-suppr (filters[email_sub_status])', 'contacts?limit=1&status=2&filters[unsubreason]=link'],
        ['bounced (status=3)', 'contacts?limit=1&status=3'],
        ['ativos (1)', 'contacts?limit=1&status=1'],
        ['nao confirmados (0)', 'contacts?limit=1&status=0'],
    ]) {
        const r = await ac(path);
        console.log('   ' + rot.padEnd(64) + (r.meta ? r.meta.total : JSON.stringify(r).slice(0, 80)));
    }
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
