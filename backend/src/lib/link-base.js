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

/** Base sem barra no fim, pra concatenar caminho direto. */
function baseLinks() {
    const v = String(process.env.TRACKING_BASE_URL || '').trim().replace(/\/+$/, '');
    return v || HOST_LEGADO;
}

module.exports = { baseLinks, HOST_LEGADO };
