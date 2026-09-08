'use strict';
/**
 * A/B de ASSUNTO das esteiras de drip (funnel_abandon), pelo Resend.
 *
 * Por que existe: no painel do Resend (15 dias) a abertura do MARKETING está no
 * chão — agenciagram 3%, myperfil 5% — contra 18% do domínio transacional
 * (xaimonitor). Bounce (4,2%, 81% soft) e reclamação (0,02%) estão saudáveis, ou
 * seja o gargalo NÃO é reputação: é o assunto + inbox placement. Os assuntos
 * atuais ("Your data will be deleted in 12 hours (40% OFF inside)", "Tonight you
 * will know... or keep wondering forever") são gatilho clássico de aba
 * promoções/spam: urgência, desconto, contagem, tudo que o filtro penaliza.
 *
 * O que testamos: variante B "humana" — calma, curiosidade, sem $/OFF/CAPS/emoji,
 * ancorada no número real que a pessoa buscou quando dá (%SE_ALVO%). O corpo é o
 * MESMO; só o assunto muda, pra isolar o efeito no OPEN.
 *
 * Como mede sem mexer no schema: o bucket é função pura do e-mail (FNV-1a % 2),
 * então na hora de medir a gente re-hasheia os e-mails de funnel_abandon do
 * email_dispatch_log e compara a abertura A vs B. 0 = A (assunto atual), 1 = B.
 * Estável independente do PCT (é %2), então ligar/desligar não embaralha coorte.
 *
 * Interruptor: ABANDON_SUBJECT_AB=1 liga; qualquer outra coisa = desligado
 * (retorna o assunto A intacto). Só afeta envios pelo Resend — a AC usa o
 * assunto do próprio asset.
 */

// Variante B por categoria/idioma/toque. Sem entrada => cai no A (assunto atual).
// Placeholders (%TARGET_MASK%, %SE_ALVO%...) são resolvidos depois, no renderiza.
const SUBJECTS_B = {
    funnel_abandon: {
        en: {
            1: '%SE_ALVO%About the number %TARGET_MASK%%SENAO_ALVO%About the number you looked up%FIM_ALVO%',
            2: 'Did you still want to see this?',
            3: 'Quick follow-up on your search',
            4: 'One more option before we close this out',
        },
        es: {
            1: '%SE_ALVO%Sobre el número %TARGET_MASK%%SENAO_ALVO%Sobre el número que consultaste%FIM_ALVO%',
            2: '¿Todavía querías ver esto?',
            3: 'Un seguimiento rápido de tu búsqueda',
            4: 'Una última opción antes de cerrar esto',
        },
    },
};

/** FNV-1a de 32 bits sobre o e-mail normalizado. Determinístico e replicável. */
function bucket(email) {
    const s = String(email || '').trim().toLowerCase();
    let h = 2166136261 >>> 0;
    for (let i = 0; i < s.length; i++) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 16777619) >>> 0;
    }
    return h % 2; // 0 = A, 1 = B
}

/**
 * Escolhe o assunto final. Sem alterar nada se o A/B estiver desligado, se não
 * houver variante B pra esta chave, ou se o bucket cair em A.
 * @returns {string} assunto (ainda com placeholders, resolvidos no renderiza)
 */
function escolhe(categoria, idioma, numero, assuntoA, email) {
    if (process.env.ABANDON_SUBJECT_AB !== '1') return assuntoA;
    const b = ((SUBJECTS_B[categoria] || {})[idioma] || {})[Number(numero)];
    if (!b) return assuntoA;
    return bucket(email) === 1 ? b : assuntoA;
}

module.exports = { escolhe, bucket, SUBJECTS_B };
