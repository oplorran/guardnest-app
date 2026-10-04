'use strict';

/**
 * Correção CONSERVADORA de typo em e-mail, só pra provedores grandes e erros
 * universalmente indeliveráveis (ex.: gmail.co, gmail.con, gmial.com, yaho.com).
 *
 * Objetivo: recuperar comprador que pagou mas digitou o e-mail errado no
 * checkout — o acesso nunca chega nesse endereço. Corrigir só o que é 100%
 * seguro (domínio conhecido, parte local intacta); na dúvida, NÃO mexe (retorna
 * o original) pra nunca mandar o acesso pra outra pessoa.
 */

// Domínios canônicos + erros comuns que mapeiam pra eles. Só os grandes.
const DOMAIN_FIX = {
    'gmail.com': ['gmai.com', 'gmial.com', 'gmil.com', 'gmall.com', 'gmaill.com', 'gnail.com', 'gmayl.com', 'gmaii.com', 'gemail.com', 'gmael.com', 'gmal.com', 'gmali.com', 'gamil.com', 'gmsil.com', 'gmaik.com', 'gmaul.com', ' gmail.com', 'gmail.co', 'gmail.con', 'gmail.cim', 'gmail.vom', 'gmail.comm', 'gmail.cm', 'gmail.om', 'gmail.cpm', 'gmail.ccom', 'gmail.cog', 'gmail.col', 'gmail.cin'],
    'hotmail.com': ['hotmial.com', 'hotmai.com', 'hotmil.com', 'hotnail.com', 'hormail.com', 'hotmaill.com', 'hotmail.co', 'hotmail.con', 'hotmail.comm', 'hotmail.cm', 'hotmail.om', 'hotm0ail.com'],
    'yahoo.com': ['yaho.com', 'yahooo.com', 'yhoo.com', 'yahou.com', 'yahoo.co', 'yahoo.con', 'yahoo.comm', 'yahoo.cm', 'yahoo.om', 'yaoo.com', 'ymail.co'],
    'outlook.com': ['outlok.com', 'outloo.com', 'outlook.co', 'outlook.con', 'outlook.comm', 'outlok.co', 'outook.com', 'outlookk.com'],
    'icloud.com': ['iclod.com', 'icloud.co', 'icloud.con', 'icoud.com', 'iclould.com', 'icloud.comm'],
    'live.com': ['live.co', 'live.con', 'live.comm'],
    'aol.com': ['aol.co', 'aol.con', 'aol.comm'],
    'proton.me': ['proton.m', 'protonmail.co'],
};

// TLDs errados genéricos (quando o domínio não é dos grandes acima, ainda dá
// pra corrigir só o final .com quebrado — é seguro porque não muda o domínio).
const TLD_FIX = [
    [/\.con$/i, '.com'], [/\.comm$/i, '.com'], [/\.cim$/i, '.com'],
    [/\.vom$/i, '.com'], [/\.ccom$/i, '.com'], [/\.cpm$/i, '.com'],
    [/\.co$/i, '.com'], // .co -> .com só aplicado via DOMAIN_FIX (p/ gmail/yahoo/etc); aqui genérico é arriscado
];

const DOMAIN_LOOKUP = {};
for (const [good, bads] of Object.entries(DOMAIN_FIX)) {
    for (const b of bads) DOMAIN_LOOKUP[b.trim().toLowerCase()] = good;
}

/**
 * Retorna o e-mail corrigido, ou o mesmo e-mail se não houver correção segura.
 */
function fixEmailTypo(email) {
    const raw = String(email || '').trim().toLowerCase();
    const at = raw.lastIndexOf('@');
    if (at < 1) return email; // sem @ válido: não mexe
    const local = raw.slice(0, at);
    let domain = raw.slice(at + 1);
    if (!local || !domain) return email;

    // 1) Domínio inteiro é um typo conhecido de provedor grande → corrige.
    if (DOMAIN_LOOKUP[domain]) {
        return `${local}@${DOMAIN_LOOKUP[domain]}`;
    }

    // 2) Só o TLD está obviamente quebrado (.con/.comm/.cim/.vom/.ccom/.cpm).
    //    NÃO aplica .co->.com genérico (há domínios .co legítimos).
    for (const [re, rep] of TLD_FIX) {
        if (re.source === '\\.co$') continue; // .co genérico é arriscado; só via DOMAIN_FIX
        if (re.test(domain)) {
            return `${local}@${domain.replace(re, rep)}`;
        }
    }

    return email; // nada seguro a corrigir
}

/** true se fixEmailTypo mudaria o endereço. */
function hasTypo(email) {
    const f = fixEmailTypo(email);
    return !!f && f.toLowerCase() !== String(email || '').trim().toLowerCase();
}

module.exports = { fixEmailTypo, hasTypo };
