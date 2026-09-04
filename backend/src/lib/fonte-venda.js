/**
 * Classifica `transactions.funnel_source` em canal de venda.
 *
 * Por que existe: a coluna guarda o que chegou do postback, e o que chega é
 * cru. Só o e-mail aparece com 13 nomes diferentes (email_blast_en,
 * email_blast_v4_en, ac_blast_insta, ActiveCampaign, activecampaign,
 * email_blast_insta, email_blast_clickers, email_blast_openers,
 * email_blast_cross_za, email_blast_v4_es, email_blast_insta_re,
 * ac_blast_insta_recov, email_blast_openers_), e afiliado aparece como uma
 * dezena de códigos PPA25xxx. Somados dão 860 vendas de e-mail em 30 dias;
 * separados, nenhum passa de 244 e o canal desaparece no meio da lista.
 *
 * Regra: classificar SEM perder o nome original. O canal serve para somar, o
 * `funnel_source` continua no banco para auditar.
 */

// Motores de e-mail: blast v4, ActiveCampaign, nudge, remarketing e recuperação.
// Mesmo conjunto de prefixos que o postback usa para restaurar a atribuição,
// para os dois lados contarem a mesma coisa.
const EMAIL = `(
    funnel_source ~* '^(email|blast|nudge|remarket|ac_blast|activecampaign)'
    OR funnel_source ~* '(email_blast|blast_v4|_nudge|remarket)'
)`;

// Afiliado da PerfectPay: código PPA + dígitos/letras. É o dinheiro do mentorado.
const AFILIADO = `funnel_source ~ '^PPA[0-9A-Z]'`;

// Crédito e escada de Console Boost: receita do console, margem cheia, sem
// comissão. Marcado no postback desde 20440136.
const CREDITO = `funnel_source IN ('credit_recharge', 'credit_upsell')`;

const CANAL_SQL = `CASE
    WHEN ${CREDITO} THEN 'Crédito'
    WHEN ${EMAIL} THEN 'E-mail'
    WHEN ${AFILIADO} THEN 'Afiliado'
    WHEN funnel_source ~* '^(fb|facebook)$' THEN 'Facebook'
    WHEN funnel_source ~* '^(ig|instagram)$' THEN 'Instagram'
    WHEN funnel_source ~* '^tiktok' THEN 'TikTok'
    WHEN funnel_source ~* '^organic' THEN 'Orgânico'
    WHEN funnel_source IS NULL OR funnel_source IN ('main', 'perfectpay') THEN 'Direto/Funil'
    ELSE 'Outro'
END`;

// Ordem de exibição: canais que a gente controla primeiro.
const ORDEM_CANAIS = ['E-mail', 'Crédito', 'Afiliado', 'Facebook', 'Instagram', 'TikTok', 'Direto/Funil', 'Orgânico', 'Outro'];

module.exports = {
    CANAL_SQL,
    EMAIL_SQL: EMAIL,
    AFILIADO_SQL: AFILIADO,
    CREDITO_SQL: CREDITO,
    ORDEM_CANAIS,
};
