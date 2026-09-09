'use strict';
/**
 * Correções na copy da esteira de funil abandonado.
 *
 * Mesma mecânica do copy-recusa.js: `copy-esteiras.js` é GERADO a partir da
 * ActiveCampaign, então texto reescrito lá dentro morre na próxima exportação.
 * As trocas vivem aqui e são aplicadas na leitura.
 *
 * O QUE ESTAVA ERRADO, medido no HTML que está no ar
 *
 * 1. O e-mail 4 mandava, literalmente, "the complete report for the number
 *    ending in the number you searched". Quem escreveu deixou a DESCRIÇÃO do
 *    campo no lugar do valor, e não havia nada no código que preenchesse. Saiu
 *    assim para todo mundo que chegou ao quarto toque.
 *
 * 2. Os números de evidência eram constantes: 147 mensagens apagadas e 23
 *    contatos ocultos, iguais para todas as pessoas. Quem recebia dois e-mails
 *    via a mesma "descoberta" repetida — o dado que devia provar que olhamos o
 *    número era a prova de que não olhamos. Agora saem de `dados-alvo.js`, por
 *    pessoa, e as páginas de destino calculam o MESMO valor (evidencia.js).
 *
 * 3. O e-mail 4 prometia preço que a página não cobra. Ele anunciava
 *    "US$47 riscado, US$28 final, 50% de desconto", o assunto dizia 40%, e a
 *    /recovery/ cobra US$37 sobre US$147 (75%). Três números diferentes na
 *    mesma oferta, e a pessoa descobria a diferença exatamente no clique em
 *    que ia pagar. No espanhol o mesmo: e-mail com US$22, página com US$27.
 *
 * 4. A escada subia no fim: 37 → 27 → 17 → 28 no inglês, 27 → 18 → 9 → 22 no
 *    espanhol. O último toque, o de maior urgência, pedia MAIS que o anterior.
 *    A correção não é baixar o preço do e-mail 4 — é parar de vender o mesmo
 *    produto. A /recovery/ vende acesso vitalício e ilimitado, outro produto,
 *    e a US$37 depois de recusar o relatório único a US$17 isso é subir de
 *    oferta, não de preço. O texto passa a dizer o que a página entrega.
 *
 * O que NÃO mexemos: os e-mails 1, 2 e 3 têm preço batendo com a página em
 * ambos os idiomas (37/27/17 no inglês, 27/18/9 no espanhol). Ali só entram o
 * alvo e a evidência.
 */

// Bloco da foto do alvo. Entra só quando `profile_picture_cache` tem imagem
// gravada — %SE_FOTO% cuida disso. É a prova mais forte que o e-mail carrega:
// a foto de perfil do número que a própria pessoa digitou.
const FOTO = (legenda) => '%SE_FOTO%<div style="text-align:center;margin:18px 0;">'
    + '<img src="%TARGET_PHOTO%" width="84" height="84" alt="" '
    + 'style="width:84px;height:84px;border-radius:50%;object-fit:cover;border:3px solid #22c55e;display:inline-block;" />'
    + `<div style="font-size:12px;color:#94a3b8;margin-top:6px;">${legenda}</div>`
    + '</div>%FIM_FOTO%';

const TROCAS = {
    funnel_abandon: {
        en: {
            1: [
                // O gancho existia sem o dado: "aquele número" sem dizer qual.
                [
                    '<p>Remember the phone number you checked?</p>',
                    '<p>%SE_ALVO%You checked <strong style="color:#0f172a;">%TARGET_MASK%</strong> on ZapSpy'
                    + '%SENAO_ALVO%Remember the phone number you checked?%FIM_ALVO%</p>'
                    + FOTO('Profile photo found for this number'),
                ],
                [
                    '🗑️ Deleted messages: <strong style="color:#dc2626;">147+</strong>',
                    '🗑️ Deleted messages: <strong style="color:#dc2626;">%EV_APAGADAS%</strong>',
                ],
                [
                    '👻 Hidden contacts: <strong style="color:#dc2626;">23</strong>',
                    '👻 Hidden contacts: <strong style="color:#dc2626;">%EV_OCULTAS%</strong>',
                ],
                // "Frequent" não é dado, é adjetivo. Com o número por pessoa a
                // linha passa a dizer alguma coisa.
                [
                    '🌙 Late night activity: <strong style="color:#dc2626;">Frequent</strong>',
                    '🌙 Late-night exchanges: <strong style="color:#dc2626;">%EV_MADRUGADA%</strong>',
                ],
            ],
            // Toque 2 era só prova social genérica ("12.847 pessoas"), sem dizer
            // QUAL número é o dela. Ancoramos a prova social no alvo real + foto,
            // como já acontece nos toques 1 e 4. Sem alvo/foto, cai no texto de
            // sempre (os blocos %SE_ALVO%/%SE_FOTO% somem).
            2: [
                [
                    '<p>In the last 30 days, <strong>12,847 people</strong> unlocked their full reports.</p>',
                    '%SE_ALVO%<p>You checked <strong style="color:#0f172a;">%TARGET_MASK%</strong> &mdash; that report is still sitting unopened.</p>%FIM_ALVO%'
                    + FOTO('Profile photo found for this number')
                    + '<p>In the last 30 days, <strong>12,847 people</strong> unlocked their full reports.</p>',
                ],
            ],
            // Toque 3 é o "hora de decidir". Trocamos o "aquele número" genérico
            // pelo número real + foto, mantendo o texto original quando não há alvo.
            3: [
                [
                    '<p>You checked that number for a reason. Something felt off. And our scan confirmed your gut was right.</p>',
                    '%SE_ALVO%<p>You checked <strong style="color:#0f172a;">%TARGET_MASK%</strong> for a reason. Something felt off &mdash; and our scan confirmed your gut was right.</p>%SENAO_ALVO%<p>You checked that number for a reason. Something felt off. And our scan confirmed your gut was right.</p>%FIM_ALVO%'
                    + FOTO('Profile photo found for this number'),
                ],
            ],
            4: [
                // A frase inteira de uma vez: era aqui que morava o defeito
                // mais grave (a descrição do campo no lugar do número) e é aqui
                // que a oferta é anunciada. Trocar em pedaços deixava "acesso
                // ilimitado PARA aquele número", que se contradiz.
                [
                    'Get the complete, uncensored investigation report for the number ending in '
                    + '<strong style="color:#00ff88;">the number you searched</strong> with a '
                    + '<strong style="color:#ff4444;">50% discount</strong>. This is the lowest price we will ever offer.',

                    '%SE_ALVO%You checked <strong style="color:#00ff88;">%TARGET_MASK%</strong> and left without the report.'
                    + '%SENAO_ALVO%You left without your report.%FIM_ALVO% '
                    + 'So this last email is not that report &mdash; it is the one above it: '
                    + '<strong style="color:#00ff88;">lifetime access</strong>, unlimited numbers, every feature, '
                    + 'at <strong style="color:#ff4444;">75% off</strong>. It is the lowest price we will ever offer.',
                ],
                // Preço e produto passam a ser os da /recovery/: US$147 → US$37,
                // vitalício e ilimitado. Antes: US$47 → US$28, relatório único.
                [
                    '<p style="margin:0; font-family:Arial,sans-serif; font-size:42px; font-weight:900; color:#ff4444;">$28</p>',
                    '<p style="margin:0; font-family:Arial,sans-serif; font-size:42px; font-weight:900; color:#ff4444;">$37</p>',
                ],
                [
                    '<p style="margin:0; font-family:Arial,sans-serif; font-size:28px; color:#666666; text-decoration:line-through;">$47</p>',
                    '<p style="margin:0; font-family:Arial,sans-serif; font-size:28px; color:#666666; text-decoration:line-through;">$147</p>',
                ],
                ['&#127873; You save $19 &mdash; BEST DEAL EVER', '&#127873; You save $110 &mdash; LIFETIME ACCESS'],
            ],
        },
        es: {
            1: [
                [
                    '<p>¿Recuerdas el número que verificaste?</p>',
                    '<p>%SE_ALVO%Verificaste <strong style="color:#0f172a;">%TARGET_MASK%</strong> en ZapSpy'
                    + '%SENAO_ALVO%¿Recuerdas el número que verificaste?%FIM_ALVO%</p>'
                    + FOTO('Foto de perfil encontrada para este número'),
                ],
                [
                    '🗑️ Mensajes eliminados: <strong style="color:#dc2626;">147+</strong>',
                    '🗑️ Mensajes eliminados: <strong style="color:#dc2626;">%EV_APAGADAS%</strong>',
                ],
                [
                    '👻 Contactos ocultos: <strong style="color:#dc2626;">23</strong>',
                    '👻 Contactos ocultos: <strong style="color:#dc2626;">%EV_OCULTAS%</strong>',
                ],
                [
                    '🌙 Actividad nocturna: <strong style="color:#dc2626;">Frecuente</strong>',
                    '🌙 Mensajes de madrugada: <strong style="color:#dc2626;">%EV_MADRUGADA%</strong>',
                ],
            ],
            2: [
                [
                    '<p>En los últimos 30 días, <strong>12.847 personas</strong> desbloquearon sus informes.</p>',
                    '%SE_ALVO%<p>Verificaste <strong style="color:#0f172a;">%TARGET_MASK%</strong> &mdash; ese informe sigue sin abrir.</p>%FIM_ALVO%'
                    + FOTO('Foto de perfil encontrada para este número')
                    + '<p>En los últimos 30 días, <strong>12.847 personas</strong> desbloquearon sus informes.</p>',
                ],
            ],
            3: [
                [
                    '<p>Verificaste ese número por una razón. Algo no se sentía bien. Y nuestro escaneo confirmó que tu instinto tenía razón.</p>',
                    '%SE_ALVO%<p>Verificaste <strong style="color:#0f172a;">%TARGET_MASK%</strong> por una razón. Algo no se sentía bien &mdash; y nuestro escaneo confirmó que tu instinto tenía razón.</p>%SENAO_ALVO%<p>Verificaste ese número por una razón. Algo no se sentía bien. Y nuestro escaneo confirmó que tu instinto tenía razón.</p>%FIM_ALVO%'
                    + FOTO('Foto de perfil encontrada para este número'),
                ],
            ],
            4: [
                [
                    'Obtén el informe de investigación completo y sin censura para el número que termina en '
                    + '<strong style="color:#00ff88;">el número que buscaste</strong> con un '
                    + '<strong style="color:#ff4444;">50% de descuento</strong>. Este es el precio más bajo que ofreceremos.',

                    '%SE_ALVO%Verificaste <strong style="color:#00ff88;">%TARGET_MASK%</strong> y te fuiste sin el informe.'
                    + '%SENAO_ALVO%Te fuiste sin tu informe.%FIM_ALVO% '
                    + 'Así que este último correo no es ese informe &mdash; es el de arriba: '
                    + '<strong style="color:#00ff88;">acceso vitalicio</strong>, números ilimitados, todas las funciones, '
                    + 'con <strong style="color:#ff4444;">75% de descuento</strong>. Es el precio más bajo que ofreceremos.',
                ],
                // A /espanhol/recovery/ agora cobra US$37 sobre US$147 (75%,
                // igual ao EN — padronização 09/set). O copy-esteiras ES foi
                // alinhado ao EN ($47→$28→save $19), então os `de` batem com o EN.
                [
                    '<p style="margin:0; font-family:Arial,sans-serif; font-size:42px; font-weight:900; color:#ff4444;">$28</p>',
                    '<p style="margin:0; font-family:Arial,sans-serif; font-size:42px; font-weight:900; color:#ff4444;">$37</p>',
                ],
                [
                    '<p style="margin:0; font-family:Arial,sans-serif; font-size:28px; color:#666666; text-decoration:line-through;">$47</p>',
                    '<p style="margin:0; font-family:Arial,sans-serif; font-size:28px; color:#666666; text-decoration:line-through;">$147</p>',
                ],
                ['&#127873; Ahorras $19 &mdash; LA MEJOR OFERTA', '&#127873; Ahorras $110 &mdash; ACCESO VITALICIO'],
            ],
        },
    },
};

// Trocas soltas por idioma/número, feitas em todas as ocorrências. Servem pro
// que aparece repetido no HTML (título, pré-header, botão) e onde escrever o
// trecho inteiro daria mais chance de não casar do que de casar.
const GLOBAIS = {
    funnel_abandon: {
        en: {
            4: [
                ['50% OFF', '75% OFF'],
                ['50% discount', '75% discount'],
                ['50% off', '75% off'],
            ],
        },
        es: {
            // 75%: padronização 09/set subiu a /espanhol/recovery/ pra US$37
            // sobre US$147 (igual EN). Antes era US$27/82%.
            4: [
                ['50% DE DESCUENTO', '75% DE DESCUENTO'],
                ['50% de descuento', '75% de descuento'],
                // Sobrou em inglês dentro do e-mail espanhol (bloco copiado do
                // template EN na exportação).
                ['50% OFF', '75% OFF'],
                ['50% off', '75% off'],
            ],
        },
    },
};

// O assunto tinha um quarto número: dizia 40% enquanto o corpo dizia 50% e a
// página cobrava 75%.
const ASSUNTO = {
    funnel_abandon: {
        en: { 4: 'Last call: lifetime access for $37 (was $147)' },
        es: { 4: 'Última llamada: acceso vitalicio por $37 (antes $147)' },
    },
};

/**
 * @returns {{subject:string, html:string}|null} null = sem override; o chamador
 *          segue com a copy da AC. É o que acontece se a copy for reexportada
 *          com outro texto: nada casa, e o e-mail sai como está hoje em vez de
 *          sair corrigido pela metade.
 */
function aplica(categoria, idioma, numero, copyOriginal) {
    if (!copyOriginal || !copyOriginal.html) return null;
    const n = Number(numero);
    const pares = ((TROCAS[categoria] || {})[idioma] || {})[n] || [];
    const globais = ((GLOBAIS[categoria] || {})[idioma] || {})[n] || [];
    if (!pares.length && !globais.length) return null;

    let html = copyOriginal.html;
    let trocou = 0;
    const faltaram = [];
    for (const [de, para] of pares) {
        if (html.includes(de)) { html = html.split(de).join(para); trocou += 1; } else { faltaram.push(de.slice(0, 60)); }
    }
    for (const [de, para] of globais) {
        if (html.includes(de)) { html = html.split(de).join(para); trocou += 1; }
    }
    if (!trocou) return null;

    const assunto = ((ASSUNTO[categoria] || {})[idioma] || {})[n];
    return {
        subject: assunto || copyOriginal.subject,
        html,
        trocas: trocou,
        total: pares.length + globais.length,
        faltaram,
    };
}

module.exports = { aplica, TROCAS, GLOBAIS, ASSUNTO };
