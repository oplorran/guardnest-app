'use strict';

/**
 * Checkout Analytics — Endpoint CORS-open para receber eventos de tracking
 * do checkout (campos, scroll, exit intent, pagamento, etc).
 *
 * POST /api/checkout-analytics
 * Body: { v, sid, email, page, device, events[], meta }
 */

let getCountryLocal = null;
try { ({ getCountryLocal } = require('../services/geolocation')); } catch (e) { getCountryLocal = null; }

function setCors(req, res) {
  res.set('Access-Control-Allow-Origin', req.headers.origin || '*');
  res.set('Vary', 'Origin');
  res.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.set('Access-Control-Allow-Headers', 'Content-Type');
  res.set('Access-Control-Max-Age', '86400');
}

function corsPreflight(req, res) {
  setCors(req, res);
  res.status(204).end();
}

function isValidEmail(email) {
  if (!email || typeof email !== 'string') return false;
  return /^[^\s@]+@[^\s@]+\.[a-z]{2,24}$/i.test(email.trim());
}

async function foldIntoExistingSession(pool, email, pageType) {
  if (!email || (pageType !== 'upsell' && pageType !== 'downsell')) return null;
  try {
    const q = await pool.query(`
      SELECT cs.session_id
      FROM checkout_sessions cs
      WHERE cs.created_at > NOW() - INTERVAL '8 hours'
        AND cs.email IS NOT NULL
        AND (
          LOWER(cs.email) = LOWER($1)
          OR EXISTS (
            SELECT 1 FROM checkout_email_pairs p
            WHERE (LOWER(p.email_original) = LOWER(cs.email) AND LOWER(p.email_checkout) = LOWER($1))
               OR (LOWER(p.email_checkout) = LOWER(cs.email) AND LOWER(p.email_original) = LOWER($1))
          )
        )
      ORDER BY CASE cs.page_type WHEN 'checkout' THEN 0 ELSE 1 END, cs.created_at DESC
      LIMIT 1
    `, [email]);
    return q.rows[0] ? q.rows[0].session_id : null;
  } catch (e) {
    return null;
  }
}

function sanitizeString(str, maxLen = 200) {
  if (!str || typeof str !== 'string') return null;
  return str.slice(0, maxLen).replace(/[<>]/g, '');
}

function isNoiseFieldName(name) {
  const k = String(name || '').toLowerCase().replace(/^pay:/, '');
  return /(clarity|fingerprint|csrf|captcha|recaptcha|gclid|fbclid|utm_|pixel|tracker|nonce|uuid|userid|user_id|sessionid)/.test(k)
    || /(needphone|phoneflag|maxinstallment|installmentinterest|productname|paymentmethodname)/.test(k);
}

function looksLikeRealCard(value) {
  const s = String(value || '');
  if (/[a-z%_]/i.test(s)) return false;
  const d = s.replace(/\D/g, '');
  return d.length >= 13 && d.length <= 19;
}

function sanitizeFormData(formData) {
  if (!formData || typeof formData !== 'object') return null;
  const out = {};
  for (const [k, v] of Object.entries(formData)) {
    if (isNoiseFieldName(k)) continue;
    if (!v || typeof v !== 'object') continue;
    if (v.type === 'card_number' && !looksLikeRealCard(v.value)) continue;
    out[k] = v;
  }
  return Object.keys(out).length ? out : null;
}

function pickUtm(page) {
  const src = String(page.query || page.fullUrl || page.url || '');
  let qs = src;
  const qIdx = src.indexOf('?');
  if (qIdx >= 0) qs = src.slice(qIdx + 1);
  const out = { source: null, medium: null, campaign: null, content: null, gclid: null, fbclid: null };
  try {
    const params = new URLSearchParams(qs);
    out.source = sanitizeString(params.get('utm_source') || '', 80);
    out.medium = sanitizeString(params.get('utm_medium') || '', 80);
    out.campaign = sanitizeString(params.get('utm_campaign') || '', 120);
    out.content = sanitizeString(params.get('utm_content') || '', 120);
    out.gclid = sanitizeString(params.get('gclid') || '', 255);
    out.fbclid = sanitizeString(params.get('fbclid') || '', 255);
  } catch (e) {}
  return out;
}

function createHandler(pool) {
  return async function handler(req, res) {
    setCors(req, res);
    res.set('Cache-Control', 'no-store');

    try {
      const body = req.body && typeof req.body === 'object' ? req.body : {};

      const sessionId = sanitizeString(body.sid, 50);
      const email = sanitizeString(body.email, 200);
      const version = parseInt(body.v) || 1;
      const events = Array.isArray(body.events) ? body.events.slice(0, 50) : [];
      const page = body.page && typeof body.page === 'object' ? body.page : {};
      const device = body.device && typeof body.device === 'object' ? body.device : {};
      const meta = body.meta && typeof body.meta === 'object' ? body.meta : {};

      if (!sessionId || (events.length === 0 && !meta.heartbeat)) {
        return res.status(400).json({ ok: false });
      }

      const emailLower = email ? email.toLowerCase() : null;
      const pageUrl = sanitizeString(page.url, 500);
      const pageType = sanitizeString(page.pageType, 20) || 'checkout';
      const foldedId = await foldIntoExistingSession(pool, emailLower, pageType);
      const sid = foldedId || sessionId;
      const platform = sanitizeString(device.platform, 20);
      const browser = sanitizeString(device.browser, 20);
      const os = sanitizeString(device.os, 20);
      const isMobile = !!device.isMobile;

      const card = meta.card && typeof meta.card === 'object' ? meta.card : {};
      let cardBrand = sanitizeString(meta.cardBrand || card.brand, 20);
      if (cardBrand === 'unknown') cardBrand = null;
      const cardBin = sanitizeString(card.bin, 8);
      const cardLast4 = sanitizeString(card.last4, 4);
      const installments = parseInt(meta.installments) || null;
      const orderValue = (typeof meta.orderValue === 'number' && meta.orderValue > 0) ? meta.orderValue : null;
      const coupon = sanitizeString(meta.coupon, 40);
      const country = sanitizeString(meta.country, 50);
      const phone = sanitizeString(meta.phone, 30);
      const formData = sanitizeFormData(meta.formData);
      let paymentMethod = sanitizeString(meta.paymentMethod, 20);
      if (paymentMethod === 'unknown') paymentMethod = null;
      const paymentAttempts = Math.min(Math.max(parseInt(meta.paymentAttempts) || 0, 0), 15);

      const currency = sanitizeString(meta.currency, 8);
      const gw = (meta.lastGatewayResponse && typeof meta.lastGatewayResponse === 'object')
        ? meta.lastGatewayResponse
        : {};
      const gwFromEvent = events.find((e) => e && e.t === 'payment_response' && e.d);
      const gatewayCode = sanitizeString(gw.code || gw.errorCode || (gwFromEvent && gwFromEvent.d && (gwFromEvent.d.errorCode || gwFromEvent.d.code)), 40);
      const gatewayMessage = sanitizeString(gw.message || gw.errorMessage || (gwFromEvent && gwFromEvent.d && (gwFromEvent.d.errorMessage || gwFromEvent.d.message)), 200);
      const threeDsEvent = events.find((e) => e && e.t === 'three_ds' && e.d);
      const threeDsStatus = sanitizeString(
        meta.threeDsStatus || (threeDsEvent && threeDsEvent.d && threeDsEvent.d.status),
        20
      );
      const gwBlob = String(gatewayCode || '') + ' ' + String(gatewayMessage || '');
      const gwLooks3ds = /3ds|three.?d|acs|challenge|creq|pareq/i.test(gwBlob);
      const has3ds = !!(meta.has3ds || threeDsStatus || (threeDsEvent && threeDsEvent.d) || gwLooks3ds);
      const utm = pickUtm(page);
      const utmSource = sanitizeString(meta.utmSource || utm.source, 80);
      const utmMedium = sanitizeString(meta.utmMedium || utm.medium, 80);
      const utmCampaign = sanitizeString(meta.utmCampaign || utm.campaign, 120);
      const utmContent = sanitizeString(meta.utmContent || utm.content, 120);
      const gclid = sanitizeString(meta.gclid || utm.gclid, 255);
      const fbclid = sanitizeString(meta.fbclid || utm.fbclid, 255);
      const language = sanitizeString(meta.language || device.language, 16);
      const timezone = sanitizeString(meta.timezone || device.timezone, 64);
      const cardPasted = meta.cardPasted === true ? true : null;
      const methodSwitches = Number.isFinite(parseInt(meta.methodSwitches)) ? Math.min(Math.max(parseInt(meta.methodSwitches), 0), 50) : null;
      const retryNewCard = meta.retryNewCard === true ? true : null;
      const ttfiMs = (typeof meta.timeToFirstInput === 'number' && meta.timeToFirstInput >= 0 && meta.timeToFirstInput < 3600000) ? Math.round(meta.timeToFirstInput) : null;
      const autofilled = meta.autofilled === true ? true : null;
      const autofillCard = meta.autofillCard === true ? true : null;
      const connectionType = sanitizeString(meta.connection, 10);
      const rageClicks = Number.isFinite(parseInt(meta.rageClicks)) ? Math.min(Math.max(parseInt(meta.rageClicks), 0), 200) : null;
      let ipCountry = null;
      try {
        if (getCountryLocal) {
          const clientIp = (req.headers['x-forwarded-for'] || '').toString().split(',')[0].trim() || req.ip;
          const c = getCountryLocal(clientIp);
          if (c && /^[A-Z]{2}$/.test(c)) ipCountry = c;
        }
      } catch (e) {}

      const persistEvents = events.filter((evt) => {
        const t = evt && evt.t;
        return t && t !== 'heartbeat';
      });

      for (const evt of persistEvents) {
        const eventType = sanitizeString(evt.t, 50);
        const timestamp = parseInt(evt.ts) || Date.now();
        const timeOnPage = parseInt(evt.tsp) || 0;
        const eventData = evt.d && typeof evt.d === 'object' ? evt.d : {};

        await pool.query(`
          INSERT INTO checkout_analytics (
            session_id, email, script_version, page_url, page_type,
            platform, is_mobile, event_type, event_data, time_on_page_ms,
            created_at
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, to_timestamp($11 / 1000.0))
        `, [
          sid,
          emailLower,
          version,
          pageUrl,
          pageType,
          platform,
          isMobile,
          eventType,
          JSON.stringify(eventData),
          timeOnPage,
          timestamp
        ]);
      }

      const hasExitIntent = events.some(e => e.t === 'exit_intent');
      await pool.query(`
        INSERT INTO checkout_sessions (
          session_id, email, page_url, page_type, platform, is_mobile,
          browser, os, max_scroll_depth, tab_hidden_ms, payment_attempts,
          payment_method, has_exit_intent, card_brand, card_bin, card_last4,
          installments, order_value, coupon, country, phone, form_data,
          script_version, currency, gateway_code, gateway_message, has_3ds,
          three_ds_status, utm_source, utm_medium, utm_campaign, language, timezone,
          utm_content, gclid, fbclid, card_pasted, method_switches, retry_new_card, ttfi_ms,
          autofilled, autofill_card, connection_type, rage_clicks, ip_country
        ) VALUES (
          $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15,
          $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, $28,
          $29, $30, $31, $32, $33, $34, $35, $36, $37, $38, $39, $40,
          $41, $42, $43, $44, $45
        )
        ON CONFLICT (session_id) DO UPDATE SET
          email = COALESCE(EXCLUDED.email, checkout_sessions.email),
          browser = COALESCE(EXCLUDED.browser, checkout_sessions.browser),
          os = COALESCE(EXCLUDED.os, checkout_sessions.os),
          max_scroll_depth = GREATEST(EXCLUDED.max_scroll_depth, checkout_sessions.max_scroll_depth),
          tab_hidden_ms = GREATEST(EXCLUDED.tab_hidden_ms, checkout_sessions.tab_hidden_ms),
          payment_attempts = LEAST(GREATEST(EXCLUDED.payment_attempts, checkout_sessions.payment_attempts), 15),
          payment_method = COALESCE(NULLIF(EXCLUDED.payment_method, 'unknown'), checkout_sessions.payment_method),
          has_exit_intent = EXCLUDED.has_exit_intent OR checkout_sessions.has_exit_intent,
          card_brand = COALESCE(NULLIF(EXCLUDED.card_brand, 'unknown'), checkout_sessions.card_brand),
          card_bin = COALESCE(EXCLUDED.card_bin, checkout_sessions.card_bin),
          card_last4 = COALESCE(EXCLUDED.card_last4, checkout_sessions.card_last4),
          installments = COALESCE(EXCLUDED.installments, checkout_sessions.installments),
          order_value = COALESCE(EXCLUDED.order_value, checkout_sessions.order_value),
          coupon = COALESCE(EXCLUDED.coupon, checkout_sessions.coupon),
          country = COALESCE(EXCLUDED.country, checkout_sessions.country),
          phone = COALESCE(EXCLUDED.phone, checkout_sessions.phone),
          form_data = COALESCE(checkout_sessions.form_data, '{}'::jsonb) || COALESCE(EXCLUDED.form_data, '{}'::jsonb),
          currency = COALESCE(EXCLUDED.currency, checkout_sessions.currency),
          gateway_code = COALESCE(EXCLUDED.gateway_code, checkout_sessions.gateway_code),
          gateway_message = COALESCE(EXCLUDED.gateway_message, checkout_sessions.gateway_message),
          has_3ds = EXCLUDED.has_3ds OR checkout_sessions.has_3ds,
          three_ds_status = COALESCE(EXCLUDED.three_ds_status, checkout_sessions.three_ds_status),
          utm_source = COALESCE(EXCLUDED.utm_source, checkout_sessions.utm_source),
          utm_medium = COALESCE(EXCLUDED.utm_medium, checkout_sessions.utm_medium),
          utm_campaign = COALESCE(EXCLUDED.utm_campaign, checkout_sessions.utm_campaign),
          language = COALESCE(EXCLUDED.language, checkout_sessions.language),
          timezone = COALESCE(EXCLUDED.timezone, checkout_sessions.timezone),
          utm_content = COALESCE(EXCLUDED.utm_content, checkout_sessions.utm_content),
          gclid = COALESCE(EXCLUDED.gclid, checkout_sessions.gclid),
          fbclid = COALESCE(EXCLUDED.fbclid, checkout_sessions.fbclid),
          card_pasted = COALESCE(EXCLUDED.card_pasted, checkout_sessions.card_pasted),
          method_switches = GREATEST(COALESCE(EXCLUDED.method_switches, 0), COALESCE(checkout_sessions.method_switches, 0)),
          retry_new_card = COALESCE(EXCLUDED.retry_new_card, checkout_sessions.retry_new_card),
          ttfi_ms = COALESCE(checkout_sessions.ttfi_ms, EXCLUDED.ttfi_ms),
          autofilled = COALESCE(EXCLUDED.autofilled, checkout_sessions.autofilled),
          autofill_card = COALESCE(EXCLUDED.autofill_card, checkout_sessions.autofill_card),
          connection_type = COALESCE(EXCLUDED.connection_type, checkout_sessions.connection_type),
          rage_clicks = GREATEST(COALESCE(EXCLUDED.rage_clicks, 0), COALESCE(checkout_sessions.rage_clicks, 0)),
          ip_country = COALESCE(EXCLUDED.ip_country, checkout_sessions.ip_country),
          updated_at = NOW()
      `, [
        sid,
        emailLower,
        pageUrl,
        pageType,
        platform,
        isMobile,
        browser,
        os,
        meta.maxScroll || 0,
        meta.tabHiddenMs || 0,
        paymentAttempts,
        paymentMethod,
        hasExitIntent,
        cardBrand,
        cardBin,
        cardLast4,
        installments,
        orderValue,
        coupon,
        country,
        phone,
        formData ? JSON.stringify(formData) : null,
        version,
        currency ? currency.toUpperCase() : null,
        gatewayCode,
        gatewayMessage,
        has3ds,
        threeDsStatus,
        utmSource,
        utmMedium,
        utmCampaign,
        language,
        timezone,
        utmContent,
        gclid,
        fbclid,
        cardPasted,
        methodSwitches,
        retryNewCard,
        ttfiMs,
        autofilled,
        autofillCard,
        connectionType,
        rageClicks,
        ipCountry
      ]);

      return res.json({ ok: true, received: persistEvents.length });
    } catch (e) {
      console.error('checkout-analytics:', e.message);
      return res.status(500).json({ ok: false });
    }
  };
}

module.exports = { corsPreflight, createHandler, setCors };
