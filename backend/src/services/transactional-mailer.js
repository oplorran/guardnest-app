'use strict';

/**
 * Um e-mail transacional, vários provedores. Tenta na ordem e para no primeiro
 * que aceitar.
 *
 * Por que existe: o CRM de suporte chamava o resend-mailer direto. Quando a
 * conta do Resend foi suspensa em 4/set e a chave virou 401, não havia segundo
 * caminho — o agente clicava em responder e recebia `falha_envio`, com o
 * cliente do outro lado esperando. Um único provedor no caminho de um e-mail
 * que precisa sair é um ponto único de falha, e este módulo tira isso.
 *
 * Ordem (configurável por TRANSACTIONAL_ORDER):
 *   postmark → resend → smtp
 *
 * Provedor não configurado é pulado em silêncio, não conta como falha. Assim
 * dá pra ter só o SMTP hoje e ir somando os outros sem tocar em quem chama.
 */

const postmark = require('./postmark-mailer');
const resend = require('./resend-mailer');
const smtp = require('./smtp-mailer');

const PROVEDORES = {
    postmark: { isConfigured: postmark.isConfigured, envia: postmark.sendPostmarkEmail },
    resend: { isConfigured: resend.isConfigured, envia: resend.sendResendEmail },
    smtp: { isConfigured: smtp.isConfigured, envia: smtp.sendSmtpEmail },
};

function ordem() {
    const bruto = String(process.env.TRANSACTIONAL_ORDER || 'postmark,resend,smtp');
    const lista = bruto.split(',').map((s) => s.trim().toLowerCase()).filter((s) => PROVEDORES[s]);
    return lista.length ? lista : ['postmark', 'resend', 'smtp'];
}

function isConfigured() {
    return ordem().some((nome) => PROVEDORES[nome].isConfigured());
}

// Quais provedores existem agora — útil pro painel dizer por onde o suporte
// está saindo, em vez de descobrir na hora que um agente não consegue responder.
function situacao() {
    return ordem().map((nome) => ({ provedor: nome, configurado: PROVEDORES[nome].isConfigured() }));
}

async function sendTransactionalEmail({ to, subject, html, text, replyTo, from }) {
    const tentativas = [];
    for (const nome of ordem()) {
        const p = PROVEDORES[nome];
        if (!p.isConfigured()) continue;
        let r;
        try {
            r = await p.envia({ to, subject, html, text, replyTo, from });
        } catch (e) {
            r = { sent: false, reason: `${nome}_exception`, detail: String(e.message || e).slice(0, 200) };
        }
        if (r && r.sent) {
            // Só registra a queda quando ela aconteceu: se o primeiro provedor
            // falhou e o segundo salvou, isso precisa aparecer, senão o provedor
            // principal fica quebrado por dias sem ninguém notar.
            if (tentativas.length) {
                console.error(`📧 [transacional] ${to} saiu pelo ${nome} — antes falharam: `
                    + tentativas.map((t) => `${t.provedor} (${t.motivo})`).join(', '));
            }
            return r;
        }
        tentativas.push({ provedor: nome, motivo: r?.reason || 'sem_motivo', detalhe: r?.detail });
    }
    if (!tentativas.length) return { sent: false, reason: 'nenhum_provedor_configurado' };
    console.error(`📧 [transacional] ${to} NAO saiu por nenhum provedor: `
        + tentativas.map((t) => `${t.provedor} (${t.motivo}${t.detalhe ? ': ' + t.detalhe : ''})`).join(', '));
    return {
        sent: false,
        reason: 'todos_provedores_falharam',
        detail: tentativas.map((t) => `${t.provedor}=${t.motivo}`).join('; '),
    };
}

module.exports = { isConfigured, situacao, sendTransactionalEmail };
