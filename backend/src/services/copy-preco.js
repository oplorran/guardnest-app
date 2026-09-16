'use strict';
/**
 * Esteira `price_abandon` — viu o preço e não escolheu plano.
 *
 * QUEM É ESSE PÚBLICO
 * 470 pessoas por dia. Passaram pelo funil inteiro, digitaram o número do
 * alvo, deixaram o e-mail, chegaram na tela de preço — e pararam ali. Não
 * escolheram plano, não clicaram no checkout. Não é gente que "não sabe o que
 * é": é gente que viu o preço e recuou.
 *
 * POR QUE ELES NÃO RECEBIAM NADA ESPECÍFICO
 * Caíam no `funnel_abandon`, cuja copy trata todo mundo como quem "abandonou o
 * relatório" e repete o mesmo argumento do funil, com desconto por cima. Para
 * quem travou no preço, repetir o argumento não responde nada — a objeção dela
 * não é "não quero", é uma destas três: não confio, é caro, ou não sei se
 * funciona pro MEU caso.
 *
 * POR QUE ESTA COPY É DIFERENTE
 * Ela não vende de novo. Cada e-mail derruba UMA objeção e usa o dado que só
 * nós temos: o número que a própria pessoa digitou, e a foto de perfil quando
 * existe no cache. Sem prova de que olhamos aquele número específico, qualquer
 * argumento é propaganda; com o número na tela, é continuação do que ela já
 * estava fazendo.
 *
 * E-mail 1 (imediato): o dado. Nada de oferta — só o que achamos naquele
 *   número, e o caminho de volta.
 * E-mail 2 (+24h): garantia. A objeção "e se eu pagar e não servir" some com
 *   os 60 dias que já existem e que a tela de preço não deixa claro.
 * E-mail 3 (+72h): último toque, com a menor porta de entrada.
 *
 * PREÇOS
 * Batem com as páginas: /remarketing/offer/ cobra US$37 no inglês e US$27 no
 * espanhol; /remarketing/expired/ cobra US$17 e US$9. Foram lidos das páginas,
 * não escolhidos aqui — foi assim que o e-mail 4 do funnel_abandon passou a
 * prometer US$28 numa página de US$37.
 */

// Host resolvido em tempo de envio, não cravado: `zappdetect.com` está na
// Spamhaus DBL como phishing no domínio raiz e o link no corpo derrubava o
// e-mail antes de o remetente ser avaliado.
const { baseLinks } = require('../lib/link-base');

// O mesmo esqueleto dos outros e-mails: tabela centrada, largura fixa, estilo
// embutido. Cliente de e-mail não tem CSS externo nem flexbox confiável.
function molde({ selo, titulo, corpo, botao, link, rodape, cor = '#22c55e', desinscrever = 'Unsubscribe' }) {
    return `<!doctype html><html><head><meta charset="utf-8">`
        + `<meta name="viewport" content="width=device-width,initial-scale=1"></head>`
        + `<body style="margin:0;padding:0;background:#f4f5f7;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#1a1a2e;">`
        + `<center style="width:100%;background:#f4f5f7;padding:24px 0;">`
        + `<table width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e6e8ec;">`
        + `<tr><td style="padding:28px 28px 12px;text-align:center;">`
        + `<div style="font-size:13px;font-weight:700;letter-spacing:1.5px;color:${cor};text-transform:uppercase;">${selo}</div>`
        + `<h1 style="font-size:24px;line-height:1.3;margin:8px 0 0;color:#0f172a;">${titulo}</h1>`
        + `</td></tr>`
        + `<tr><td style="padding:8px 28px;font-size:16px;line-height:1.55;color:#334155;">${corpo}</td></tr>`
        + `<tr><td style="padding:20px 28px 8px;text-align:center;">`
        + `<a href="${link}" style="display:inline-block;background:${cor};color:#ffffff;text-decoration:none;padding:15px 30px;border-radius:8px;font-size:17px;font-weight:700;">${botao}</a>`
        + `</td></tr>`
        + `<tr><td style="padding:10px 28px 26px;text-align:center;font-size:12px;color:#94a3b8;">${rodape}</td></tr>`
        + `<tr><td style="padding:0 28px 22px;text-align:center;font-size:11px;color:#b6bdc7;">`
        + `<a href="%UNSUBSCRIBELINK%" style="color:#b6bdc7;">${desinscrever}</a></td></tr>`
        + `</table></center></body></html>`;
}

// Cartão com o alvo: número, foto quando existe, e os números de evidência da
// pessoa. É o bloco que faz o e-mail parecer continuação da consulta dela em
// vez de propaganda.
function cartaoAlvo(rotulos) {
    return '%SE_ALVO%'
        + '<div style="background:#f8fafc;border:1px solid #e6e8ec;border-radius:10px;padding:16px;margin:16px 0;text-align:center;">'
        + '%SE_FOTO%<img src="%TARGET_PHOTO%" width="72" height="72" alt="" '
        + 'style="width:72px;height:72px;border-radius:50%;object-fit:cover;border:3px solid #22c55e;display:inline-block;margin-bottom:8px;" />%FIM_FOTO%'
        + `<div style="font-size:12px;color:#64748b;text-transform:uppercase;letter-spacing:1px;">${rotulos.numero}</div>`
        + '<div style="font-size:19px;font-weight:700;color:#0f172a;margin:2px 0 12px;">%TARGET_MASK%</div>'
        + '<table width="100%" cellpadding="0" cellspacing="0"><tr>'
        + `<td style="text-align:center;"><div style="font-size:21px;font-weight:800;color:#dc2626;">%EV_OCULTAS%</div><div style="font-size:10px;color:#64748b;text-transform:uppercase;">${rotulos.ocultas}</div></td>`
        + `<td style="text-align:center;"><div style="font-size:21px;font-weight:800;color:#dc2626;">%EV_APAGADAS%</div><div style="font-size:10px;color:#64748b;text-transform:uppercase;">${rotulos.apagadas}</div></td>`
        + `<td style="text-align:center;"><div style="font-size:21px;font-weight:800;color:#dc2626;">%EV_SUSPEITA%%</div><div style="font-size:10px;color:#64748b;text-transform:uppercase;">${rotulos.suspeita}</div></td>`
        + '</tr></table></div>'
        + '%FIM_ALVO%';
}

const ROTULOS = {
    en: { numero: 'Number you checked', ocultas: 'Hidden chats', apagadas: 'Deleted msgs', suspeita: 'Suspicion' },
    es: { numero: 'Número que verificaste', ocultas: 'Chats ocultos', apagadas: 'Msgs eliminados', suspeita: 'Sospecha' },
};

function utm(url, numero) {
    const sep = url.includes('?') ? '&' : '?';
    return `${url}${sep}email=%EMAIL%&utm_source=resend&utm_medium=email&utm_campaign=price_abandon&utm_content=email_${numero}`;
}

const COPY = {
    price_abandon_en_1: {
        subject: 'Your scan on %TARGET_LAST4% is done — here is what came back',
        fromName: 'ZapSpy',
        fromEmail: 'noreply@zappdetect.com',
        html: molde({
            selo: 'Scan complete',
            titulo: 'The scan finished after you left',
            corpo: '<p>You got as far as the results page and stopped. Fair enough — so here is the data first, with nothing asked of you.</p>'
                + cartaoAlvo(ROTULOS.en)
                + '<p>The full report is what puts names, timestamps and the actual conversations next to those numbers.</p>'
                + '<p style="color:#64748b;font-size:14px;">If the price was the reason you stopped: it is a one-time $37, not a subscription, and it is covered by a 60-day refund. No renewal, no card kept on file.</p>',
            botao: 'See the full report',
            link: utm(`${baseLinks()}/ingles/remarketing/offer/`, 1),
            rodape: 'One-time access: $37 · 60-day money-back guarantee',
        }),
    },
    price_abandon_en_2: {
        subject: 'The part nobody reads until after they pay',
        fromName: 'ZapSpy',
        fromEmail: 'noreply@zappdetect.com',
        html: molde({
            selo: '60-day guarantee',
            titulo: 'You are not risking $37',
            corpo: '<p>Most people who stop at the price stop for one reason: what if I pay and it tells me nothing.</p>'
                + '<p>So, plainly: you have <strong>60 days</strong> to ask for the money back, for any reason, including "I did not like what I found". One email to support and it is refunded. We keep no card on file and nothing renews.</p>'
                + cartaoAlvo(ROTULOS.en)
                + '<p>Which means the only thing you are actually deciding today is whether you want to know.</p>',
            botao: 'Unlock the report',
            link: utm(`${baseLinks()}/ingles/remarketing/offer/`, 2),
            rodape: '$37 once · refundable for 60 days · no subscription',
            cor: '#0ea5e9',
        }),
    },
    price_abandon_en_3: {
        subject: 'Last one from us about %TARGET_LAST4%',
        fromName: 'ZapSpy',
        fromEmail: 'noreply@zappdetect.com',
        html: molde({
            selo: 'Final email',
            titulo: 'We will stop emailing you after this',
            corpo: '<p>This is the last email about this number. The scan data comes off our servers and the report goes with it.</p>'
                + cartaoAlvo(ROTULOS.en)
                + '<p>If $37 was the sticking point, there is a smaller door: <strong>$17</strong> for the same report on this one number. Same 60-day guarantee.</p>',
            botao: 'Get the report for $17',
            link: utm(`${baseLinks()}/ingles/remarketing/expired/`, 3),
            rodape: '$17 · one number · 60-day money-back guarantee',
            cor: '#dc2626',
        }),
    },

    price_abandon_es_1: {
        subject: 'El escaneo de %TARGET_LAST4% terminó — esto es lo que salió',
        fromName: 'ZapSpy',
        fromEmail: 'noreply@zappdetect.com',
        html: molde({
            selo: 'Escaneo completo',
            titulo: 'El escaneo terminó después de que te fuiste',
            corpo: '<p>Llegaste hasta la página de resultados y te detuviste. Está bien — así que aquí van los datos primero, sin pedirte nada.</p>'
                + cartaoAlvo(ROTULOS.es)
                + '<p>El informe completo es lo que pone nombres, horarios y las conversaciones reales al lado de esos números.</p>'
                + '<p style="color:#64748b;font-size:14px;">Si el precio fue el motivo: son $27 una sola vez, no es suscripción, y está cubierto por 60 días de reembolso. Sin renovación y sin guardar tu tarjeta.</p>',
            botao: 'Ver el informe completo',
            link: utm(`${baseLinks()}/espanhol/remarketing/offer/`, 1),
            rodape: 'Acceso único: $27 · garantía de 60 días',
        }),
    },
    price_abandon_es_2: {
        subject: 'La parte que nadie lee hasta después de pagar',
        fromName: 'ZapSpy',
        fromEmail: 'noreply@zappdetect.com',
        html: molde({
            selo: 'Garantía de 60 días',
            titulo: 'No estás arriesgando $27',
            corpo: '<p>Casi todos los que se detienen en el precio se detienen por lo mismo: y si pago y no me dice nada.</p>'
                + '<p>Entonces, claro: tienes <strong>60 días</strong> para pedir tu dinero de vuelta, por cualquier motivo, incluido "no me gustó lo que encontré". Un correo a soporte y se devuelve. No guardamos tarjeta y nada se renueva.</p>'
                + cartaoAlvo(ROTULOS.es)
                + '<p>Así que lo único que estás decidiendo hoy es si quieres saber.</p>',
            botao: 'Desbloquear el informe',
            link: utm(`${baseLinks()}/espanhol/remarketing/offer/`, 2),
            rodape: '$27 una vez · reembolsable 60 días · sin suscripción',
            cor: '#0ea5e9',
        }),
    },
    price_abandon_es_3: {
        subject: 'El último sobre %TARGET_LAST4%',
        fromName: 'ZapSpy',
        fromEmail: 'noreply@zappdetect.com',
        html: molde({
            selo: 'Último correo',
            titulo: 'Después de este dejamos de escribirte',
            corpo: '<p>Este es el último correo sobre este número. Los datos del escaneo salen de nuestros servidores y el informe se va con ellos.</p>'
                + cartaoAlvo(ROTULOS.es)
                + '<p>Si $27 era el problema, hay una puerta más chica: <strong>$9</strong> por el mismo informe de este número. Con la misma garantía de 60 días.</p>',
            botao: 'Obtener el informe por $9',
            link: utm(`${baseLinks()}/espanhol/remarketing/expired/`, 3),
            rodape: '$9 · un número · garantía de 60 días',
            cor: '#dc2626',
        }),
    },
};

/**
 * Encaixa no mesmo gancho de override do copy-esteiras. A diferença é que aqui
 * a copy é NOVA — não existe na ActiveCampaign — então devolvemos a entrada
 * inteira em vez de trocar pedaços de um HTML exportado. É por isso que o
 * `pega()` precisa consultar os overrides mesmo quando não achou nada no COPY
 * gerado.
 */
function aplica(categoria, idioma, numero) {
    if (categoria !== 'price_abandon') return null;
    return COPY[`price_abandon_${idioma}_${Number(numero)}`] || null;
}

// `molde` e `cartaoAlvo` são reaproveitados por copy-idiomas.js (fr/de), que
// nasceu do mesmo jeito que esta esteira: fora da AC, só Resend.
module.exports = { aplica, COPY, molde, cartaoAlvo };
