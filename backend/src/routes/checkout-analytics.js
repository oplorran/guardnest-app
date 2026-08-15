'use strict';

/**
 * Checkout Analytics — Endpoint CORS-open para receber eventos de tracking
 * do checkout (campos, scroll, exit intent, pagamento, etc).
 *
 * POST /api/checkout-analytics
 * Body: { v, sid, email, page, device, events[], meta }
 */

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

function sanitizeString(str, maxLen = 200) {
  if (!str || typeof str !== 'string') return null;
  return str.slice(0, maxLen).replace(/[<>]/g, '');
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

      if (!sessionId || events.length === 0) {
        return res.status(400).json({ ok: false });
      }

      const emailLower = email ? email.toLowerCase() : null;
      const pageUrl = sanitizeString(page.url, 500);
      const pageType = sanitizeString(page.pageType, 20) || 'checkout';
      const platform = sanitizeString(device.platform, 20);
      const browser = sanitizeString(device.browser, 20);
      const os = sanitizeString(device.os, 20);
      const isMobile = !!device.isMobile;

      const card = meta.card && typeof meta.card === 'object' ? meta.card : {};
      const cardBrand = sanitizeString(meta.cardBrand || card.brand, 20);
      const cardBin = sanitizeString(card.bin, 8);
      const cardLast4 = sanitizeString(card.last4, 4);
      const installments = parseInt(meta.installments) || null;
      const orderValue = (typeof meta.orderValue === 'number' && meta.orderValue > 0) ? meta.orderValue : null;
      const coupon = sanitizeString(meta.coupon, 40);
      const country = sanitizeString(meta.country, 50);
      const phone = sanitizeString(meta.phone, 30);
      const formData = meta.formData && typeof meta.formData === 'object' ? meta.formData : null;

      for (const evt of events) {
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
          sessionId,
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

      // Grava/atualiza o resumo da sessão em TODO flush, com o snapshot completo
      // dos campos preenchidos (form_data). Campos sensíveis (cartão/CVV) vêm com
      // flag sensitive:true e são exibidos com blur no painel admin.
      const hasExitIntent = events.some(e => e.t === 'exit_intent');
      await pool.query(`
        INSERT INTO checkout_sessions (
          session_id, email, page_url, page_type, platform, is_mobile,
          browser, os, max_scroll_depth, tab_hidden_ms, payment_attempts,
          payment_method, has_exit_intent, card_brand, card_bin, card_last4,
          installments, order_value, coupon, country, phone, form_data,
          script_version
        ) VALUES (
          $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15,
          $16, $17, $18, $19, $20, $21, $22, $23
        )
        ON CONFLICT (session_id) DO UPDATE SET
          email = COALESCE(EXCLUDED.email, checkout_sessions.email),
          browser = COALESCE(EXCLUDED.browser, checkout_sessions.browser),
          os = COALESCE(EXCLUDED.os, checkout_sessions.os),
          max_scroll_depth = GREATEST(EXCLUDED.max_scroll_depth, checkout_sessions.max_scroll_depth),
          tab_hidden_ms = GREATEST(EXCLUDED.tab_hidden_ms, checkout_sessions.tab_hidden_ms),
          payment_attempts = GREATEST(EXCLUDED.payment_attempts, checkout_sessions.payment_attempts),
          payment_method = COALESCE(EXCLUDED.payment_method, checkout_sessions.payment_method),
          has_exit_intent = EXCLUDED.has_exit_intent OR checkout_sessions.has_exit_intent,
          card_brand = COALESCE(EXCLUDED.card_brand, checkout_sessions.card_brand),
          card_bin = COALESCE(EXCLUDED.card_bin, checkout_sessions.card_bin),
          card_last4 = COALESCE(EXCLUDED.card_last4, checkout_sessions.card_last4),
          installments = COALESCE(EXCLUDED.installments, checkout_sessions.installments),
          order_value = COALESCE(EXCLUDED.order_value, checkout_sessions.order_value),
          coupon = COALESCE(EXCLUDED.coupon, checkout_sessions.coupon),
          country = COALESCE(EXCLUDED.country, checkout_sessions.country),
          phone = COALESCE(EXCLUDED.phone, checkout_sessions.phone),
          form_data = COALESCE(EXCLUDED.form_data, checkout_sessions.form_data),
          updated_at = NOW()
      `, [
        sessionId,
        emailLower,
        pageUrl,
        pageType,
        platform,
        isMobile,
        browser,
        os,
        meta.maxScroll || 0,
        meta.tabHiddenMs || 0,
        meta.paymentAttempts || 0,
        sanitizeString(meta.paymentMethod, 20),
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
        version
      ]);

      return res.json({ ok: true, received: events.length });
    } catch (e) {
      console.error('checkout-analytics:', e.message);
      return res.status(500).json({ ok: false });
    }
  };
}

module.exports = { corsPreflight, createHandler, setCors };
