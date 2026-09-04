'use strict';
/**
 * Traz para o repositório as copys das esteiras de abandono, que hoje moram
 * DENTRO da ActiveCampaign (messages 256–279).
 *
 * Por que: enquanto o texto mora lá, não dá para mandar esses e-mails por outro
 * provedor — e é justamente a esteira da primeira semana, que carrega 79,6% da
 * receita de e-mail. Com o HTML aqui, o envio passa a ser nosso e a AC vira
 * opcional.
 *
 * Gera `src/services/copy-esteiras.js`. Rodar de novo depois de editar um texto
 * na AC (ou editar o arquivo gerado direto, que aí a AC deixa de ser a fonte).
 *
 * Uso: RENDER_API_KEY=... node _scripts/_exporta-copys-ac.js
 */
const https = require('https');
const fs = require('fs');
const path = require('path');

const RK = process.env.RENDER_API_KEY;
const rget = (p) => new Promise((res, rej) => {
    https.get({ host: 'api.render.com', path: p, headers: { Authorization: 'Bearer ' + RK, Accept: 'application/json' } }, r => {
        let b = ''; r.on('data', d => b += d); r.on('end', () => { try { res(JSON.parse(b)); } catch (e) { rej(new Error(b.slice(0, 150))); } });
    }).on('error', rej);
});

(async () => {
    const s = await rget('/v1/services?limit=50');
    const f = (Array.isArray(s) ? s : []).map(x => x.service || x).find(x => x && x.name === 'zapspy-funnel');
    const r = await rget(`/v1/services/${f.id}/env-vars?limit=100`);
    const V = {};
    for (const x of (Array.isArray(r) ? r : [])) { const v = x.envVar || x; V[v.key] = v.value; }
    const host = V.AC_API_URL.replace(/^https?:\/\//, '').replace(/[/].*/, '');
    const ac = (p) => new Promise((res) => {
        https.get({ host, path: '/api/3/' + p, headers: { 'Api-Token': V.AC_API_KEY, Accept: 'application/json' } }, rr => {
            let b = ''; rr.on('data', d => b += d);
            rr.on('end', () => { try { res(JSON.parse(b)); } catch (e) { res({}); } });
        }).on('error', () => res({}));
    });

    const { CAMPAIGN_MAP } = require('../src/services/email-dispatch');
    const mapa = CAMPAIGN_MAP || {};
    const chaves = Object.keys(mapa);
    if (!chaves.length) { console.error('CAMPAIGN_MAP vazio — o email-dispatch exporta ele?'); process.exit(1); }

    console.log(`exportando ${chaves.length} copys da AC…\n`);
    const out = {};
    const placeholders = new Set();
    for (const k of chaves) {
        const id = mapa[k].messageId;
        const j = await ac('messages/' + id);
        const m = j.message;
        if (!m || !m.html) { console.log(`   ${k.padEnd(26)} msg ${id}: SEM HTML — pulando`); continue; }
        out[k] = {
            messageId: id,
            subject: m.subject || '',
            preheader: m.preheader || '',
            fromName: m.fromname || '',
            fromEmail: m.fromemail || '',
            html: m.html,
        };
        for (const p of (m.html.match(/%[A-Z_]+%/g) || [])) placeholders.add(p);
        for (const p of (String(m.subject || '').match(/%[A-Z_]+%/g) || [])) placeholders.add(p);
        console.log(`   ${k.padEnd(26)} msg ${id}  ${String(m.html.length).padStart(6)} chars  "${String(m.subject).slice(0, 44)}"`);
    }

    console.log(`\nplaceholders encontrados: ${[...placeholders].join(', ') || '(nenhum)'}`);

    const destino = path.join(__dirname, '..', 'src', 'services', 'copy-esteiras.js');
    const head = `'use strict';
/**
 * GERADO por _scripts/_exporta-copys-ac.js — copys das esteiras de abandono.
 *
 * Este texto morava dentro da ActiveCampaign (messages ${Math.min(...Object.values(out).map(o => o.messageId))}–${Math.max(...Object.values(out).map(o => o.messageId))}).
 * Trazer pra cá é o que permite mandar a esteira por qualquer provedor: enquanto
 * a copy mora no painel da AC, o envio fica preso nela.
 *
 * Placeholders em uso: ${[...placeholders].join(', ') || '(nenhum)'}
 * Quem substitui: \`aplicaPlaceholders()\` no fim deste arquivo.
 *
 * Editar aqui passa a valer mais que a AC. Rodar o script de novo sobrescreve.
 */

const COPY = ${JSON.stringify(out, null, 2)};

// %UNSUBSCRIBELINK% é da ActiveCampaign: quem trocava pela URL real era ela.
// Mandando por outro provedor, ninguém troca — e apagar o placeholder deixaria
// o e-mail SEM descadastro, o que quebra a exigência de remetente em massa do
// Gmail/Yahoo e derruba a entrega de todo o domínio. Aqui ele vira a nossa URL
// assinada, que grava em \`resend_suppressions\` — a mesma tabela que o
// \`resend-blast\` consulta antes de cada envio, então o opt-out vale pra
// qualquer disparo nosso.
//
// A AC também troca %FIRSTNAME% pelo primeiro nome e deixa vazio quando não
// sabe; reproduzimos isso pra não vazar código cru no e-mail do cliente.
function aplicaPlaceholders(texto, dados = {}) {
    const nome = String(dados.nome || dados.name || '').trim().split(/\\s+/)[0] || '';
    const email = String(dados.email || '');
    let unsub = dados.unsubUrl || '';
    if (!unsub && email) {
        try { unsub = require('../routes/tinder-spy').unsubUrl(email); } catch (_) { unsub = ''; }
    }
    return String(texto || '')
        .replace(/%UNSUBSCRIBELINK%/g, unsub)
        .replace(/%FIRSTNAME%/g, nome)
        .replace(/%EMAIL%/g, email)
        .replace(/%[A-Z_]+%/g, '');
}

function pega(categoria, idioma, numero) {
    const base = COPY[\`\${categoria}_\${idioma}_\${numero}\`] || null;
    if (!base) return null;
    // Copy nossa vence a da AC. Este arquivo é gerado — sem este gancho,
    // reexportar apagaria qualquer texto reescrito aqui. Ver copy-recusa.js.
    try {
        const ov = require('./copy-recusa').aplica(categoria, idioma, numero, base);
        if (ov) return { ...base, ...ov };
    } catch (_) { /* override é opcional */ }
    return base;
}

/**
 * Devolve o e-mail pronto pra entregar a um provedor: assunto e HTML com os
 * placeholders resolvidos, versão texto, e os cabeçalhos de descadastro.
 *
 * Os cabeçalhos não são detalhe: Gmail e Yahoo exigem \`List-Unsubscribe\` com
 * opt-out de 1 clique de quem manda volume, e sem eles a entrega do domínio
 * cai. A ActiveCampaign punha esses cabeçalhos sozinha — mandando por fora,
 * é aqui que eles têm que nascer.
 *
 * A versão texto existe pelo mesmo motivo: e-mail só-HTML pontua pior nos
 * filtros. Ela é derivada do HTML pra não virar um segundo texto a manter.
 */
function renderiza(categoria, idioma, numero, dados = {}) {
    const copy = pega(categoria, idioma, numero);
    if (!copy) return null;
    const html = aplicaPlaceholders(copy.html, dados);
    const email = String(dados.email || '');
    let unsub = dados.unsubUrl || '';
    if (!unsub && email) {
        try { unsub = require('../routes/tinder-spy').unsubUrl(email); } catch (_) { unsub = ''; }
    }
    // A ordem importa: tirar <style> e <head> ANTES das tags, senão o CSS
    // inteiro vira "texto". E as entidades têm que ser decodificadas, senão
    // sai \`&#128270;\` cru no corpo do e-mail — o que parece defeito pro
    // cliente e pontua mal em filtro de spam.
    const text = html
        .replace(/<(style|head|script)[\\s\\S]*?<\\/\\1>/gi, '')
        .replace(/<br\\s*\\/?>/gi, '\\n')
        .replace(/<\\/(p|div|tr|h[1-6]|li)>/gi, '\\n')
        .replace(/<[^>]+>/g, '')
        .replace(/&#x([0-9a-f]+);/gi, (_m, h) => String.fromCodePoint(parseInt(h, 16)))
        .replace(/&#(\\d+);/g, (_m, d) => String.fromCodePoint(parseInt(d, 10)))
        .replace(/&(nbsp|amp|lt|gt|quot|apos|bull|copy|reg|trade|mdash|ndash|hellip|rsquo|lsquo|rdquo|ldquo|middot|deg|times);/gi, (_m, e) => ({
            nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'",
            bull: '-', copy: '(c)', reg: '(r)', trade: '(tm)',
            mdash: '—', ndash: '–', hellip: '…',
            rsquo: '\\u2019', lsquo: '\\u2018', rdquo: '"', ldquo: '"',
            middot: '·', deg: '°', times: 'x',
        }[String(e).toLowerCase()] || _m))
        .replace(/[ \\t]{2,}/g, ' ')
        .replace(/\\n{3,}/g, '\\n\\n')
        .trim();
    return {
        subject: aplicaPlaceholders(copy.subject, dados),
        html,
        text: unsub ? \`\${text}\\n\\nUnsubscribe: \${unsub}\` : text,
        headers: unsub ? {
            'List-Unsubscribe': \`<\${unsub}>\`,
            'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
        } : undefined,
    };
}

module.exports = { COPY, pega, renderiza, aplicaPlaceholders };
`;
    fs.writeFileSync(destino, head);
    console.log(`\n${Object.keys(out).length} copys gravadas em src/services/copy-esteiras.js`);
})().catch(e => { console.error('ERRO: ' + e.message); process.exit(1); });
