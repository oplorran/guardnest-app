'use strict';

/**
 * Atribuição Meta alinhada à Utmify.
 *
 * O Ads Manager NÃO usa utm_* para atribuir campanha — usa fbc/fbclid.
 * A Utmify usa os UTMs do primeiro clique pago. O "cruzamento" é:
 *   1) herdar fbc/UTM do front quando o upsell 1-clique chega sem metadata
 *   2) só disparar CAPI Purchase quando existe sinal pago de Meta
 *      (senão venda de e-mail/orgânico cai no pixel via matching de e-mail
 *      e infla a campanha do afiliado — exatamente o que a Utmify não marca)
 */

const PAID_META_SOURCE = /^(fb|facebook|ig|instagram|meta|an)([._-]|$)/i;
const NOT_META_SOURCE = /email|activecampaign|recovery|whats\s*spy|organic|direct|blast/i;

function hasPaidMetaSignal({ fbc, fbclid, utmSource, atk } = {}) {
    if (fbc && /^fb\.1\./i.test(String(fbc))) return true;
    if (fbclid && String(fbclid).trim()) return true;
    if (atk && /^zsk_/i.test(String(atk).trim())) return true;
    const src = String(utmSource || '').trim();
    if (!src || NOT_META_SOURCE.test(src)) return false;
    return PAID_META_SOURCE.test(src);
}

function metadataFromRaw(rawData) {
    if (!rawData) return {};
    try {
        const raw = typeof rawData === 'string' ? JSON.parse(rawData) : rawData;
        return raw.metadata || raw.venda || {};
    } catch (e) {
        return {};
    }
}

/**
 * Upsell 1-clique muitas vezes chega sem _fbc/UTM. Puxa a atribuição da
 * venda aprovada mais recente do mesmo e-mail nas últimas 2h (a cadeia
 * front→upsell). Venda de e-mail no dia seguinte NÃO herda clique velho.
 */
async function inheritMetaAttribution(pool, { email, fbc, fbp, utmSource, fbclid, atk } = {}) {
    const current = { fbc: fbc || null, fbp: fbp || null, utmSource: utmSource || null, fbclid: fbclid || null, atk: atk || null, inherited: false };
    if (!email) return current;
    if (current.fbc && current.utmSource && hasPaidMetaSignal(current)) return current;

    try {
        const r = await pool.query(`
            SELECT t.fbc, t.fbp, t.raw_data
            FROM transactions t
            WHERE LOWER(t.email) = LOWER($1)
              AND t.status = 'approved'
              AND t.created_at >= NOW() - INTERVAL '2 hours'
              AND (
                    t.fbc IS NOT NULL
                 OR COALESCE(t.raw_data->'metadata'->>'utm_source', t.raw_data->'venda'->>'utm_source') IS NOT NULL
              )
            ORDER BY t.created_at DESC
            LIMIT 1
        `, [email]);
        if (!r.rows.length) return current;
        const row = r.rows[0];
        const md = metadataFromRaw(row.raw_data);
        if (!current.fbc) current.fbc = row.fbc || md._fbc || md.fbc || null;
        if (!current.fbp) current.fbp = row.fbp || md._fbp || md.fbp || null;
        if (!current.utmSource) current.utmSource = md.utm_source || null;
        if (!current.fbclid) current.fbclid = md.fbclid || null;
        if (!current.atk) current.atk = md.atk || null;
        if (!current.fbc && current.fbclid) {
            current.fbc = `fb.1.${Date.now()}.${current.fbclid}`;
        }
        current.inherited = true;
    } catch (e) {
        console.error('inheritMetaAttribution:', e.message);
    }
    return current;
}

async function markCapiSkipped(pool, { transactionId, email, productName, funnelLanguage, funnelSource, reason }) {
    try {
        await pool.query(`
            INSERT INTO capi_purchase_logs (
                transaction_id, email, product, value, currency,
                funnel_language, funnel_source, event_source_url, event_id,
                pixel_id, pixel_name,
                has_email, has_fbc, has_fbp, has_ip, has_user_agent,
                has_external_id, has_country, has_phone, lead_found,
                capi_success, capi_response, fb_events_received, match_method
            ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24)
            ON CONFLICT (transaction_id) DO NOTHING
        `, [
            transactionId, email || null, productName || null,
            0, 'USD',
            funnelLanguage || 'en', funnelSource || 'perfectpay', null, `skipped_${reason}_${transactionId}`,
            '', 'SKIPPED_NOT_META',
            false, false, false, false, false,
            false, false, false, false,
            false, JSON.stringify({ skipped: true, reason }), 0, reason
        ]);
    } catch (e) {
        console.error('markCapiSkipped:', e.message);
    }
}

module.exports = {
    hasPaidMetaSignal,
    inheritMetaAttribution,
    markCapiSkipped,
};
