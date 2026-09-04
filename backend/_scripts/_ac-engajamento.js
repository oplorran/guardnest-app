/**
 * Só leitura: a ActiveCampaign registra abertura/clique dos NOSSOS envios?
 *
 * Contexto: o webhook já assina `open` e `click` (conferido com
 * `_ac-webhooks.js`), o kill-switch AC_ENGAGEMENT_INGEST não está ligado, e
 * ainda assim não chegou UM evento de engajamento — nem em `ac_events` nem em
 * `email_tracking_events` com origem `ac-webhook`. Sobram duas hipóteses:
 * a AC não dispara esses eventos para o nosso tipo de envio, ou dispara e a
 * gente descarta. Este script decide qual, perguntando à própria AC.
 *
 * Uso: RENDER_API_KEY=... node _scripts/_ac-engajamento.js
 */
const https = require('https');

function pede(host, caminho, cabecalhos) {
    return new Promise((ok, erro) => {
        const req = https.request({ host, path: caminho, method: 'GET', headers: cabecalhos }, (res) => {
            let d = '';
            res.on('data', (c) => { d += c; });
            res.on('end', () => {
                let corpo = null;
                try { corpo = JSON.parse(d); } catch (e) { corpo = d; }
                ok({ status: res.statusCode, body: corpo });
            });
        });
        req.on('error', erro);
        req.end();
    });
}

async function envDoRender(nomes) {
    const rk = process.env.RENDER_API_KEY;
    if (!rk) throw new Error('RENDER_API_KEY ausente');
    const h = { Authorization: `Bearer ${rk}`, Accept: 'application/json' };
    const svc = await pede('api.render.com', '/v1/services?limit=50', h);
    const s = (svc.body || []).map((x) => x.service).find((x) => x && x.name === 'zapspy-funnel');
    if (!s) throw new Error('serviço zapspy-funnel não encontrado');

    // Paginado de propósito: /env-vars rejeita limite alto (erro silencioso).
    const achado = {};
    let cursor = '';
    for (let volta = 0; volta < 20; volta++) {
        const url = `/v1/services/${s.id}/env-vars?limit=50` + (cursor ? `&cursor=${encodeURIComponent(cursor)}` : '');
        const r = await pede('api.render.com', url, h);
        if (r.status !== 200) throw new Error(`env-vars devolveu ${r.status}`);
        const lista = r.body || [];
        if (!lista.length) break;
        for (const it of lista) {
            const v = it.envVar;
            if (v && nomes.includes(v.key)) achado[v.key] = v.value;
        }
        cursor = lista[lista.length - 1].cursor;
        if (lista.length < 50) break;
    }
    return achado;
}

async function main() {
    const env = await envDoRender(['AC_API_URL', 'AC_API_KEY']);
    if (!env.AC_API_URL || !env.AC_API_KEY) {
        console.log('  AC_API_URL/AC_API_KEY não configuradas no Render.');
        return;
    }
    const host = String(env.AC_API_URL).replace(/^https?:\/\//, '').replace(/\/.*$/, '');
    const h = { 'Api-Token': env.AC_API_KEY, Accept: 'application/json' };
    console.log(`conta do AC: ${host}\n`);

    // As campanhas trazem contadores agregados de abertura/clique. Se vierem
    // zerados, a AC não está medindo — e nenhum webhook vai existir para mandar.
    const camp = await pede(host, '/api/3/campaigns?limit=12&orders[sdate]=DESC', h);
    if (camp.status !== 200) {
        console.log(`  /campaigns devolveu ${camp.status}`);
        return;
    }
    const lista = camp.body && camp.body.campaigns ? camp.body.campaigns : [];
    console.log(`${lista.length} campanha(s) mais recentes:\n`);
    console.log('  enviada em         destinatários  abertura  clique  rastreio');
    let algumaComAbertura = 0;
    for (const c of lista) {
        const env_ = Number(c.send_amt || 0);
        const ab = Number(c.uniqueopens || 0);
        const cl = Number(c.uniquelinkclicks || 0);
        // `tracklinks`/`opentrack` dizem se a AC foi INSTRUÍDA a medir.
        const rastreio = `open=${c.opentrack ?? '?'} link=${c.tracklinks ?? '?'}`;
        if (ab > 0) algumaComAbertura++;
        console.log(`  ${String(c.sdate || '?').slice(0, 16).padEnd(18)}${String(env_).padStart(13)}${String(ab).padStart(10)}${String(cl).padStart(8)}  ${rastreio}`);
    }

    console.log('');
    if (!lista.length) {
        console.log('  Nenhuma campanha: o disparo não sai como "campaign" da AC.');
        console.log('  Os eventos open/click do webhook são de CAMPANHA — por isso não chegam.');
    } else if (algumaComAbertura === 0) {
        console.log('  Nenhuma campanha com abertura: a AC não está medindo abertura.');
        console.log('  Ligar "Open tracking" nas campanhas/automações antes de esperar webhook.');
    } else {
        console.log(`  ${algumaComAbertura} campanha(s) COM abertura medida na AC.`);
        console.log('  Então a AC tem o dado e o webhook deveria mandar — investigar o receptor.');
    }
}

main().catch((e) => { console.error(e.message); process.exit(1); });
