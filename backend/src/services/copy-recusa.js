'use strict';
/**
 * Copy do primeiro e-mail de cartão recusado.
 *
 * O PROBLEMA QUE ISSO RESOLVE
 * A esteira `sale_cancelled` mandava o MESMO corpo que a `checkout_abandon` —
 * idêntico, tirando os links. Quer dizer: a pessoa preenchia o checkout,
 * tentava pagar, o cartão era negado, e recebia um e-mail com o assunto "houve
 * um problema com seu pagamento" cujo corpo dizia "seu relatório está pronto,
 * você ainda não acessou". Nenhuma palavra sobre a cobrança ter falhado, nenhum
 * aviso de que não foi cobrado nada, nenhum convite a tentar outro cartão.
 *
 * Isso importa porque é o grupo de maior intenção que existe na base: são
 * US$ 374 mil/mês em pagamentos recusados, e metade dessas pessoas volta e
 * compra por conta própria. Elas não precisam ser convencidas do produto — já
 * estavam com o cartão na mão. Precisam saber o que aconteceu e ter um caminho
 * de volta em um toque.
 *
 * POR QUE REESCREVER SÓ O #1
 * Do #2 ao #4 a sequência é escada de urgência e desconto (dados expiram, 30%,
 * 50%), e isso funciona igual pra quem teve cartão negado. O que estava
 * quebrado era o primeiro toque, o único que sai perto do momento da recusa e
 * o único que tinha a chance de explicar a recusa.
 *
 * POR QUE TRANSFORMAR O HTML EM VEZ DE ESCREVER OUTRO
 * O shell (cabeçalho, blocos de dados encontrados, rodapé, pixel de abertura e
 * os links de `/t/click` que alimentam o rastreio) já é testado e é o que dá
 * consistência visual. Reescrever do zero significaria refazer o rastreio e
 * arriscar quebrar a medição de abertura/clique. Aqui só as frases de mensagem
 * são trocadas; a estrutura fica.
 */

// Cada par é [o que a AC escreveu, o que a pessoa precisa ler]. As chaves são
// os trechos exatos do HTML exportado — se a copy na AC mudar, o replace não
// casa e o e-mail sai como estava (degrada pro comportamento antigo, não quebra).
const TROCAS = {
    en: [
        // Pré-header: é o que aparece na caixa de entrada ao lado do assunto.
        [
            'Your initial scan is complete. The data we found will be deleted in 48 hours for privacy reasons.',
            'Your card was declined, so your report is still locked. Nothing was charged — you can finish in one tap.',
        ],
        // Selo de status no topo do e-mail.
        [
            'REPORT STATUS: PENDING ACCESS',
            'PAYMENT DECLINED &#8212; REPORT ON HOLD',
        ],
        // O parágrafo que explicava a situação errada.
        [
            'The initial scan is complete, but it looks like you haven\'t accessed the full results yet.',
            'Your report is ready, but your bank declined the payment, so we could not unlock it. '
            + '<strong style="color:#00ff88;">No charge was made</strong> — your card was not billed. '
            + 'This is usually an international-purchase block, and it clears on a second try or with a different card.',
        ],
        // Botão.
        ['VIEW MY FULL REPORT NOW', 'TRY MY PAYMENT AGAIN'],
    ],
    es: [
        [
            'Tu escaneo inicial está completo. Los datos que encontramos serán eliminados en 48 horas por razones de privacidad.',
            'Tu tarjeta fue rechazada y tu informe sigue bloqueado. No se te cobró nada — puedes terminar en un toque.',
        ],
        [
            'ESTADO DEL REPORTE: ACCESO PENDIENTE',
            'PAGO RECHAZADO &#8212; REPORTE EN ESPERA',
        ],
        [
            'El escaneo inicial está completo, pero parece que aún no has accedido a los resultados completos.',
            'Tu informe está listo, pero tu banco rechazó el pago y no pudimos desbloquearlo. '
            + '<strong style="color:#00ff88;">No se realizó ningún cargo</strong> — no se cobró a tu tarjeta. '
            + 'Casi siempre es un bloqueo de compras internacionales, y se resuelve al intentar de nuevo o con otra tarjeta.',
        ],
        ['VER MI REPORTE COMPLETO AHORA', 'INTENTAR EL PAGO DE NUEVO'],
    ],
};

const ASSUNTO = {
    // O assunto antigo ("There was a problem with your ZapSpy.ai payment") já
    // falava de pagamento e por isso ficou; o que não combinava era o corpo.
    // Só encurtamos pra caber na prévia do celular e pra dizer logo a parte que
    // tira o medo da pessoa: não foi cobrado nada.
    en: 'Your card was declined — nothing was charged',
    es: 'Tu tarjeta fue rechazada — no se cobró nada',
};

/**
 * Aplica a reescrita sobre a copy exportada.
 * @returns {{subject:string, html:string}|null} null = não é caso de override,
 *          e o chamador segue com a copy original.
 */
function aplica(categoria, idioma, numero, copyOriginal) {
    if (categoria !== 'sale_cancelled' || Number(numero) !== 1) return null;
    const trocas = TROCAS[idioma];
    if (!trocas || !copyOriginal || !copyOriginal.html) return null;

    let html = copyOriginal.html;
    let trocou = 0;
    for (const [de, para] of trocas) {
        if (html.includes(de)) { html = html.split(de).join(para); trocou++; }
    }
    // Nenhum trecho casou: a copy na AC foi reescrita e estes textos não
    // existem mais. Devolver null faz o e-mail sair como está hoje, em vez de
    // sair meio traduzido pela metade.
    if (!trocou) return null;

    return { subject: ASSUNTO[idioma] || copyOriginal.subject, html, trocas: trocou, total: trocas.length };
}

module.exports = { aplica, TROCAS, ASSUNTO };
