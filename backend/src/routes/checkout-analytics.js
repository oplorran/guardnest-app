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

function tzRegion(tz) {
  const z = String(tz || '');
  const i = z.indexOf('/');
  return i > 0 ? z.slice(0, i) : null;
}

function classifyDecline(code, msg) {
  const t = `${code || ''} ${msg || ''}`.toLowerCase();
  if (!t.trim()) return null;
  if (/3ds|three.?d|authentication|challenge|not.?authenticated|falha.?auten|transstatus/.test(t)) return 'three_ds';
  if (/\btimeout\b|timed.?out|unavailable|try.?again|temporar|\b91\b|\b96\b|network|indispon/.test(t)) return 'timeout';
  if (/insufficient|saldo|fundos|\bnsf\b|\b51\b|\b61\b/.test(t)) return 'insufficient';
  if (/stolen|lost|pickup|pick.?up|\b04\b|\b07\b|\b41\b|\b43\b/.test(t)) return 'dead';
  if (/expir|\b54\b|vencid/.test(t)) return 'expired';
  if (/\bcvv\b|\bcvc\b|cvv2|security.?code|\b55\b|\bn7\b/.test(t)) return 'cvv';
  if (/fraud|\b62\b|\b63\b|restricted|do.?not.?honor|\b05\b|nao.?autoriz|not.?author/.test(t)) return 'blocked';
  return 'other';
}

function countryTzMismatch(country, tz) {
  if (!country || !tz) return null;
  const region = tzRegion(tz);
  if (!region) return null;
  const AMERICA = { BR:1, US:1, CA:1, MX:1, AR:1, CL:1, CO:1, PE:1, UY:1, PY:1, BO:1, EC:1, VE:1, CR:1, PA:1, GT:1, DO:1, CU:1, JM:1, HT:1, HN:1, NI:1, SV:1, PR:1 };
  const EUROPE = { GB:1, DE:1, FR:1, IT:1, ES:1, PT:1, NL:1, BE:1, AT:1, CH:1, IE:1, PL:1, SE:1, NO:1, DK:1, FI:1, CZ:1, RO:1, HU:1, GR:1, BG:1, HR:1, SK:1, SI:1, LT:1, LV:1, EE:1, LU:1 };
  const ASIA = { JP:1, CN:1, KR:1, IN:1, ID:1, TH:1, VN:1, PH:1, MY:1, SG:1, AE:1, SA:1, IL:1, TR:1, PK:1, BD:1, TW:1, HK:1 };
  const AFRICA = { ZA:1, NG:1, EG:1, KE:1, MA:1, GH:1, TN:1, DZ:1, AO:1 };
  const AUS = { AU:1, NZ:1 };
  const cc = String(country).toUpperCase();
  if (AMERICA[cc]) return region !== 'America';
  if (EUROPE[cc]) return region !== 'Europe';
  if (ASIA[cc]) return region !== 'Asia';
  if (AFRICA[cc]) return region !== 'Africa';
  if (AUS[cc]) return region !== 'Australia' && region !== 'Pacific';
  return null;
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

let visitorColReady = false; // ALTER TABLE roda uma vez por processo

function pickUtm(page) {
  const src = String(page.query || page.fullUrl || page.url || '');
  let qs = src;
  const qIdx = src.indexOf('?');
  if (qIdx >= 0) qs = src.slice(qIdx + 1);
  const out = { source: null, medium: null, campaign: null, content: null, gclid: null, fbclid: null, vid: null };
  try {
    const params = new URLSearchParams(qs);
    out.source = sanitizeString(params.get('utm_source') || '', 80);
    out.medium = sanitizeString(params.get('utm_medium') || '', 80);
    out.campaign = sanitizeString(params.get('utm_campaign') || '', 120);
    out.content = sanitizeString(params.get('utm_content') || '', 120);
    out.gclid = sanitizeString(params.get('gclid') || '', 255);
    out.fbclid = sanitizeString(params.get('fbclid') || '', 255);
    out.vid = sanitizeString(params.get('vid') || params.get('sck') || params.get('zs_vid') || '', 80) || null;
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

      // Fallback: extrai phone/card/method dos eventos individuais se o meta
      // batch não trouxer (Paggins manda nos eventos, não no meta global).
      const payAttemptEv = events.find((e) => e && (e.t === 'payment_attempt' || e.t === 'payment_request_full') && e.d);
      const pad = payAttemptEv && payAttemptEv.d ? payAttemptEv.d : {};
      const formFieldsEv = pad.formFields || pad.formData || {};
      const phone = sanitizeString(meta.phone || pad.phone || (formFieldsEv['cb-phone'] && formFieldsEv['cb-phone'].value) || formFieldsEv['cb-phone'], 30);
      const formData = sanitizeFormData(meta.formData || (Object.keys(formFieldsEv).length ? formFieldsEv : null));
      let paymentMethod = sanitizeString(meta.paymentMethod || pad.method, 20);
      if (paymentMethod === 'unknown') paymentMethod = null;
      const paymentAttempts = Math.min(Math.max(parseInt(meta.paymentAttempts) || 0, 0), 15);

      const currency = sanitizeString(meta.currency, 8);
      const gw = (meta.lastGatewayResponse && typeof meta.lastGatewayResponse === 'object')
        ? meta.lastGatewayResponse
        : {};
      const gwFromEvent = events.find((e) => e && e.t === 'payment_response' && e.d);
      const gatewayCode = sanitizeString(gw.code || gw.errorCode || (gwFromEvent && gwFromEvent.d && (gwFromEvent.d.errorCode || gwFromEvent.d.code)), 40);
      const gatewayMessage = sanitizeString(gw.message || gw.errorMessage || (gwFromEvent && gwFromEvent.d && (gwFromEvent.d.errorMessage || gwFromEvent.d.message)), 200);
      const threeDsEvents = events.filter((e) => e && e.t === 'three_ds' && e.d);
      const threeDsEvent = threeDsEvents.length ? threeDsEvents[threeDsEvents.length - 1] : null;
      const threeDsStatus = sanitizeString(
        meta.threeDsStatus || (threeDsEvent && threeDsEvent.d && threeDsEvent.d.status),
        20
      );
      const threeDsTransStatus = sanitizeString(meta.threeDsTransStatus, 8);
      const threeDsSource = sanitizeString(meta.threeDsSource, 32);
      const gwBlob = String(gatewayCode || '') + ' ' + String(gatewayMessage || '');
      const gwLooks3ds = /3ds|three.?d|acs|challenge|creq|pareq/i.test(gwBlob);
      const has3ds = !!(meta.has3ds || threeDsStatus || (threeDsEvent && threeDsEvent.d) || gwLooks3ds || meta.threeDsMethodUrl || threeDsTransStatus);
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
      const threeDsDwellMs = Number.isFinite(parseInt(meta.threeDsDwellMs)) ? Math.min(Math.max(parseInt(meta.threeDsDwellMs), 0), 600000) : null;
      const buyTrusted = meta.buyTrusted === true ? true : (meta.buyTrusted === false ? false : null);
      const chargeLatencyMs = Number.isFinite(parseInt(meta.chargeLatencyMs)) ? Math.min(Math.max(parseInt(meta.chargeLatencyMs), 0), 120000) : null;
      const cardEntry = sanitizeString(meta.cardEntry, 24);
      const inAppBrowser = sanitizeString(meta.inAppBrowser || (device && device.inApp), 24);
      const declineClass = sanitizeString(
        meta.declineClass
          || (gwFromEvent && gwFromEvent.d && gwFromEvent.d.declineClass)
          || classifyDecline(gatewayCode, gatewayMessage),
        24
      );
      const duplicateCharge = meta.duplicateCharge === true || events.some((e) => e && e.t === 'duplicate_charge');
      const jsErrors = Number.isFinite(parseInt(meta.jsErrors)) ? Math.min(Math.max(parseInt(meta.jsErrors), 0), 999) : 0;
      const longTasks = Number.isFinite(parseInt(meta.longTasks)) ? Math.min(Math.max(parseInt(meta.longTasks), 0), 999) : 0;
      const priceMismatch = meta.priceMismatch === true || events.some((e) => e && e.t === 'price_mismatch');
      let ipCountry = null;
      try {
        if (getCountryLocal) {
          const clientIp = (req.headers['x-forwarded-for'] || '').toString().split(',')[0].trim() || req.ip;
          const c = getCountryLocal(clientIp);
          if (c && /^[A-Z]{2}$/.test(c)) ipCountry = c;
        }
      } catch (e) {}

      const ipTzMismatch = countryTzMismatch(ipCountry, timezone);
      const signals = {
        buyPointer: meta.buyPointer === true,
        deadClicks: Number.isFinite(parseInt(meta.deadClicks)) ? parseInt(meta.deadClicks) : 0,
        chargeTtfbMs: Number.isFinite(parseInt(meta.chargeTtfbMs)) ? parseInt(meta.chargeTtfbMs) : null,
        cardRhythmAvgMs: Number.isFinite(parseInt(meta.cardRhythmAvgMs)) ? parseInt(meta.cardRhythmAvgMs) : null,
        retrySameCard: meta.retrySameCard === true,
        cvvHesitationMs: Number.isFinite(parseInt(meta.cvvHesitationMs)) ? parseInt(meta.cvvHesitationMs) : null,
        threeDsMethodUrl: meta.threeDsMethodUrl === true,
        printDuring3ds: meta.printDuring3ds === true,
        tabHiddenDuring3ds: meta.tabHiddenDuring3ds === true,
        ipTzMismatch: ipTzMismatch === true
      };
      if (meta.returnedFrom3ds === true || threeDsStatus === 'returned') signals.returnedFrom3ds = true;
      const postedAmt = Number.isFinite(parseFloat(meta.postedAmount)) ? parseFloat(meta.postedAmount) : null;
      const displayedAmt = Number.isFinite(parseFloat(meta.displayedAmount)) ? parseFloat(meta.displayedAmount) : null;
      if (postedAmt != null) signals.postedAmount = postedAmt;
      if (displayedAmt != null) signals.displayedAmount = displayedAmt;
      if (jsErrors > 0) signals.jsErrors = jsErrors;
      if (longTasks > 0) signals.longTasks = longTasks;
      if (duplicateCharge) signals.duplicateCharge = true;
      if (priceMismatch) signals.priceMismatch = true;
      if (declineClass) signals.declineClass = declineClass;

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
          autofilled, autofill_card, connection_type, rage_clicks, ip_country,
          three_ds_trans_status, three_ds_source, three_ds_dwell_ms, buy_trusted,
          charge_latency_ms, card_entry, in_app_browser, signals,
          decline_class, duplicate_charge, js_errors, long_tasks, price_mismatch
        ) VALUES (
          $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15,
          $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, $28,
          $29, $30, $31, $32, $33, $34, $35, $36, $37, $38, $39, $40,
          $41, $42, $43, $44, $45, $46, $47, $48, $49, $50, $51, $52, $53,
          $54, $55, $56, $57, $58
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
          three_ds_status = CASE
            WHEN checkout_sessions.three_ds_status IN ('completed', 'failed') THEN checkout_sessions.three_ds_status
            WHEN EXCLUDED.three_ds_status IN ('completed', 'failed', 'returned') THEN EXCLUDED.three_ds_status
            WHEN checkout_sessions.three_ds_status = 'returned'
              AND EXCLUDED.three_ds_status IN ('left', 'abandoned', 'started') THEN checkout_sessions.three_ds_status
            ELSE COALESCE(EXCLUDED.three_ds_status, checkout_sessions.three_ds_status)
          END,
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
          three_ds_trans_status = COALESCE(EXCLUDED.three_ds_trans_status, checkout_sessions.three_ds_trans_status),
          three_ds_source = COALESCE(EXCLUDED.three_ds_source, checkout_sessions.three_ds_source),
          three_ds_dwell_ms = COALESCE(EXCLUDED.three_ds_dwell_ms, checkout_sessions.three_ds_dwell_ms),
          buy_trusted = COALESCE(EXCLUDED.buy_trusted, checkout_sessions.buy_trusted),
          charge_latency_ms = COALESCE(EXCLUDED.charge_latency_ms, checkout_sessions.charge_latency_ms),
          card_entry = COALESCE(EXCLUDED.card_entry, checkout_sessions.card_entry),
          in_app_browser = COALESCE(EXCLUDED.in_app_browser, checkout_sessions.in_app_browser),
          signals = COALESCE(checkout_sessions.signals, '{}'::jsonb) || COALESCE(EXCLUDED.signals, '{}'::jsonb),
          decline_class = COALESCE(EXCLUDED.decline_class, checkout_sessions.decline_class),
          duplicate_charge = COALESCE(EXCLUDED.duplicate_charge, FALSE) OR COALESCE(checkout_sessions.duplicate_charge, FALSE),
          js_errors = GREATEST(COALESCE(EXCLUDED.js_errors, 0), COALESCE(checkout_sessions.js_errors, 0)),
          long_tasks = GREATEST(COALESCE(EXCLUDED.long_tasks, 0), COALESCE(checkout_sessions.long_tasks, 0)),
          price_mismatch = COALESCE(EXCLUDED.price_mismatch, FALSE) OR COALESCE(checkout_sessions.price_mismatch, FALSE),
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
        ipCountry,
        threeDsTransStatus || null,
        threeDsSource || null,
        threeDsDwellMs,
        buyTrusted,
        chargeLatencyMs,
        cardEntry || null,
        inAppBrowser || null,
        JSON.stringify(signals),
        declineClass || null,
        duplicateCharge || null,
        jsErrors || null,
        longTasks || null,
        priceMismatch || null
      ]);

      // visitor_id do funil (vid/sck/zs_vid na query do checkout): liga a sessão
      // de checkout ao visitante do funil (painel Jornada). page.url chega sem
      // query, por isso extraímos de page.query. Coluna criada sob demanda.
      try {
        if (utm.vid) {
          if (!visitorColReady) {
            await pool.query(`ALTER TABLE checkout_sessions ADD COLUMN IF NOT EXISTS visitor_id VARCHAR(80)`);
            await pool.query(`CREATE INDEX IF NOT EXISTS idx_checkout_sessions_visitor ON checkout_sessions (visitor_id)`);
            visitorColReady = true;
          }
          await pool.query(`UPDATE checkout_sessions SET visitor_id = COALESCE(visitor_id, $2) WHERE session_id = $1`, [sid, utm.vid]);
        }
      } catch (eVid) { /* nunca quebrar o tracking por causa do vid */ }

      // Salvar upsell cookies capturados na tabela dedicada (fire-and-forget)
      for (const evt of persistEvents) {
        if (evt.t === 'pp_upsell_cookie' && evt.d && evt.d.ppayId && evt.d.cookieValue) {
          pool.query(`
            INSERT INTO saved_upsell_tokens (ppay_id, email, cookie_name, cookie_value, updated_at)
            VALUES ($1, $2, $3, $4, NOW())
            ON CONFLICT (ppay_id) DO UPDATE SET
              cookie_value = EXCLUDED.cookie_value,
              email = COALESCE(EXCLUDED.email, saved_upsell_tokens.email),
              cookie_name = EXCLUDED.cookie_name,
              updated_at = NOW()
          `, [evt.d.ppayId, evt.d.email || emailLower, evt.d.cookieName || 'upsell_' + evt.d.ppayId, evt.d.cookieValue])
            .then(() => console.log(`🔑 Upsell token salvo: ${evt.d.ppayId}`))
            .catch((err) => console.error('save upsell token:', err.message));
        }
      }

      return res.json({ ok: true, received: persistEvents.length });
    } catch (e) {
      console.error('checkout-analytics:', e.message);
      return res.status(500).json({ ok: false });
    }
  };
}

module.exports = { corsPreflight, createHandler, setCors };
