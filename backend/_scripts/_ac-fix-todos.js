'use strict';
// Conserta os 24 templates do AC: troca o host morto do Railway pelo que está
// vivo, no link de clique E no pixel de abertura. Nada mais muda — nem copy,
// nem assunto, nem remetente. Backup dos originais em email-templates-ac/.
// Roda seco por padrão; só aplica com --aplicar.
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env.ac.local') });

const BASE = process.env.AC_API_URL, KEY = process.env.AC_API_KEY;
const MORTO = 'zapspy-funnel-production.up.railway.app';
const VIVO = 'go.zappdetect.com';
const APLICAR = process.argv.includes('--aplicar');

const MSGS = [];
{
    let mid = 256;
    for (const c of ['checkout_abandon', 'sale_cancelled', 'funnel_abandon'])
        for (const l of ['en', 'es']) for (let n = 1; n <= 4; n++)
            MSGS.push({ chave: `${c}_${l}_${n}`, id: mid++ });
}

async function ac(action, params = {}, body = null) {
    const u = new URL(BASE.replace(/\/+$/, '') + '/admin/api.php');
    u.searchParams.set('api_action', action);
    u.searchParams.set('api_key', KEY);
    u.searchParams.set('api_output', 'json');
    if (!body) for (const [k, v] of Object.entries(params)) u.searchParams.set(k, String(v));
    const r = await fetch(u, body
        ? { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams(body), signal: AbortSignal.timeout(30000) }
        : { signal: AbortSignal.timeout(30000) });
    const t = await r.text();
    try { return JSON.parse(t); } catch (_) { return { _raw: t.slice(0, 200) }; }
}

const conta = (s) => (String(s).match(new RegExp(MORTO.replace(/\./g, '\\.'), 'gi')) || []).length;

(async () => {
    console.log('\n' + (APLICAR ? '>>> APLICANDO <<<' : '>>> MODO SECO (use --aplicar) <<<'));
    console.log('\n' + 'template'.padEnd(26) + 'antes'.padStart(7) + 'depois'.padStart(8) + '   resultado');
    console.log('─'.repeat(74));
    let totalAntes = 0, corrigidos = 0, falhas = 0;

    for (const m of MSGS) {
        const v = await ac('message_view', { id: m.id });
        const html = v?.html || '';
        const n = conta(html);
        totalAntes += n;
        if (!n) { console.log(m.chave.padEnd(26) + '0'.padStart(7) + '-'.padStart(8) + '   ja estava ok'); continue; }
        if (!APLICAR) { console.log(m.chave.padEnd(26) + String(n).padStart(7) + '0'.padStart(8) + '   (seco)'); continue; }

        const lista = String(v.listslist || '').split(',')[0].trim();
        if (!lista) { console.log(m.chave.padEnd(26) + String(n).padStart(7) + '?'.padStart(8) + '   SEM LISTA — pulado'); falhas++; continue; }

        const corpo = {
            id: String(m.id),
            html: html.split(MORTO).join(VIVO),
            subject: v.subject || '',
            fromname: v.fromname || '',
            fromemail: v.fromemail || '',
            reply2: v.reply2 || '',
            format: v.format || 'html',
            charset: v.charset || 'utf-8',
            encoding: v.encoding || 'quoted-printable',
        };
        corpo[`p[${lista}]`] = lista;
        const res = await ac('message_edit', {}, corpo);

        const v2 = await ac('message_view', { id: m.id });
        const n2 = conta(v2?.html || '');
        const ok = n2 === 0 && (v2?.html || '').length > 500;
        if (ok) corrigidos++; else falhas++;
        console.log(m.chave.padEnd(26) + String(n).padStart(7) + String(n2).padStart(8) +
            '   ' + (ok ? 'corrigido' : 'FALHOU: ' + String(res.result_message || '').slice(0, 40)));
        await new Promise((r) => setTimeout(r, 350));
    }

    console.log('─'.repeat(74));
    console.log('   links mortos encontrados: ' + totalAntes +
        (APLICAR ? ('   corrigidos: ' + corrigidos + '   falhas: ' + falhas) : ''));
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
