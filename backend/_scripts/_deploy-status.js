'use strict';
// READ-ONLY. Por que o deploy do zapspy-funnel falhou?
const https = require('https');
const KEY = process.env.RENDER_API_KEY;
const api = (path) => new Promise((res, rej) => {
    https.get({ host: 'api.render.com', path, headers: { Authorization: 'Bearer ' + KEY, Accept: 'application/json' } }, r => {
        let b = ''; r.on('data', d => b += d);
        r.on('end', () => { try { res(JSON.parse(b)); } catch (e) { rej(new Error(r.statusCode + ' ' + b.slice(0, 300))); } });
    }).on('error', rej);
});

(async () => {
    const svcs = await api('/v1/services?limit=50');
    const funnel = (Array.isArray(svcs) ? svcs : []).map(x => x.service || x).find(s => s && s.name === 'zapspy-funnel');
    console.log('servico: ' + funnel.id + '  suspenso=' + funnel.suspended + '  autoDeploy=' + funnel.autoDeploy);
    console.log('build: ' + JSON.stringify(funnel.serviceDetails && funnel.serviceDetails.envSpecificDetails).slice(0, 300));

    const deploys = await api(`/v1/services/${funnel.id}/deploys?limit=6`);
    console.log('\n=== ultimos deploys ===');
    const lista = (Array.isArray(deploys) ? deploys : []).map(x => x.deploy || x);
    lista.forEach(d => console.log(
        `${(d.createdAt || '').slice(0, 16)}  ${String(d.status).padEnd(14)}  ${(d.commit && d.commit.id || '').slice(0, 8)}  ${(d.commit && d.commit.message || '').split('\n')[0].slice(0, 70)}`));

    const falho = lista.find(d => /fail/i.test(d.status));
    if (!falho) return console.log('\nnenhum deploy com falha na lista');

    console.log('\n=== log do deploy que falhou: ' + falho.id + ' ===');
    console.log('criado=' + falho.createdAt + '  terminou=' + falho.finishedAt);
    const tipo = process.argv[2] || 'build';
    // janela: do fim do build ate o fim do deploy, paginando pra tras
    const ini = new Date(falho.createdAt).getTime() + 60 * 1000;
    const fim = falho.finishedAt ? new Date(falho.finishedAt).getTime() + 30 * 1000 : ini + 15 * 60 * 1000;
    const FILTRO = /migrat|error|erro|exit|listen|port|health|timeout|fatal|crash|econn|cannot|failed|starting|start:|npm/i;
    let cursor = fim, total = 0, vistas = 0;
    for (let pag = 0; pag < 12 && cursor > ini; pag++) {
        const logs = await api(`/v1/logs?ownerId=${funnel.ownerId}&resource=${funnel.id}&type=${tipo}&startTime=${new Date(ini).toISOString()}&endTime=${new Date(cursor).toISOString()}&limit=100&direction=backward`);
        const linhas = (logs && logs.logs) || [];
        if (!linhas.length) break;
        vistas += linhas.length;
        linhas.filter(l => FILTRO.test(l.message)).reverse().forEach(l => { total++; console.log((l.timestamp || '').slice(11, 19) + ' ' + l.message.slice(0, 220)); });
        const maisAntiga = new Date(linhas[linhas.length - 1].timestamp).getTime();
        if (maisAntiga >= cursor) break;
        cursor = maisAntiga - 1;
    }
    console.log(`\n(${total} linhas relevantes de ${vistas} lidas)`);
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
