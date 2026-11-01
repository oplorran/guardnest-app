'use strict';
// Confere que a edição só trocou o domínio: compara com o backup local
// (tamanho esperado = original - 44 bytes por ocorrência) e testa se o CTA
// agora leva mesmo à página de venda.
const fs = require('fs');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env.ac.local') });
const BASE = process.env.AC_API_URL, KEY = process.env.AC_API_KEY;
const DIR = path.join(__dirname, '..', 'email-templates-ac');
const MORTO = 'zapspy-funnel-production.up.railway.app', VIVO = 'go.zappdetect.com';

async function ac(action, params = {}) {
    const u = new URL(BASE.replace(/\/+$/, '') + '/admin/api.php');
    u.searchParams.set('api_action', action); u.searchParams.set('api_key', KEY);
    u.searchParams.set('api_output', 'json');
    for (const [k, v] of Object.entries(params)) u.searchParams.set(k, String(v));
    return (await fetch(u, { signal: AbortSignal.timeout(25000) })).json();
}

(async () => {
    const idx = JSON.parse(fs.readFileSync(path.join(DIR, '_index.json'), 'utf8'));
    console.log('\n— integridade (comparando com o backup local)');
    let ok = 0, ruim = 0;
    for (const [chave, meta] of Object.entries(idx)) {
        const orig = fs.readFileSync(path.join(DIR, chave + '.html'), 'utf8');
        const esperado = orig.split(MORTO).join(VIVO);
        const v = await ac('message_view', { id: meta.messageId });
        const atual = v?.html || '';
        const igual = atual === esperado;
        const assuntoOk = (v?.subject || '') === (meta.subject || '');
        if (igual && assuntoOk) { ok++; } else {
            ruim++;
            console.log('   DIVERGE ' + chave + '  html_igual=' + igual + ' assunto_igual=' + assuntoOk +
                ' (' + atual.length + ' vs ' + esperado.length + ' bytes)');
        }
        await new Promise((r) => setTimeout(r, 150));
    }
    console.log('   ' + ok + ' idênticos ao original (só o domínio trocado), ' + ruim + ' divergentes');

    console.log('\n— o CTA leva à página de venda agora?');
    const v = await ac('message_view', { id: 256 });
    const m = (v.html || '').match(/href=["'](https:\/\/go\.zappdetect\.com\/t\/click[^"']+)/i);
    if (!m) { console.log('   nao achei o link de clique'); return; }
    const url = m[1].replace(/%EMAIL%/g, 'teste%40exemplo.com').replace(/&amp;/g, '&');
    const r = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(15000) });
    console.log('   HTTP ' + r.status + ' -> ' + String(r.headers.get('location')).slice(0, 80));
    if (r.status === 302) {
        const f = await fetch(r.headers.get('location'), { redirect: 'follow', signal: AbortSignal.timeout(20000) });
        console.log('   destino final: HTTP ' + f.status);
    }
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
