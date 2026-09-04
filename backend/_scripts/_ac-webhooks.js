'use strict';
// Lista os webhooks do ActiveCampaign e quais eventos cada um assina. Por
// padrao SO LE. Com --ligar-engajamento, adiciona `open` e `click` ao webhook
// que aponta pro nosso endpoint — e o motivo esta no commit 4cdacf61: o codigo
// que ingere abertura/clique ja esta no ar, mas o AC nunca manda esses eventos
// porque eles nao estao marcados no webhook (so unsubscribe e bounce chegam).
//
//   export RENDER_API_KEY='rnd_...'
//   node _scripts/_ac-webhooks.js                     # so lista
//   node _scripts/_ac-webhooks.js --ligar-engajamento # grava
//
// As credenciais do AC saem do Environment do Render (nunca ficam em disco aqui,
// e nunca sao impressas).
const https = require('https');

const LIGAR = process.argv.includes('--ligar-engajamento');
const NOSSO_ENDPOINT = /\/api\/webhooks\/activecampaign/i;
const QUEREMOS = ['open', 'click'];

function pedir(host, path, { headers = {}, method = 'GET', body = null } = {}) {
    return new Promise((res, rej) => {
        const req = https.request({ host, path, method, headers, timeout: 30000 }, (r) => {
            let b = '';
            r.on('data', (d) => (b += d));
            r.on('end', () => {
                let j = null;
                try { j = b ? JSON.parse(b) : null; } catch (_) { j = b; }
                res({ status: r.statusCode, body: j });
            });
        });
        req.on('timeout', () => { req.destroy(); rej(new Error('timeout em ' + host)); });
        req.on('error', rej);
        if (body) req.write(body);
        req.end();
    });
}

// Env do Render sem imprimir valor. A API as vezes devolve array, as vezes
// objeto com a lista dentro — por isso a normalizacao.
async function envDoRender(servico, chaves) {
    const rk = process.env.RENDER_API_KEY;
    if (!rk) throw new Error('RENDER_API_KEY ausente');
    const h = { Authorization: 'Bearer ' + rk, Accept: 'application/json' };
    const norm = (x) => (Array.isArray(x) ? x : (x && (x.items || x.data)) || []);

    const svcs = norm((await pedir('api.render.com', '/v1/services?limit=50', { headers: h })).body)
        .map((x) => x.service || x).filter(Boolean);
    const s = svcs.find((x) => x.name === servico);
    if (!s) throw new Error(`servico "${servico}" nao encontrado no Render`);

    // Paginado de proposito: /env-vars rejeita limite alto com
    // {"message":"invalid limit: too large"}, e ai o norm() devolvia [] — o script
    // dizia "AC_API_URL/AC_API_KEY nao configuradas" com as duas configuradas.
    const vars = [];
    let cursor = null;
    for (let pag = 0; pag < 20; pag++) {
        const url = `/v1/services/${s.id}/env-vars?limit=50` + (cursor ? `&cursor=${encodeURIComponent(cursor)}` : '');
        const r = await pedir('api.render.com', url, { headers: h });
        if (r.status !== 200) throw new Error(`GET env-vars devolveu ${r.status}: ${JSON.stringify(r.body).slice(0, 200)}`);
        const pagina = norm(r.body);
        if (!pagina.length) break;
        for (const item of pagina) {
            const v = item.envVar || item;
            if (v && v.key) vars.push(v);
        }
        cursor = pagina[pagina.length - 1] && pagina[pagina.length - 1].cursor;
        if (!cursor || pagina.length < 50) break;
    }
    const out = {};
    for (const k of chaves) {
        const hit = vars.find((v) => v.key === k);
        out[k] = hit ? hit.value : null;
    }
    return out;
}

(async () => {
    const env = await envDoRender('zapspy-funnel', ['AC_API_URL', 'AC_API_KEY', 'AC_WEBHOOK_TOKEN']);
    if (!env.AC_API_URL || !env.AC_API_KEY) throw new Error('AC_API_URL/AC_API_KEY nao configuradas no Render');
    const acHost = String(env.AC_API_URL).replace(/^https?:\/\//, '').replace(/\/+$/, '');
    const acHeaders = { 'Api-Token': env.AC_API_KEY, Accept: 'application/json', 'Content-Type': 'application/json' };
    console.log(`conta do AC: ${acHost}   token do webhook: ${env.AC_WEBHOOK_TOKEN ? 'configurado' : 'AUSENTE (endpoint aceita sem ?key=)'}`);

    const r = await pedir(acHost, '/api/3/webhooks?limit=100', { headers: acHeaders });
    if (r.status !== 200) throw new Error(`GET /webhooks devolveu ${r.status}: ${JSON.stringify(r.body).slice(0, 200)}`);
    const hooks = (r.body && r.body.webhooks) || [];
    console.log(`\n${hooks.length} webhook(s) na conta:\n`);

    let nosso = null;
    for (const w of hooks) {
        const eventos = Array.isArray(w.events) ? w.events : [];
        const meu = NOSSO_ENDPOINT.test(String(w.url || ''));
        if (meu) nosso = w;
        console.log(`  [${w.id}] ${w.name || '(sem nome)'}${meu ? '   <-- NOSSO ENDPOINT' : ''}`);
        console.log(`       url: ${String(w.url || '').replace(/([?&]key=)[^&]+/i, '$1<oculto>')}`);
        console.log(`       eventos (${eventos.length}): ${eventos.join(', ') || '(nenhum)'}`);
        const falta = QUEREMOS.filter((e) => !eventos.includes(e));
        if (meu) console.log(`       falta pro engajamento: ${falta.length ? falta.join(', ') : 'nada — ja assina open e click'}`);
    }

    if (!nosso) {
        console.log('\nNenhum webhook aponta pro nosso endpoint (/api/webhooks/activecampaign).');
        console.log('Mas unsubscribe/bounce CHEGAM — entao existe outro caminho. Conferir a URL no painel do AC.');
        return;
    }

    const atuais = Array.isArray(nosso.events) ? nosso.events : [];
    const falta = QUEREMOS.filter((e) => !atuais.includes(e));
    if (!falta.length) {
        console.log('\nNada a fazer: o webhook ja assina open e click.');
        return;
    }
    if (!LIGAR) {
        console.log(`\nPra ligar: node _scripts/_ac-webhooks.js --ligar-engajamento`);
        console.log(`Vai adicionar [${falta.join(', ')}] mantendo os ${atuais.length} eventos atuais.`);
        return;
    }

    const novos = [...atuais, ...falta];
    const payload = JSON.stringify({
        webhook: {
            name: nosso.name,
            url: nosso.url,
            events: novos,
            sources: Array.isArray(nosso.sources) && nosso.sources.length ? nosso.sources : ['public', 'admin', 'api', 'system'],
        },
    });
    const up = await pedir(acHost, `/api/3/webhooks/${nosso.id}`, {
        method: 'PUT', headers: acHeaders, body: payload,
    });
    if (up.status < 200 || up.status >= 300) {
        throw new Error(`PUT devolveu ${up.status}: ${JSON.stringify(up.body).slice(0, 300)}`);
    }
    const depois = (up.body && up.body.webhook && up.body.webhook.events) || novos;
    console.log(`\nGRAVADO. Eventos agora (${depois.length}): ${depois.join(', ')}`);
    console.log('Conferir em minutos: node _scripts/_engajamento-fonte.js (bloco 4 deve subir).');
})().catch((e) => { console.error('FATAL', e.message); process.exit(1); });
