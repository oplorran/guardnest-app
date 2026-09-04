'use strict';

/**
 * Nomes de evento do funil: dois rastreadores vivos na MESMA página.
 *
 * O QUE RODA EM PRODUÇÃO (baixado do ar em 4/set, não deduzido do repo).
 * A página viva é `perfectpay/{idioma}/light/phone.html` e ela carrega cinco
 * scripts de rastreamento. Só DOIS escrevem em `funnel_events`:
 *   - `{idioma}/js/funnel-tracking.js`  → POST `/api/track`   (vocabulário ANTIGO)
 *   - `/shared/js/funnel-tracker.js?v=2`→ POST `/api/t/event` (vocabulário CANÔNICO)
 * Os outros três (`shared/js/vsl-tracking.js`, `{idioma}/js/tracking.js`,
 * `{idioma}/js/tracking-utils.js`) não têm endpoint de funil — são pixel/util.
 * Os arquivos `backend/public/js/funnel-tracker.js` e `funnel-tracker 2.js` NÃO
 * são referenciados por página nenhuma: são cópias mortas, não use pra deduzir
 * o que roda.
 *
 * ============ A ARMADILHA (leia antes de mexer aqui) ============
 * Os dois rastreadores usam chaves de storage DIFERENTES pro id do visitante:
 *   funnel-tracking.js     → localStorage['funnelVisitorId']
 *   shared/funnel-tracker  → localStorage['zap_visitor_id']
 * Logo a MESMA pessoa entra no banco com DOIS `visitor_id`. Medido por
 * ip+user_agent em 2 dias: 7.930 pessoas no vocabulário antigo, 7.827 no novo,
 * 7.815 são as mesmas (99,8%) e 7.815 dessas têm id diferente — só 1 repetiu id.
 * Portanto somar os dois nomes NÃO é sempre corrigir subcontagem: em parte dos
 * eventos é DOBRAR a mesma gente.
 *
 * O que decide é QUEM dispara o evento (medido, ip+user_agent, 14 dias):
 *
 *  - PAGE VIEW: os dois rastreadores têm `autoTrack()` no load, então os dois
 *    disparam na mesma visita. Somar dobra. Contamos só o canônico.
 *      page_view_phone     22.697  x  phone_view      22.191  →  22.169 iguais
 *      page_view_cta        8.575  x  cta_view         8.463  →   8.441 iguais
 *      page_view_conversas  9.111  x  conversas_view   8.997  →   8.974 iguais
 *
 *  - AÇÃO (submit/select/click): dispara pelo handler inline da variante de
 *    página, e só um dos dois roda. As populações são disjuntas, somar recupera
 *    gente que o painel não via.
 *      checkout_clicked  306  x  checkout_click  2.085  →     13 iguais
 *      email_captured    687  x  email_submit    5.922  →      2 iguais
 *      phone_submitted 1.308  x  phone_submit    9.706  →    166 iguais
 *      gender_selected     8  x  gender_select  11.711  →      0 iguais
 *      TIER_SELECTED     323  x  plan_select     2.239  →     16 iguais
 *
 * O QUE ISSO CONSERTA: `checkoutAbandoned` é `max(0, cliques − tentativas de
 * pagamento)`; contando só `checkout_clicked` (306) contra as tentativas reais,
 * o resultado dava **zero sempre**, e o card parecia não carregar quando na
 * verdade media errado.
 *
 * O QUE ISSO **NÃO** CONSERTA — não confie em número de funil sem ler:
 *   1. `funnel_events` só tem o funil do **WhatsApp**. Insta, Tinder e Snap
 *      gravam captura em `/api/insta/step`, `/api/tinder/step`, `/api/snap/step`
 *      → tabelas próprias. Só os UPSELLS deles caem aqui. Em 7 dias: `leads`
 *      6.241 contra `insta_stalker_leads` 7.880 — o funil invisível é o MAIOR.
 *      A página `/report-en/` carrega só `pixel-loader.js`: nada de funnel_events.
 *   2. Os dois vocabulários preenchem colunas COMPLEMENTARES. O antigo enche
 *      `page`, `target_phone`, `target_gender` e deixa `funnel`/`page_url`/
 *      `utm_source` vazios; o canônico faz o inverso. Qualquer filtro por
 *      `funnel` descarta o vocabulário antigo, e por `page` descarta o novo.
 *   3. `metadata->>'funnelSource'` falta em `checkout_click`. Filtro de origem
 *      por 'affiliate'/'perfectpay' derruba o vocabulário novo inteiro, e por
 *      'main' engole todo nulo como se fosse main.
 *   4. `session_id` está 100% vazio nos dois. Não dá pra sessionizar.
 */

/**
 * Aliases SEGUROS de somar: populações disjuntas (medido acima).
 * velho -> canônico
 */
const ALIASES_ACAO = {
    email_captured: 'email_submit',
    gender_selected: 'gender_select',
    phone_submitted: 'phone_submit',
    checkout_clicked: 'checkout_click',
    TIER_SELECTED: 'plan_select',
};

/**
 * Duplicatas de PAGE VIEW: mesma pessoa, dois ids. NUNCA somar — só contar o
 * canônico e descartar o antigo. Os três últimos estão com ZERO evento em 14
 * dias; ficam listados pra que, se alguém reativar o rastreador antigo, eles já
 * entrem descartados em vez de dobrar o funil silenciosamente.
 */
const DUPLICATAS_PAGEVIEW = {
    page_view_phone: 'phone_view',
    page_view_cta: 'cta_view',
    page_view_conversas: 'conversas_view',
    page_view_dashboard: 'dashboard_view',
    page_view_cadastro: 'landing_view',
    page_view_landing: 'landing_view',
    page_view_chat: 'chat_view',
};

// Mapa completo velho->canônico, só pra quem precisa saber a correspondência.
// NÃO use isso pra montar SQL de contagem: use as funções abaixo.
const ALIASES = { ...ALIASES_ACAO, ...DUPLICATAS_PAGEVIEW };

const NOMES_DUPLICADOS = Object.keys(DUPLICATAS_PAGEVIEW);

function col(prefixo) {
    return prefixo ? `${prefixo}.event` : 'event';
}

/**
 * Expressão SQL que traduz `event` para o id canônico, mas SOMENTE nos aliases
 * de ação. Os page views antigos ficam com o nome próprio pra não se fundirem
 * com o canônico — combine com `excluirDuplicatas()` no WHERE pra descartá-los.
 */
function eventoCanonicoSQL(prefixo = '') {
    const c = col(prefixo);
    const linhas = Object.entries(ALIASES_ACAO)
        .map(([velho, novo]) => `    WHEN '${velho}' THEN '${novo}'`)
        .join('\n');
    return `CASE ${c}\n${linhas}\n    ELSE ${c} END`;
}

/**
 * Predicado pra jogar fora os page views do rastreador antigo, que são a mesma
 * visita já contada pelo canônico. Use em toda query de funil que agregue por
 * evento, senão o passo aparece com o dobro de gente.
 */
function excluirDuplicatas(prefixo = '') {
    const lista = NOMES_DUPLICADOS.map((n) => `'${n}'`).join(', ');
    return `${col(prefixo)} NOT IN (${lista})`;
}

/**
 * Todos os nomes que devem ser contados como este evento canônico.
 * Ação  -> canônico + legados (populações disjuntas, soma recupera gente).
 * Page view -> só o canônico (o legado é a mesma pessoa com outro id).
 */
function nomesDe(canonico) {
    if (Object.values(DUPLICATAS_PAGEVIEW).includes(canonico)) return [canonico];
    const velhos = Object.entries(ALIASES_ACAO)
        .filter(([, novo]) => novo === canonico)
        .map(([velho]) => velho);
    return [canonico, ...velhos];
}

/**
 * Predicado SQL pra contar um evento canônico sem subcontar nem dobrar.
 * Ex.: eventoIgual('checkout_click')       -> event IN ('checkout_click','checkout_clicked')
 *      eventoIgual('phone_view')           -> event = 'phone_view'   (page view: não soma)
 *      eventoIgual('email_submit', 'fe')   -> fe.event IN (...)
 */
function eventoIgual(canonico, prefixo = '') {
    const c = col(prefixo);
    const nomes = nomesDe(canonico);
    if (nomes.length === 1) return `${c} = '${nomes[0]}'`;
    return `${c} IN (${nomes.map((n) => `'${n}'`).join(', ')})`;
}

module.exports = {
    ALIASES,
    ALIASES_ACAO,
    DUPLICATAS_PAGEVIEW,
    NOMES_DUPLICADOS,
    eventoCanonicoSQL,
    eventoIgual,
    excluirDuplicatas,
    nomesDe,
};
