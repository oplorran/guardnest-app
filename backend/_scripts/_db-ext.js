'use strict';
// READ-ONLY. Resolve a URL EXTERNA do Postgres no Render, pra rodar script
// local contra a producao. A URL interna (a que o servico usa) so resolve
// dentro da rede do Render, por isso os scripts locais precisam desta.
//
// Uso:  export RENDER_API_KEY='rnd_...'
//       export DATABASE_URL="$(node _scripts/_db-ext.js --url)"
//       node _scripts/_verifica-reconstrucao.js
//
// Sem --url, imprime so o resumo (nome/regiao/versao) sem expor a senha.
const https = require('https');

const RK = process.env.RENDER_API_KEY;
const SO_URL = process.argv.includes('--url');
const NOME = process.env.RENDER_DB_NAME || 'zapspy-db';

const rget = (p) => new Promise((res, rej) => {
    https.get({
        host: 'api.render.com', path: p,
        headers: { Authorization: 'Bearer ' + RK, Accept: 'application/json' },
        timeout: 30000,
    }, r => {
        let b = ''; r.on('data', d => b += d);
        r.on('end', () => { try { res(JSON.parse(b)); } catch (e) { rej(new Error(b.slice(0, 200))); } });
    }).on('timeout', function () { this.destroy(); rej(new Error('timeout na API do Render')); })
        .on('error', rej);
});

(async () => {
    if (!RK) throw new Error('RENDER_API_KEY ausente');
    const lista = await rget('/v1/postgres?limit=50');
    const dbs = (Array.isArray(lista) ? lista : []).map(x => x.postgres || x).filter(Boolean);
    const db = dbs.find(d => d.name === NOME) || dbs[0];
    if (!db) throw new Error(`nenhum Postgres encontrado (procurei "${NOME}")`);

    const info = await rget(`/v1/postgres/${db.id}/connection-info`);
    const url = info.externalConnectionString || info.externalConnectionUrl;
    if (!url) throw new Error('a API nao devolveu externalConnectionString');

    // Imprime a URL crua so com --url (pra capturar em $DATABASE_URL). Sem a
    // flag, nada de credencial no stdout.
    if (SO_URL) { process.stdout.write(url); return; }
    console.log(`${db.name} | ${db.region} | ${db.version || 'pg'} | id=${db.id}`);
    console.log('(rode com --url pra obter a connection string)');
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
