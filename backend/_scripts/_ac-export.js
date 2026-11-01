'use strict';
// Exporta os 24 templates do ActiveCampaign (HTML + assunto) para o repositório
// e mostra o desempenho real de cada campanha — os números que hoje só existem
// dentro do AC e por isso não aparecem em lugar nenhum nosso.
const fs = require('fs');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env.ac.local') });

const BASE = process.env.AC_API_URL;
const KEY = process.env.AC_API_KEY;
const DEST = path.join(__dirname, '..', 'email-templates-ac');

const MAPA = {};
const cats = ['checkout_abandon', 'sale_cancelled', 'funnel_abandon'];
let cid = 191, mid = 256;
for (const c of cats) for (const l of ['en', 'es']) for (let n = 1; n <= 4; n++) {
    MAPA[`${c}_${l}_${n}`] = { campaignId: cid++, messageId: mid++ };
}

let primeiroErro = null;
async function ac(action, params = {}) {
    const u = new URL(BASE.replace(/\/+$/, '') + '/admin/api.php');
    u.searchParams.set('api_action', action);
    u.searchParams.set('api_key', KEY);
    u.searchParams.set('api_output', 'json');
    for (const [k, v] of Object.entries(params)) u.searchParams.set(k, String(v));
    const r = await fetch(u, { signal: AbortSignal.timeout(25000) });
    const txt = await r.text();
    try { return JSON.parse(txt); } catch (e) {
        if (!primeiroErro) primeiroErro = `HTTP ${r.status} — ${txt.slice(0, 200)}`;
        throw new Error('resposta nao-JSON');
    }
}

(async () => {
    if (!BASE || !KEY) throw new Error('credenciais do AC ausentes');
    fs.mkdirSync(DEST, { recursive: true });
    const meta = {};
    console.log('\n' + 'campanha'.padEnd(26) + 'envios'.padStart(9) + 'abriu'.padStart(9) +
        'clicou'.padStart(9) + 'bounce'.padStart(9) + 'desinsc'.padStart(9) + '  html');
    console.log('─'.repeat(92));
    let tE = 0, tA = 0, tC = 0, tB = 0, tU = 0;

    for (const [chave, { campaignId, messageId }] of Object.entries(MAPA)) {
        let rep = {};
        try { rep = await ac('campaign_report_totals', { campaignid: campaignId }); } catch (_) {}
        const num = (...k) => { for (const x of k) if (rep[x] != null && rep[x] !== '') return parseInt(rep[x]) || 0; return 0; };
        const env = num('send_amt', 'total_amt', 'sends');
        const ab = num('uniqueopens', 'verified_unique_opens', 'opens');
        const cl = num('uniquelinkclicks', 'subscriberclicks');
        const bo = num('totalbounces', 'bounces');
        const un = num('unsubscribes');
        tE += env; tA += ab; tC += cl; tB += bo; tU += un;

        let html = null, assunto = null;
        try {
            const msg = await ac('message_view', { id: messageId });
            html = msg?.html || msg?.message || null;
            assunto = msg?.subject || null;
        } catch (_) {}
        if (html) {
            fs.writeFileSync(path.join(DEST, chave + '.html'), html, 'utf8');
            meta[chave] = { campaignId, messageId, subject: assunto, bytes: html.length,
                envios: env, abriu: ab, clicou: cl };
        }
        console.log(chave.padEnd(26) + String(env).padStart(9) + String(ab).padStart(9) +
            String(cl).padStart(9) + String(bo).padStart(9) + String(un).padStart(9) +
            '  ' + (html ? (html.length / 1024).toFixed(0) + 'kb' : 'FALHOU'));
        await new Promise((r) => setTimeout(r, 250));
    }

    console.log('─'.repeat(92));
    console.log('TOTAL'.padEnd(26) + String(tE).padStart(9) + String(tA).padStart(9) +
        String(tC).padStart(9) + String(tB).padStart(9) + String(tU).padStart(9));
    if (tE) {
        console.log('\n   abertura: ' + (100 * tA / tE).toFixed(1) + '%   clique: ' + (100 * tC / tE).toFixed(1) +
            '%   bounce: ' + (100 * tB / tE).toFixed(1) + '%   desinscrição: ' + (100 * tU / tE).toFixed(2) + '%');
    }
    fs.writeFileSync(path.join(DEST, '_index.json'), JSON.stringify(meta, null, 2), 'utf8');
    console.log('\n   ' + Object.keys(meta).length + ' templates salvos em backend/email-templates-ac/');
    if (primeiroErro) console.log('\n   primeiro erro da API: ' + primeiroErro);
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
