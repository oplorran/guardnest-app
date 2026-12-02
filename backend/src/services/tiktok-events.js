'use strict';

/**
 * TikTok Events API — envio server-side de eventos de conversão.
 *
 * Funciona como o CAPI do Meta: o postback resolve o pixel do domínio do
 * afiliado (via afiliado-dominio.tiktokPixelPara) e manda o evento pro
 * TikTok Ads Manager. Precisa de pixel_id + access_token configurados
 * no domínio.
 *
 * Docs: https://business-api.tiktok.com/portal/docs?id=1771100865818625
 */

const crypto = require('crypto');

const TIKTOK_API_URL = 'https://business-api.tiktok.com/open_api/v1.2/pixel/track/';

// SHA256 hash — TikTok exige dados de usuário hasheados
function sha256(val) {
    if (!val) return undefined;
    const s = String(val).trim().toLowerCase();
    if (!s) return undefined;
    // Se já parece hash (64 hex chars), não rehasheia
    if (/^[a-f0-9]{64}$/.test(s)) return s;
    return crypto.createHash('sha256').update(s).digest('hex');
}

// Normaliza telefone: remove tudo que não é dígito, remove leading zeros
function normPhone(phone) {
    if (!phone) return undefined;
    const digits = String(phone).replace(/\D/g, '');
    return digits || undefined;
}

/**
 * Envia evento para a TikTok Events API.
 *
 * @param {Object} opts
 * @param {string} opts.pixelId       - TikTok Pixel ID (ex: "CXXXXXXXXX")
 * @param {string} opts.accessToken   - TikTok Access Token
 * @param {string} opts.event         - Nome do evento (CompletePayment, ViewContent, etc.)
 * @param {string} opts.eventId       - ID único do evento (p/ dedup, ex: transaction_id)
 * @param {string} [opts.url]         - URL da página onde o evento ocorreu
 * @param {string} [opts.referrer]    - Referrer
 * @param {Object} [opts.user]        - Dados do usuário
 * @param {string} [opts.user.email]
 * @param {string} [opts.user.phone]
 * @param {string} [opts.user.externalId]
 * @param {string} [opts.user.ip]
 * @param {string} [opts.user.userAgent]
 * @param {string} [opts.user.ttclid]  - TikTok Click ID (da URL ?ttclid=)
 * @param {string} [opts.user.ttp]     - TikTok cookie _ttp
 * @param {Object} [opts.properties]  - Propriedades do evento (value, currency, etc.)
 * @param {number} [opts.properties.value]
 * @param {string} [opts.properties.currency]
 * @param {string} [opts.properties.contentType]
 * @param {string} [opts.properties.contentId]
 * @returns {Promise<{ok:boolean, response?:any, error?:string}>}
 */
async function sendEvent(opts) {
    if (!opts || !opts.pixelId || !opts.accessToken || !opts.event) {
        return { ok: false, error: 'missing_params' };
    }

    const user = opts.user || {};
    const props = opts.properties || {};

    const context = {
        user_agent: user.userAgent || undefined,
        ip: user.ip || undefined,
    };

    const userData = {};
    if (user.email) userData.email = sha256(user.email);
    if (user.phone) userData.phone = sha256(normPhone(user.phone));
    if (user.externalId) userData.external_id = sha256(user.externalId);
    if (user.ttclid) userData.ttclid = user.ttclid;
    if (user.ttp) userData.ttp = user.ttp;

    const eventData = {
        event: opts.event,
        event_id: opts.eventId || undefined,
        event_time: Math.floor(Date.now() / 1000),
        context: {
            ad: { callback: user.ttclid || undefined },
            page: { url: opts.url || undefined, referrer: opts.referrer || undefined },
            user: userData,
            ...context,
        },
        properties: {},
    };

    if (props.value != null) eventData.properties.value = String(props.value);
    if (props.currency) eventData.properties.currency = props.currency;
    if (props.contentType) eventData.properties.content_type = props.contentType;
    if (props.contentId) eventData.properties.content_id = props.contentId;
    if (props.contents) eventData.properties.contents = props.contents;

    const body = {
        pixel_code: opts.pixelId,
        event: opts.event,
        event_id: opts.eventId || undefined,
        timestamp: new Date().toISOString(),
        context: eventData.context,
        properties: eventData.properties,
    };

    try {
        const resp = await fetch(TIKTOK_API_URL, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Access-Token': opts.accessToken,
            },
            body: JSON.stringify(body),
        });
        const data = await resp.json().catch(() => ({}));
        const ok = resp.ok && data.code === 0;
        if (!ok) {
            console.error(`[tiktok-events] ${opts.event} falhou: ${resp.status} ${JSON.stringify(data).slice(0, 300)}`);
        } else {
            console.log(`[tiktok-events] ${opts.event} enviado -> pixel ${opts.pixelId} | event_id: ${opts.eventId || '-'}`);
        }
        return { ok, response: data };
    } catch (e) {
        console.error(`[tiktok-events] ${opts.event} erro de rede: ${e.message}`);
        return { ok: false, error: e.message };
    }
}

/**
 * Atalho para enviar Purchase (CompletePayment) com dados de transação.
 */
async function sendPurchase({ pixelId, accessToken, transactionId, email, phone, value, currency, url, ip, userAgent, ttclid, ttp, externalId }) {
    return sendEvent({
        pixelId, accessToken,
        event: 'CompletePayment',
        eventId: transactionId,
        url,
        user: { email, phone, externalId, ip, userAgent, ttclid, ttp },
        properties: {
            value: value || 0,
            currency: currency || 'USD',
            contentType: 'product',
            contents: [{ content_id: transactionId, content_name: 'purchase', quantity: 1, price: value || 0 }],
        },
    });
}

/**
 * Atalho para enviar Lead (SubmitForm).
 */
async function sendLead({ pixelId, accessToken, eventId, email, phone, url, ip, userAgent, ttclid, ttp }) {
    return sendEvent({
        pixelId, accessToken,
        event: 'SubmitForm',
        eventId,
        url,
        user: { email, phone, ip, userAgent, ttclid, ttp },
    });
}

module.exports = {
    sendEvent,
    sendPurchase,
    sendLead,
    sha256,
};
