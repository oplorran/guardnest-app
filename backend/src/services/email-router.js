'use strict';
/**
 * Roteador de e-mail: decide se cada disparo sai pelo Resend ou pela
 * ActiveCampaign.
 *
 * POR QUE ISSO EXISTE
 * A decisão é "centralizar tudo no Resend", mas ela não pode ser executada de
 * uma vez. Os domínios do Resend estão em aquecimento (a escada começa em 50
 * e-mails/dia e sobe um passo por dia até 10 mil), e a AC despacha ~16 mil/dia.
 * Apontar 16 mil para um domínio de 50 não migra nada: queima o domínio e
 * derruba junto o e-mail de acesso do comprador, que já sai por lá.
 *
 * Então a migração é uma função da capacidade, não uma data. Este módulo é o
 * lugar onde essa conta é feita uma vez só, em vez de cada esteira decidir por
 * conta própria (era assim antes: `DELIVERY_VIA` decidia a entrega, o
 * `credit-refusal` ia direto no Resend, o `email-dispatch` ia direto na AC, e
 * ninguém sabia o total).
 *
 * A REGRA QUE IMPORTA: QUEM COME O ORÇAMENTO PRIMEIRO
 * O orçamento diário do Resend é escasso, e gastar ele com a base fria é o pior
 * uso possível de duas formas ao mesmo tempo. A primeira é receita: a base fria
 * é 51% do volume e 12% da receita, enquanto a primeira semana do lead é 79,6%
 * da receita. A segunda é o próprio aquecimento — a rampa só sobe se a abertura
 * se mantiver alta, e lead frio abre 2,6% contra 44% do lead novo. Mandar frio
 * por domínio em aquecimento não só desperdiça a cota: travava a escada, que foi
 * exatamente o que manteve os domínios parados no dia 0 por 8 dias.
 *
 * Daí as três classes abaixo. Transacional nem entra na disputa (é 1:1,
 * disparado por ação do cliente, e sai por domínio maduro). Alta intenção tem
 * primeira mordida no orçamento de aquecimento. Frio só usa o que sobrar acima
 * da reserva — ou seja, ele é o último a migrar, por desenho, e migra sozinho
 * conforme a escada sobe.
 */

const resendBlast = require('./resend-blast');

/** Volume diário guardado para alta intenção antes de liberar frio pro Resend. */
const RESERVA_ALTA_INTENCAO = parseInt(process.env.EMAIL_ROUTER_RESERVA || '3500', 10);

/** `0` desliga o roteamento e devolve tudo pra AC (interruptor de emergência). */
const ROTEADOR_ATIVO = process.env.EMAIL_ROUTER_ENABLED !== '0';

// Transacional: um cliente agiu e espera este e-mail agora. Volume baixo
// (~130/dia somados) e é o tráfego de melhor engajamento que temos, então não
// faz sentido racionar — vai pelo Resend sempre, por domínio maduro.
const TRANSACIONAL = new Set([
    'delivery',            // e-mail de acesso pós-compra (já era Resend via DELIVERY_VIA)
    'credit_refusal',      // recusa na recarga/upsell de crédito (já era Resend)
    'support_drip',        // esteira de reembolso do CRM
    'support_reply',
]);

// Alta intenção: a primeira semana do lead e quem tentou pagar. É aqui que está
// a receita, e é o tráfego que sustenta a rampa de aquecimento.
//
// O que define esta classe não é só o valor: é ser SENSÍVEL A TEMPO. Quem
// abandonou o checkout hoje precisa do e-mail hoje; amanhã já esfriou. Por isso
// ela tem a primeira mordida no orçamento, sem divisão com fila acumulada.
const ALTA_INTENCAO = new Set([
    'funnel_abandon',      // deu e-mail e não clicou no checkout
    'price_abandon',       // chegou na tela de preço e não escolheu plano
    'checkout_abandon',    // clicou no checkout e não pagou
    'sale_cancelled',      // pagamento recusado/cancelado — inclui cartão negado
    'credit_refusal',      // (também em TRANSACIONAL; aqui só por documentação)
    'nudge_credits',       // carrinho de recarga, saldo baixo, créditos parados
]);

// Fila acumulada: valem muito, mas podem esperar um dia sem perder valor.
//
// O convite do console é o caso claro. São 12.449 compradores nunca convidados,
// acumulados ao longo de meses — um deles esperar até amanhã não muda nada. Mas
// se ele dividisse o mesmo balde da alta intenção, um lote de 300 convites
// engoliria a cota inteira de um dia de aquecimento e o lead que abandonou o
// checkout naquela hora ficaria sem e-mail. Fila grande sempre vence disputa
// contra fluxo contínuo, e é o fluxo contínuo que paga a conta.
//
// Daí o teto proporcional em vez de reserva fixa: a fila pode usar até uma
// fatia do orçamento do dia, nunca o todo. Enquanto a escada é baixa ela anda
// devagar; quando o teto sobe, ela drena rápido sem nunca competir de igual
// pra igual com o que é sensível a tempo.
const FILA = new Set([
    'blast_app_console_v1', // convite pro console (comprador)
    'blast_app_console_2',
    'blast_app_console_3',
    'tinder_recovery',
    'blast_insta_recovery_v1',
]);

/** Fatia máxima do orçamento diário que a fila acumulada pode consumir. */
const FILA_PCT = Math.min(Math.max(parseFloat(process.env.EMAIL_ROUTER_FILA_PCT || '40'), 0), 100);

/**
 * Libera o blast frio no Resend. Fechado por default, e só deve ser aberto
 * quando a base frio tiver opt-in explícito de marketing — que é a condição
 * escrita na reativação da conta. Enquanto o formulário do funil não pedir
 * consentimento, abrir isto é pedir a suspensão definitiva.
 */
const FRIO_PODE_RESEND = process.env.EMAIL_ROUTER_FRIO_RESEND === '1';

/**
 * Frio é o default: qualquer `blast_*` que não esteja acima cai aqui. Deixar o
 * desconhecido cair em "frio" é a escolha conservadora — uma categoria nova
 * entra na fila do fim e não rouba a cota de quem paga a conta.
 */
function classe(categoria) {
    const c = String(categoria || '').toLowerCase();
    if (TRANSACIONAL.has(c)) return 'transacional';
    if (ALTA_INTENCAO.has(c)) return 'alta_intencao';
    if (FILA.has(c)) return 'fila';
    return 'frio';
}

/**
 * Decide o provedor de um disparo.
 *
 * Devolve `{ provedor, classe, motivo, orcamento }`. O `motivo` existe pra
 * aparecer em log: quando alguém perguntar "por que este e-mail saiu pela AC?",
 * a resposta tem que estar escrita, não ser deduzida.
 *
 * @param {string} categoria  valor de `email_dispatch_log.category`
 * @param {number} quantidade quantos e-mails este lote quer mandar
 */
async function decide(categoria, quantidade = 1) {
    const cl = classe(categoria);

    if (!ROTEADOR_ATIVO) {
        return { provedor: 'ac', classe: cl, motivo: 'roteador desligado (EMAIL_ROUTER_ENABLED=0)', orcamento: 0 };
    }

    // Frio nunca vai pro Resend. Isto é condição de contrato, não afinação de
    // performance: ao reativar a conta suspensa, o Resend escreveu que os
    // envios seriam "apenas para destinatários que optaram por recebê-los e
    // deram seu consentimento". Um lead que largou o e-mail pra ver um
    // relatório do funil não deu consentimento de marketing, então o blast frio
    // fica inteiro na AC.
    //
    // A trava é aqui, antes de qualquer conta de orçamento, e não mais embaixo
    // junto da reserva. Como estava, o frio saía pelo Resend sozinho no dia em
    // que o aquecimento passasse da reserva — sem ninguém decidir nada, e sem
    // aparecer em lugar nenhum até a próxima suspensão, que seria definitiva.
    // Reserva protege cota; ela não protege de quebrar a política.
    if (cl === 'frio' && !FRIO_PODE_RESEND) {
        return {
            provedor: 'ac', classe: cl, orcamento: 0,
            motivo: 'frio não sai pelo Resend: a conta foi reativada sob condição de consentimento',
        };
    }
    // `isConfigured` é assíncrona (checa a chave E se existe domínio ativo).
    // Sem o await ela devolve uma Promise, que é sempre truthy — a checagem
    // passaria batido e o roteador mandaria pro Resend mesmo sem domínio.
    if (!(await resendBlast.isConfigured())) {
        return { provedor: 'ac', classe: cl, motivo: 'Resend sem chave ou sem domínio ativo', orcamento: 0 };
    }

    // Transacional não disputa cota: é 1:1 e sai por domínio maduro.
    if (cl === 'transacional') {
        return { provedor: 'resend', classe: cl, motivo: 'transacional sempre no Resend', orcamento: Infinity };
    }

    let orcamento = 0;
    try { orcamento = await resendBlast.totalRemainingToday(); } catch (_) { orcamento = 0; }

    if (cl === 'alta_intencao') {
        if (orcamento >= quantidade) {
            return { provedor: 'resend', classe: cl, motivo: `aquecimento cobre (${orcamento} livres)`, orcamento };
        }
        // Não cabe tudo: o chamador manda o que cabe pelo Resend e o resto pela
        // AC. Devolver 'parcial' em vez de escolher um dos dois evita o
        // desperdício de jogar o lote inteiro na AC por causa de 10 e-mails.
        return {
            provedor: orcamento > 0 ? 'parcial' : 'ac',
            classe: cl, orcamento,
            cabeNoResend: orcamento,
            motivo: orcamento > 0
                ? `aquecimento cobre ${orcamento} de ${quantidade}; resto na AC`
                : 'aquecimento sem cota hoje',
        };
    }

    if (cl === 'fila') {
        // Teto proporcional, contado sobre o orçamento do dia. Note que ele é
        // aplicado por chamada — o chamador pergunta por lote, então o lote é
        // que fica limitado, e o próximo tick pergunta de novo com o que sobrou.
        const teto = Math.floor(orcamento * (FILA_PCT / 100));
        if (teto >= quantidade) {
            return { provedor: 'resend', classe: cl, motivo: `fila cabe na fatia de ${FILA_PCT}% (${teto})`, orcamento };
        }
        if (teto > 0) {
            return {
                provedor: 'parcial', classe: cl, orcamento, cabeNoResend: teto,
                motivo: `fila limitada a ${FILA_PCT}% do orçamento: ${teto} de ${quantidade}`,
            };
        }
        return { provedor: 'ac', classe: cl, orcamento, motivo: `sem fatia para fila (orçamento ${orcamento})` };
    }

    // Daqui pra baixo só se chega com EMAIL_ROUTER_FRIO_RESEND=1, ou seja
    // quando alguém afirmou que a base frio tem opt-in. Mesmo então a reserva
    // continua valendo, pra que o frio não coma a cota de quem paga a conta.
    const sobra = orcamento - RESERVA_ALTA_INTENCAO;
    if (sobra >= quantidade) {
        return { provedor: 'resend', classe: cl, motivo: `sobrou cota acima da reserva (${sobra})`, orcamento };
    }
    return {
        provedor: 'ac', classe: cl, orcamento,
        motivo: `reserva de ${RESERVA_ALTA_INTENCAO} para alta intenção tem prioridade (livres: ${orcamento})`,
    };
}

/**
 * Retrato do roteamento agora — alimenta o card do painel e o script de
 * conferência. Sem isso a migração é invisível: dá pra saber o que ESTÁ
 * configurado, mas não o que o roteador FARIA com o orçamento de hoje.
 */
async function situacao() {
    const configurado = await resendBlast.isConfigured().catch(() => false);
    let orcamento = 0;
    let dominios = [];
    try { orcamento = await resendBlast.totalRemainingToday(); } catch (_) { /* segue com 0 */ }
    try { dominios = await resendBlast.listDomains(); } catch (_) { /* segue vazio */ }
    return {
        ativo: ROTEADOR_ATIVO,
        configurado,
        orcamentoResendHoje: orcamento,
        reservaAltaIntencao: RESERVA_ALTA_INTENCAO,
        sobraParaFrio: Math.max(0, orcamento - RESERVA_ALTA_INTENCAO),
        dominios: dominios.map(d => ({
            from: d.from_email,
            // `daily_cap` vem do listDomains e já considera domínio liberado.
            // Recalcular por `capForDay(warmup_day)` aqui mostrava 50 pra
            // domínio sem teto, o que fazia o painel contradizer a realidade.
            tetoHoje: d.liberado ? 'sem teto' : d.daily_cap,
            enviadoHoje: d.sent_today,
            liberado: !!d.liberado,
            finalidade: d.finalidade || 'marketing',
            diaAquecimento: d.liberado ? null : d.warmup_day,
            ativo: d.active,
            nota: d.last_note || null,
        })),
        fatiaFila: `${FILA_PCT}%`,
        frioPodeResend: FRIO_PODE_RESEND,
        classes: {
            transacional: [...TRANSACIONAL],
            alta_intencao: [...ALTA_INTENCAO],
            fila: [...FILA],
            frio: FRIO_PODE_RESEND ? '(todo o resto)' : '(todo o resto) — travado na AC',
        },
    };
}

module.exports = {
    decide, classe, situacao,
    TRANSACIONAL, ALTA_INTENCAO, FILA,
    RESERVA_ALTA_INTENCAO, FILA_PCT,
};
