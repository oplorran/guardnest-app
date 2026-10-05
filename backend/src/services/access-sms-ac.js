'use strict';

/**
 * SMS de acesso via ActiveCampaign (só pra quem NÃO acessou — chamado na régua).
 *
 * O AC manda SMS por AUTOMAÇÃO, não por API direta. Então: setamos o link de
 * acesso num campo personalizado do contato e aplicamos uma TAG que dispara uma
 * automação de SMS no AC (corpo: "...%ACCESS_LINK%"). Sem risco de ban (canal de
 * operadora). Custa crédito por SMS → só pra não-acessores.
 *
 * Pré-requisito (feito 1x no painel do AC):
 *   - SMS habilitado + créditos.
 *   - Campo personalizado p/ o link → id em AC_SMS_FIELD_ID.
 *   - Automação: gatilho "tag adicionada: <AC_SMS_TAG>" → ação Enviar SMS com
 *     "%ACCESS_LINK%" (+ remover a tag no fim, pra poder repetir).
 *
 * Config:
 *   AC_SMS_ACCESS_ENABLED '1' liga (default DESLIGADO).
 *   AC_SMS_FIELD_ID       id do campo personalizado do link (obrigatório).
 *   AC_SMS_TAG            nome da tag-gatilho (default 'sms-access').
 */
const ac = require('./activecampaign');

function enabled() {
    return process.env.AC_SMS_ACCESS_ENABLED === '1'
        && ac.isConfigured()
        && !!(process.env.AC_SMS_FIELD_ID || '').trim();
}
function tagName() { return (process.env.AC_SMS_TAG || 'sms-access').trim(); }

// Dispara o SMS de acesso pelo AC. Não lança. Retorna {sent,reason}.
async function sendAccessSms({ email, name, phone, link }) {
    try {
        if (!enabled()) return { sent: false, reason: 'disabled' };
        if (!email || !phone || !link) return { sent: false, reason: 'faltando_dados' };

        // Contato com telefone (AC precisa do phone pra SMS) + link no campo.
        const contactId = await ac.syncContact(email, name || '', phone);
        if (!contactId) return { sent: false, reason: 'sync_falhou' };

        const fieldId = (process.env.AC_SMS_FIELD_ID || '').trim();
        await ac.setFieldValue(contactId, fieldId, link);

        // Tag-gatilho: remove e re-adiciona pra a automação poder disparar de novo.
        const tagId = await ac.getOrCreateTag(tagName());
        if (!tagId) return { sent: false, reason: 'sem_tag' };
        try { await ac.removeTagFromContact(contactId, tagName()); } catch (_e) {}
        const ok = await ac.addTagToContact(contactId, tagId);
        return ok ? { sent: true } : { sent: false, reason: 'tag_falhou' };
    } catch (e) {
        return { sent: false, reason: e.message };
    }
}

module.exports = { sendAccessSms, enabled };
