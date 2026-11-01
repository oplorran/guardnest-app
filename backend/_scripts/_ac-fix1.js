'use strict';
// TESTE em UM template só: troca o host morto do Railway pelo que está vivo.
// Lê, mostra o diff, grava e relê pra confirmar. Backup já existe em
// email-templates-ac/. Nada de conteúdo muda além do domínio do redirecionador.
const fs = require('fs');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env.ac.local') });

const BASE = process.env.AC_API_URL;
const KEY = process.env.AC_API_KEY;
const MORTO = 'zapspy-funnel-production.up.railway.app';
const VIVO = 'go.zappdetect.com';
const ALVO = { chave: 'checkout_abandon_es_4', messageId: 263 }; // menor volume

async function ac(action, params = {}, body = null) {
    const u = new URL(BASE.replace(/\/+$/, '') + '/admin/api.php');
    u.searchParams.set('api_action', action);
    u.searchParams.set('api_key', KEY);
    u.searchParams.set('api_output', 'json');
    if (!body) for (const [k, v] of Object.entries(params)) u.searchParams.set(k, String(v));
    const r = await fetch(u, body
        ? { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body), signal: AbortSignal.timeout(30000) }
        : { signal: AbortSignal.timeout(30000) });
    const t = await r.text();
    try { return JSON.parse(t); } catch (_) { return { _raw: t.slice(0, 300), _status: r.status }; }
}

(async () => {
    const antes = await ac('message_view', { id: ALVO.messageId });
    const html = antes?.html || antes?.message || '';
    const ocorrencias = (html.match(new RegExp(MORTO, 'gi')) || []).length;
    console.log('\n— ' + ALVO.chave + ' (message ' + ALVO.messageId + ')');
    console.log('   assunto: ' + (antes?.subject || '(sem assunto)'));
    console.log('   tamanho: ' + html.length + ' bytes');
    console.log('   ocorrências do host morto: ' + ocorrencias);
    if (!ocorrencias) { console.log('   nada a corrigir aqui.'); return; }

    const novo = html.split(MORTO).join(VIVO);
    console.log('   depois da troca, ocorrências restantes: ' +
        (novo.match(new RegExp(MORTO, 'gi')) || []).length);
    console.log('   diferença de tamanho: ' + (novo.length - html.length) + ' bytes (só o domínio)');

    if (process.argv[2] !== '--aplicar') {
        console.log('\n   MODO SECO. Para aplicar de verdade: node _scripts/_ac-fix1.js --aplicar');
        return;
    }
    const res = await ac('message_edit', {}, {
        id: String(ALVO.messageId),
        html: novo,
        subject: antes.subject || '',
        fromname: antes.fromname || '',
        fromemail: antes.fromemail || '',
        reply2: antes.reply2 || '',
        format: antes.format || 'mime',
        p: antes.p ? Object.keys(antes.p)[0] : undefined,
    });
    console.log('\n   resposta do AC: ' + (res.result_message || JSON.stringify(res).slice(0, 200)));

    const depois = await ac('message_view', { id: ALVO.messageId });
    const h2 = depois?.html || depois?.message || '';
    console.log('   relendo: ' + (h2.match(new RegExp(MORTO, 'gi')) || []).length + ' ocorrências do host morto restantes');
    console.log('   tamanho agora: ' + h2.length + ' bytes');
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
