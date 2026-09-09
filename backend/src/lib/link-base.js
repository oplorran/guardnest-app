'use strict';
/**
 * Base pública dos links que saem dentro de e-mail.
 *
 * Por que isso é um módulo e não uma constante por arquivo: `TRACKING_BASE_URL`
 * já existia, mas cada rota de blast tinha a sua própria cópia do default e três
 * delas cravavam o host sem ler a env. Trocar o domínio exigia achar seis
 * lugares, e em 05/09 isso custou caro — `go.zappdetect.com` entrou na Spamhaus
 * DBL como phishing (127.0.1.4) e na SURBL, os bloqueios por reputação saltaram
 * de ~10/dia pra 806 e viraram 85% de todo o bounce. Como o filtro lê as URLs do
 * corpo contra a DBL antes de julgar remetente, o link derrubava junto o
 * marketing e o e-mail de acesso de quem já tinha pagado.
 *
 * Uma função, um lugar pra girar o domínio quando o próximo for listado.
 */

const HOST_LEGADO = 'https://go.zappdetect.com';

// Fallback de quando a env não está setada. Não pode ser o HOST_LEGADO: a
// consulta de 09/09 na DBL devolve 127.0.1.4 (phishing) pro domínio RAIZ
// `zappdetect.com`, então `go.` e `app.` estão listados junto e cair nele por
// ausência de env é bloquear o disparo inteiro em silêncio.
const HOST_LIMPO = 'https://tryfidelo.com';

// O que não pode sair dentro de e-mail em nenhuma hipótese. Um default melhor
// não bastava: `AVATAR_BASE_URL`, `PUBLIC_BASE_URL` e afins podem estar setadas
// em produção com o domínio listado, e aí o fallback nunca era alcançado.
//
// Consulta na DBL em 09/09: `zappdetect.com` devolve 127.0.1.4 (phishing) e os
// outros quatro 127.0.1.2 (spam). Todos no domínio raiz, então nenhum
// subdomínio escapa — inclusive `stalker.xaimonitor.com`, que servia o console.
const DOMINIOS_QUEIMADOS = [
    'zappdetect.com',
    'xaimonitor.com',
    'xaistalkers.com',
    'agenciagram.com',
    'myperfil.com',
];

function estaQueimado(url) {
    let host;
    try { host = new URL(url).host.toLowerCase(); } catch (_) { return false; }
    return DOMINIOS_QUEIMADOS.some(d => host === d || host.endsWith(`.${d}`));
}

/** Base sem barra no fim, pra concatenar caminho direto. */
function baseLinks() {
    const v = String(process.env.TRACKING_BASE_URL || '').trim().replace(/\/+$/, '');
    return (!v || estaQueimado(v)) ? HOST_LIMPO : v;
}

/**
 * Base pra link de e-mail a partir de uma env específica: honra o valor, menos
 * quando ele aponta pra domínio listado — daí volta pro de e-mail.
 */
function baseSegura(candidato) {
    const v = String(candidato || '').trim().replace(/\/+$/, '');
    return (!v || estaQueimado(v)) ? baseLinks() : v;
}

module.exports = { baseLinks, baseSegura, estaQueimado, HOST_LEGADO };
