'use strict';

/**
 * Injeta a leitura do gateway escolhido no painel nos `cta-unified.html` do
 * funil de WhatsApp (idiomas + variantes light).
 *
 * A página já sabe ir de PerfectPay (código do plano) ou Paggins (sentinela
 * 'PAGGINS'). O que faltava era a ESCOLHA vir do painel, e um idioma sem link
 * Paggins poder usar Paggins sem editar HTML.
 *
 * O bloco: pergunta o gateway ao backend, usa o link cadastrado no painel
 * quando houver e cai no comportamento antigo se o backend não responder.
 * A função do clique passa a ser `async` (só para poder esperar o fetch).
 *
 * Detecta as duas variantes de montagem da URL (com e sem sentinela PAGGINS) e
 * só age onde reconhece o trecho — nunca em arquivo fora do padrão.
 */

const fs = require('fs');
const path = require('path');

const RAIZ = path.join(__dirname, '..', 'perfectpay');
const IDIOMAS = ['ingles', 'espanhol', 'espanhol-iso', 'portugues', 'portugues-iso', 'frances', 'italiano', 'alemao'];

function bloco(idioma) {
    return `            // ── Gateway pelo painel admin ─────────────────────────────────────────
            // A escolha é do produtor, por funil/idioma, e vence o default. Sem
            // escolha salva (ou backend fora), mantém o comportamento antigo.
            const GATEWAY_PRODUTOR = await (async function () {
                try {
                    const api = window.ZAPSPY_API_URL || location.origin;
                    const r = await fetch(api + '/api/checkout/gateway?funil=whatsapp&idioma=${idioma}');
                    const d = await r.json();
                    return d && d.ok ? d : null;
                } catch (e) { return null; }
            })();
            const GATEWAY_FORCADO = GATEWAY_PRODUTOR && GATEWAY_PRODUTOR.gateway;
            const URL_FORCADA = (GATEWAY_PRODUTOR && GATEWAY_PRODUTOR.url) || '';
            const PAGGINS_PADRAO = 'https://paggins.com/checkout/d62ab072-3216-411d-b067-3cd3dd301078';
`;
}

function novoComSentinela() {
    return `            // Build checkout URL with user data. O gateway do painel vence; a URL
            // cadastrada no painel vence a do código (idioma pode não ter link).
            let checkoutUrl;
            if (GATEWAY_FORCADO === 'paggins') {
                checkoutUrl = URL_FORCADA || PAGGINS_PADRAO;
            } else if (GATEWAY_FORCADO === 'perfectpay') {
                checkoutUrl = URL_FORCADA || ('https://go.centerpag.com/' + (window.ppCheckoutCode || currentCheckoutCode));
            } else {
                checkoutUrl = (currentCheckoutCode === 'PAGGINS')
                    ? (URL_FORCADA || PAGGINS_PADRAO)
                    : 'https://go.centerpag.com/' + currentCheckoutCode;
            }`;
}

function novoSimples() {
    return `            // Build checkout URL with user data. O gateway do painel vence; a URL
            // cadastrada no painel vence a do código (idioma pode não ter link).
            let checkoutUrl;
            if (GATEWAY_FORCADO === 'paggins') {
                checkoutUrl = URL_FORCADA || PAGGINS_PADRAO;
            } else if (GATEWAY_FORCADO === 'perfectpay') {
                checkoutUrl = URL_FORCADA || ('https://go.centerpag.com/' + (window.ppCheckoutCode || currentCheckoutCode));
            } else {
                checkoutUrl = 'https://go.centerpag.com/' + currentCheckoutCode;
            }`;
}

const VARIANTES = [
    {
        alvo: `            // Build checkout URL with user data
            let checkoutUrl = (currentCheckoutCode === 'PAGGINS')
                ? 'https://paggins.com/checkout/d62ab072-3216-411d-b067-3cd3dd301078'
                : 'https://go.centerpag.com/' + currentCheckoutCode;`,
        novo: novoComSentinela,
    },
    {
        alvo: `            // Build checkout URL with user data
            let checkoutUrl = 'https://go.centerpag.com/' + currentCheckoutCode;`,
        novo: novoSimples,
    },
    {
        // Variante Monetizze (pt light): host diferente do CenterPag.
        alvo: `            // Build checkout URL with user data (Monetizze)
            let checkoutUrl = 'https://pay.monetizze.com.br/' + currentCheckoutCode;`,
        novo: () => novoSimples().replace(
            "checkoutUrl = 'https://go.centerpag.com/' + currentCheckoutCode;",
            "checkoutUrl = 'https://pay.monetizze.com.br/' + currentCheckoutCode;"
        ),
    },
    {
        // Variante com ?upsell=true embutido (pt-iso).
        alvo: `            // Build checkout URL with user data
            let checkoutUrl = 'https://go.centerpag.com/' + currentCheckoutCode + '?upsell=true';`,
        novo: () => novoSimples()
            .replace(
                "checkoutUrl = URL_FORCADA || ('https://go.centerpag.com/' + (window.ppCheckoutCode || currentCheckoutCode));",
                "checkoutUrl = URL_FORCADA || ('https://go.centerpag.com/' + (window.ppCheckoutCode || currentCheckoutCode) + '?upsell=true');"
            )
            .replace(
                "checkoutUrl = 'https://go.centerpag.com/' + currentCheckoutCode;",
                "checkoutUrl = 'https://go.centerpag.com/' + currentCheckoutCode + '?upsell=true';"
            ),
    },
];

const arquivos = [];
for (const idioma of IDIOMAS) {
    const base = path.join(RAIZ, idioma);
    if (!fs.existsSync(base)) continue;
    arquivos.push(path.join(base, 'cta-unified.html'));
    arquivos.push(path.join(base, 'light', 'cta-unified.html'));
}

let trocados = 0;
for (const arq of arquivos) {
    if (!fs.existsSync(arq)) continue;
    const rel = path.relative(RAIZ, arq);
    let txt = fs.readFileSync(arq, 'utf8');
    if (txt.includes('GATEWAY_FORCADO')) { console.log('  já tem:', rel); continue; }

    const idioma = path.basename(path.dirname(arq)) === 'light'
        ? path.basename(path.dirname(path.dirname(arq)))
        : path.basename(path.dirname(arq));

    // Variante Monetizze (host diferente) fica para a próxima linha: o alvo do
    // CenterPag é prefixo do da Monetizze, então procura o mais específico antes.
    const v = VARIANTES.find((x) => txt.includes(x.alvo) || txt.includes(x.alvo.replace(/\n/g, '\r\n')));
    if (!v) { console.log('  pulado (trecho nao encontrado):', rel); continue; }
    // Arquivo em CRLF: os alvos foram escritos com \n.
    const crlf = txt.includes('\r\n');
    const alvo = crlf ? v.alvo.replace(/\n/g, '\r\n') : v.alvo;
    const novo = crlf ? v.novo().replace(/\n/g, '\r\n') : v.novo();
    const blocoTxt = crlf ? bloco(idioma).replace(/\n/g, '\r\n') : bloco(idioma);

    // A função do clique precisa virar async (para o await do gateway).
    const alvoAsync = 'function proceedToCheckout() {';
    if (txt.includes(alvoAsync)) {
        txt = txt.replace(alvoAsync, 'async function proceedToCheckout() {');
    } else {
        console.log('  pulado (sem proceedToCheckout):', rel);
        continue;
    }

    // Insere o bloco antes da montagem e troca a montagem.
    txt = txt.replace(alvo, blocoTxt + (crlf ? '\r\n' : '\n') + novo);

    fs.writeFileSync(arq, txt);
    trocados++;
    console.log('  ok:', rel);
}

console.log('arquivos atualizados:', trocados);
