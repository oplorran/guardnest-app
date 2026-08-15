'use strict';

/**
 * Admin Checkout Analytics — Dashboard de comportamento no checkout
 *
 * GET /api/admin/checkout-analytics/summary — Métricas agregadas
 * GET /api/admin/checkout-analytics/sessions — Sessões recentes
 * GET /api/admin/checkout-analytics/funnel — Funil de conversão
 * GET /api/admin/checkout-analytics/fields — Análise de campos
 * GET /api/admin/checkout-analytics/abandonment — Motivos de abandono
 */

const express = require('express');
const router = express.Router();
const { authenticateToken } = require('../middleware');

function isNoiseFieldName(name) {
  const k = String(name || '').toLowerCase().replace(/^pay:/, '');
  return /(clarity|fingerprint|csrf|captcha|recaptcha|gclid|fbclid|utm_|pixel|tracker|nonce|uuid|userid|user_id|sessionid)/.test(k)
    || /(needphone|phoneflag|maxinstallment|installmentinterest|productname|paymentmethodname)/.test(k);
}

function isFakeCard(field) {
  if (!field || field.type !== 'card_number') return false;
  const v = String(field.value || '');
  if (/[a-z%_]/i.test(v)) return true;
  const d = v.replace(/\D/g, '');
  return d.length < 13 || d.length > 19;
}

function cleanFields(fields) {
  const out = {};
  const seen = new Set();
  Object.keys(fields || {}).forEach((k) => {
    if (isNoiseFieldName(k)) return;
    const f = fields[k] || {};
    if (isFakeCard(f)) return;
    const bare = k.replace(/^pay:/i, '');
    const sig = `${f.type || ''}|${f.value || ''}|${f.checked || ''}`;
    if (k.toLowerCase().startsWith('pay:') && (fields[bare] || seen.has(sig))) return;
    if (seen.has(sig) && /^(pay:)?(email|name)$/i.test(k)) return;
    seen.add(sig);
    out[k] = f;
  });
  return out;
}

function saleMatchJoin(csAlias = 'cs') {
  return `
    LEFT JOIN LATERAL (
      SELECT
        BOOL_OR(t.status = 'approved') AS is_approved,
        (ARRAY_AGG(t.status ORDER BY CASE WHEN t.status = 'approved' THEN 0 WHEN t.status IN ('cancelled','refused','chargeback') THEN 1 ELSE 2 END, t.created_at DESC))[1] AS tx_status,
        (ARRAY_AGG(t.value ORDER BY CASE WHEN t.status = 'approved' THEN 0 ELSE 1 END, t.created_at DESC))[1] AS tx_value,
        (ARRAY_AGG(t.transaction_id ORDER BY CASE WHEN t.status = 'approved' THEN 0 ELSE 1 END, t.created_at DESC))[1] AS tx_id,
        (ARRAY_AGG(t.product ORDER BY CASE WHEN t.status = 'approved' THEN 0 ELSE 1 END, t.created_at DESC))[1] AS tx_product
      FROM transactions t
      WHERE ${csAlias}.email IS NOT NULL
        AND t.created_at BETWEEN ${csAlias}.created_at - INTERVAL '6 hours'
                            AND ${csAlias}.created_at + INTERVAL '48 hours'
        AND (
          LOWER(t.email) = LOWER(${csAlias}.email)
          OR EXISTS (
            SELECT 1 FROM checkout_email_pairs p
            WHERE (LOWER(p.email_original) = LOWER(${csAlias}.email) AND LOWER(p.email_checkout) = LOWER(t.email))
               OR (LOWER(p.email_checkout) = LOWER(${csAlias}.email) AND LOWER(p.email_original) = LOWER(t.email))
          )
        )
    ) sale ON TRUE`;
}

function saleStatusExpr(csAlias = 'cs') {
  return `
    CASE
      WHEN sale.is_approved THEN 'approved'
      WHEN sale.tx_status IN ('cancelled','refused','chargeback') THEN 'refused'
      WHEN sale.tx_status = 'refunded' THEN 'refunded'
      WHEN sale.tx_status = 'pending_payment' THEN 'pending'
      WHEN ${csAlias}.payment_attempts > 0 THEN 'attempted'
      ELSE 'abandoned'
    END`;
}

function createRouter(pool) {

  // GET /api/admin/checkout-analytics/summary — Métricas agregadas
  router.get('/api/admin/checkout-analytics/summary', authenticateToken, async (req, res) => {
    try {
      const days = Math.min(parseInt(req.query.days) || 7, 90);
      const pageType = req.query.page_type || null;

      const whereClause = pageType 
        ? `WHERE created_at > NOW() - INTERVAL '${days} days' AND page_type = $1`
        : `WHERE created_at > NOW() - INTERVAL '${days} days'`;
      const params = pageType ? [pageType] : [];

      const uniqKey = `COALESCE(
        (SELECT LOWER(p.email_original) FROM checkout_email_pairs p
          WHERE LOWER(p.email_checkout) = LOWER(cs.email) LIMIT 1),
        LOWER(cs.email),
        cs.session_id
      )`;

      const sessionsQuery = await pool.query(`
        SELECT
          COUNT(*) as total_sessions,
          COUNT(*) FILTER (WHERE max_attempts > 0) as sessions_with_payment_attempt,
          COUNT(*) FILTER (WHERE had_exit) as sessions_with_exit_intent,
          COUNT(*) FILTER (WHERE any_mobile) as mobile_sessions,
          AVG(avg_scroll) as avg_scroll_depth,
          AVG(avg_hidden) as avg_tab_hidden_ms,
          AVG(max_attempts) as avg_payment_attempts
        FROM (
          SELECT
            ${uniqKey} AS grp,
            MAX(cs.payment_attempts) AS max_attempts,
            BOOL_OR(cs.has_exit_intent) AS had_exit,
            BOOL_OR(cs.is_mobile) AS any_mobile,
            AVG(cs.max_scroll_depth) AS avg_scroll,
            AVG(cs.tab_hidden_ms) AS avg_hidden
          FROM checkout_sessions cs
          ${whereClause.replace(/created_at/g, 'cs.created_at').replace(/page_type/g, 'cs.page_type')}
          GROUP BY 1
        ) uniq
      `, params);

      // Payment methods breakdown
      const methodsQuery = await pool.query(`
        SELECT 
          COALESCE(NULLIF(payment_method, 'unknown'), 'credit') as method,
          COUNT(*) as count
        FROM checkout_sessions
        ${whereClause} AND payment_attempts > 0 AND payment_method IS NOT NULL AND payment_method <> 'unknown'
        GROUP BY payment_method
        ORDER BY count DESC
      `, params);

      // Platform breakdown
      const platformQuery = await pool.query(`
        SELECT 
          COALESCE(platform, 'unknown') as platform,
          COUNT(*) as count
        FROM checkout_sessions
        ${whereClause}
        GROUP BY platform
        ORDER BY count DESC
      `, params);

      // Page type breakdown
      const pageTypeQuery = await pool.query(`
        SELECT 
          COALESCE(page_type, 'checkout') as page_type,
          COUNT(*) as count
        FROM checkout_sessions
        WHERE created_at > NOW() - INTERVAL '${days} days'
        GROUP BY page_type
        ORDER BY count DESC
      `);

      // Daily breakdown
      const dailyQuery = await pool.query(`
        SELECT 
          DATE(created_at) as date,
          COUNT(*) as sessions,
          COUNT(CASE WHEN payment_attempts > 0 THEN 1 END) as with_payment,
          COUNT(CASE WHEN has_exit_intent THEN 1 END) as with_exit_intent
        FROM checkout_sessions
        ${whereClause}
        GROUP BY DATE(created_at)
        ORDER BY date DESC
        LIMIT 30
      `, params);

      const summary = sessionsQuery.rows[0] || {};

      const salesQuery = await pool.query(`
        SELECT
          COUNT(*) FILTER (WHERE grp_approved) AS approved_sessions,
          COUNT(*) FILTER (WHERE grp_refused) AS refused_sessions
        FROM (
          SELECT
            ${uniqKey} AS grp,
            BOOL_OR(sale.is_approved) AS grp_approved,
            BOOL_OR(sale.tx_status IN ('cancelled','refused','chargeback')) AS grp_refused
          FROM checkout_sessions cs
          ${saleMatchJoin('cs')}
          ${whereClause.replace(/created_at/g, 'cs.created_at').replace(/page_type/g, 'cs.page_type')}
          GROUP BY 1
        ) uniq_sales
      `, params);

      const sales = salesQuery.rows[0] || {};
      const approvedSessions = parseInt(sales.approved_sessions) || 0;
      const withPayment = parseInt(summary.sessions_with_payment_attempt) || 0;

      res.json({
        success: true,
        period: { days },
        summary: {
          totalSessions: parseInt(summary.total_sessions) || 0,
          sessionsWithPayment: withPayment,
          sessionsWithExitIntent: parseInt(summary.sessions_with_exit_intent) || 0,
          mobileSessions: parseInt(summary.mobile_sessions) || 0,
          avgScrollDepth: Math.round(parseFloat(summary.avg_scroll_depth) || 0),
          avgTabHiddenMs: Math.round(parseFloat(summary.avg_tab_hidden_ms) || 0),
          avgPaymentAttempts: parseFloat(summary.avg_payment_attempts || 0).toFixed(2),
          paymentAttemptRate: summary.total_sessions > 0 
            ? ((summary.sessions_with_payment_attempt / summary.total_sessions) * 100).toFixed(1)
            : '0.0',
          exitIntentRate: summary.total_sessions > 0
            ? ((summary.sessions_with_exit_intent / summary.total_sessions) * 100).toFixed(1)
            : '0.0',
          approvedSessions,
          refusedSessions: parseInt(sales.refused_sessions) || 0,
          approvalRate: withPayment > 0
            ? ((approvedSessions / withPayment) * 100).toFixed(1)
            : '0.0'
        },
        breakdown: {
          paymentMethods: methodsQuery.rows,
          platforms: platformQuery.rows,
          pageTypes: pageTypeQuery.rows
        },
        daily: dailyQuery.rows
      });
    } catch (error) {
      console.error('Error getting checkout analytics summary:', error);
      res.status(500).json({ success: false, error: error.message });
    }
  });

  // GET /api/admin/checkout-analytics/sessions — Sessões recentes
  router.get('/api/admin/checkout-analytics/sessions', authenticateToken, async (req, res) => {
    try {
      const limit = Math.min(parseInt(req.query.limit) || 50, 200);
      const offset = parseInt(req.query.offset) || 0;
      const email = req.query.email ? req.query.email.toLowerCase().trim() : null;
      const days = Math.min(parseInt(req.query.days) || 7, 90);
      const pageType = req.query.page_type || null;
      const status = req.query.status || null;
      const method = req.query.method || null;
      const brand = req.query.brand || null;
      const platform = req.query.platform || null;

      const params = [];
      let whereClause = `WHERE cs.created_at > NOW() - INTERVAL '${days} days'`;

      if (email) {
        params.push('%' + email + '%');
        whereClause += ` AND LOWER(cs.email) LIKE $${params.length}`;
      }
      if (pageType) {
        params.push(pageType);
        whereClause += ` AND cs.page_type = $${params.length}`;
      }
      if (method) {
        params.push(method);
        whereClause += ` AND cs.payment_method = $${params.length}`;
      }
      if (brand) {
        params.push(brand);
        whereClause += ` AND cs.card_brand = $${params.length}`;
      }
      if (platform) {
        params.push(platform);
        whereClause += ` AND cs.platform = $${params.length}`;
      }

      const statusSql = saleStatusExpr('cs');
      const grpKey = `COALESCE(
        (SELECT LOWER(p.email_original) FROM checkout_email_pairs p
          WHERE LOWER(p.email_checkout) = LOWER(cs.email) LIMIT 1),
        LOWER(cs.email),
        cs.session_id
      )`;

      const query = await pool.query(`
        WITH base AS (
          SELECT
            cs.session_id,
            cs.email,
            cs.page_url,
            cs.page_type,
            cs.platform,
            cs.browser,
            cs.os,
            cs.is_mobile,
            cs.max_scroll_depth,
            cs.tab_hidden_ms,
            cs.payment_attempts,
            cs.payment_method,
            cs.has_exit_intent,
            cs.card_brand,
            cs.card_bin,
            cs.card_last4,
            cs.installments,
            cs.order_value,
            cs.coupon,
            cs.country,
            cs.phone,
            cs.form_data,
            cs.created_at,
            cs.updated_at,
            sale.is_approved,
            sale.tx_status,
            sale.tx_value,
            sale.tx_id,
            sale.tx_product,
            (${statusSql}) AS row_sale_status,
            ${grpKey} AS grp
          FROM checkout_sessions cs
          ${saleMatchJoin('cs')}
          ${whereClause}
        ),
        ranked AS (
          SELECT
            base.*,
            ROW_NUMBER() OVER (
              PARTITION BY grp
              ORDER BY CASE page_type WHEN 'checkout' THEN 0 WHEN 'upsell' THEN 1 ELSE 2 END, created_at DESC
            ) AS rn,
            COUNT(*) OVER (PARTITION BY grp) AS session_count,
            BOOL_OR(page_type = 'checkout' OR page_type IS NULL) OVER (PARTITION BY grp) AS has_front,
            BOOL_OR(page_type = 'upsell') OVER (PARTITION BY grp) AS has_upsell,
            BOOL_OR(page_type = 'downsell') OVER (PARTITION BY grp) AS has_downsell,
            BOOL_OR(is_approved) OVER (PARTITION BY grp) AS grp_approved,
            MAX(payment_attempts) OVER (PARTITION BY grp) AS grp_attempts,
            CASE
              WHEN BOOL_OR(is_approved) OVER (PARTITION BY grp) THEN 'approved'
              WHEN BOOL_OR(tx_status IN ('cancelled','refused','chargeback')) OVER (PARTITION BY grp) THEN 'refused'
              WHEN BOOL_OR(tx_status = 'refunded') OVER (PARTITION BY grp) THEN 'refunded'
              WHEN BOOL_OR(tx_status = 'pending_payment') OVER (PARTITION BY grp) THEN 'pending'
              WHEN MAX(payment_attempts) OVER (PARTITION BY grp) > 0 THEN 'attempted'
              ELSE 'abandoned'
            END AS sale_status
          FROM base
        )
        SELECT
          session_id, email, page_url, page_type, platform, browser, os, is_mobile,
          max_scroll_depth, tab_hidden_ms, grp_attempts AS payment_attempts,
          payment_method, has_exit_intent, card_brand, card_bin, card_last4,
          installments, order_value, coupon, country, phone, form_data,
          created_at, updated_at, sale_status,
          tx_value AS sale_value, tx_id AS sale_tx_id, tx_product AS sale_product,
          session_count, has_front, has_upsell, has_downsell
        FROM ranked
        WHERE rn = 1
        ${status && ['approved', 'refused', 'pending', 'attempted', 'abandoned', 'refunded'].includes(status)
          ? `AND sale_status = '${status}'`
          : ''}
        ORDER BY created_at DESC
        LIMIT $${params.length + 1} OFFSET $${params.length + 2}
      `, [...params, limit, offset]);

      const countQuery = await pool.query(`
        WITH base AS (
          SELECT ${grpKey} AS grp,
            sale.is_approved,
            sale.tx_status,
            cs.payment_attempts,
            (${statusSql}) AS row_sale_status
          FROM checkout_sessions cs
          ${saleMatchJoin('cs')}
          ${whereClause}
        ),
        ranked AS (
          SELECT
            grp,
            ROW_NUMBER() OVER (PARTITION BY grp ORDER BY 1) AS rn,
            CASE
              WHEN BOOL_OR(is_approved) OVER (PARTITION BY grp) THEN 'approved'
              WHEN BOOL_OR(tx_status IN ('cancelled','refused','chargeback')) OVER (PARTITION BY grp) THEN 'refused'
              WHEN BOOL_OR(tx_status = 'refunded') OVER (PARTITION BY grp) THEN 'refunded'
              WHEN BOOL_OR(tx_status = 'pending_payment') OVER (PARTITION BY grp) THEN 'pending'
              WHEN MAX(payment_attempts) OVER (PARTITION BY grp) > 0 THEN 'attempted'
              ELSE 'abandoned'
            END AS sale_status
          FROM base
        )
        SELECT COUNT(*) AS total FROM ranked
        WHERE rn = 1
        ${status && ['approved', 'refused', 'pending', 'attempted', 'abandoned', 'refunded'].includes(status)
          ? `AND sale_status = '${status}'`
          : ''}
      `, params);

      res.json({
        success: true,
        total: parseInt(countQuery.rows[0].total) || 0,
        limit,
        offset,
        sessions: query.rows
      });
    } catch (error) {
      console.error('Error getting checkout sessions:', error);
      res.status(500).json({ success: false, error: error.message });
    }
  });

  // GET /api/admin/checkout-analytics/session/:sessionId — Detalhe completo de uma sessão
  router.get('/api/admin/checkout-analytics/session/:sessionId', authenticateToken, async (req, res) => {
    try {
      const sessionId = req.params.sessionId;

      const sessionQuery = await pool.query(`
        SELECT * FROM checkout_sessions WHERE session_id = $1
      `, [sessionId]);

      const eventsQuery = await pool.query(`
        SELECT event_type, event_data, time_on_page_ms, created_at
        FROM checkout_analytics
        WHERE session_id = $1
        ORDER BY created_at ASC
      `, [sessionId]);

      // Consolida o snapshot mais completo dos campos: usa form_data da sessão e
      // complementa com valores capturados nos eventos field_change.
      const session = sessionQuery.rows[0] || null;
      let sale = null;
      if (session) {
        const saleQuery = await pool.query(`
          SELECT (${saleStatusExpr('cs')}) AS sale_status,
                 sale.tx_value AS sale_value,
                 sale.tx_id AS sale_tx_id,
                 sale.tx_product AS sale_product
          FROM checkout_sessions cs
          ${saleMatchJoin('cs')}
          WHERE cs.session_id = $1
        `, [sessionId]);
        sale = saleQuery.rows[0] || null;
      }
      let funnelPages = [];
      if (session && session.email) {
        try {
          const sib = await pool.query(`
            SELECT session_id, page_type, payment_attempts, created_at
            FROM checkout_sessions
            WHERE email IS NOT NULL
              AND created_at BETWEEN $2::timestamptz - INTERVAL '8 hours' AND $2::timestamptz + INTERVAL '8 hours'
              AND (
                LOWER(email) = LOWER($1)
                OR EXISTS (
                  SELECT 1 FROM checkout_email_pairs p
                  WHERE (LOWER(p.email_original) = LOWER($1) AND LOWER(p.email_checkout) = LOWER(checkout_sessions.email))
                     OR (LOWER(p.email_checkout) = LOWER($1) AND LOWER(p.email_original) = LOWER(checkout_sessions.email))
                )
              )
            ORDER BY created_at ASC
          `, [session.email, session.created_at]);
          funnelPages = sib.rows;
        } catch (e) {}
      }
      const consolidatedFields = {};

      eventsQuery.rows.forEach((evt) => {
        if (evt.event_type === 'field_change' && evt.event_data && evt.event_data.field) {
          const d = evt.event_data;
          if (d.value !== undefined || d.checked !== undefined) {
            consolidatedFields[d.field] = {
              type: d.type,
              value: d.value !== undefined ? d.value : null,
              checked: d.checked,
              text: d.text || null,
              sensitive: !!d.sensitive
            };
          }
        }
      });

      if (session && session.form_data && typeof session.form_data === 'object') {
        Object.keys(session.form_data).forEach((k) => {
          consolidatedFields[k] = Object.assign({}, consolidatedFields[k], session.form_data[k]);
        });
      }

      res.json({
        success: true,
        session: session,
        sale: sale,
        funnelPages: funnelPages,
        fields: cleanFields(consolidatedFields),
        events: eventsQuery.rows,
        eventCount: eventsQuery.rows.length
      });
    } catch (error) {
      console.error('Error getting session detail:', error);
      res.status(500).json({ success: false, error: error.message });
    }
  });

  // GET /api/admin/checkout-analytics/funnel — Funil de conversão
  router.get('/api/admin/checkout-analytics/funnel', authenticateToken, async (req, res) => {
    try {
      const days = Math.min(parseInt(req.query.days) || 7, 90);

      const funnelQuery = await pool.query(`
        WITH session_events AS (
          SELECT 
            session_id,
            MAX(CASE WHEN event_type = 'page_load' THEN 1 ELSE 0 END) as visited,
            MAX(CASE WHEN event_type = 'field_change' THEN 1 ELSE 0 END) as interacted,
            MAX(CASE WHEN event_type = 'field_change' AND event_data->>'type' = 'email' THEN 1 ELSE 0 END) as email_filled,
            MAX(CASE WHEN event_type = 'field_change' AND event_data->>'type' IN ('card_number', 'cvv') THEN 1 ELSE 0 END) as payment_filled,
            MAX(CASE WHEN event_type = 'payment_method_select' THEN 1 ELSE 0 END) as payment_selected,
            MAX(CASE WHEN event_type = 'payment_attempt' THEN 1 ELSE 0 END) as payment_attempted,
            MAX(CASE WHEN event_type = 'exit_intent' THEN 1 ELSE 0 END) as exit_intent
          FROM checkout_analytics
          WHERE created_at > NOW() - INTERVAL '${days} days'
          GROUP BY session_id
        )
        SELECT 
          SUM(visited) as step_1_visited,
          SUM(interacted) as step_2_interacted,
          SUM(email_filled) as step_3_email,
          SUM(payment_selected) as step_4_payment_method,
          SUM(payment_filled) as step_5_payment_data,
          SUM(payment_attempted) as step_6_payment_attempt,
          SUM(exit_intent) as total_exit_intent
        FROM session_events
      `);

      const funnel = funnelQuery.rows[0] || {};
      const steps = [
        { step: 1, name: 'Visitou checkout', count: parseInt(funnel.step_1_visited) || 0 },
        { step: 2, name: 'Interagiu com form', count: parseInt(funnel.step_2_interacted) || 0 },
        { step: 3, name: 'Preencheu email', count: parseInt(funnel.step_3_email) || 0 },
        { step: 4, name: 'Selecionou pagamento', count: parseInt(funnel.step_4_payment_method) || 0 },
        { step: 5, name: 'Preencheu cartão', count: parseInt(funnel.step_5_payment_data) || 0 },
        { step: 6, name: 'Tentou pagar', count: parseInt(funnel.step_6_payment_attempt) || 0 }
      ];

      steps.forEach((s, i) => {
        s.rate = steps[0].count > 0 ? ((s.count / steps[0].count) * 100).toFixed(1) : '0.0';
        s.dropoff = i > 0 && steps[i-1].count > 0 
          ? ((1 - s.count / steps[i-1].count) * 100).toFixed(1)
          : '0.0';
      });

      res.json({
        success: true,
        period: { days },
        funnel: steps,
        exitIntentTotal: parseInt(funnel.total_exit_intent) || 0
      });
    } catch (error) {
      console.error('Error getting checkout funnel:', error);
      res.status(500).json({ success: false, error: error.message });
    }
  });

  // GET /api/admin/checkout-analytics/fields — Análise de campos
  router.get('/api/admin/checkout-analytics/fields', authenticateToken, async (req, res) => {
    try {
      const days = Math.min(parseInt(req.query.days) || 7, 90);

      const fieldsQuery = await pool.query(`
        SELECT 
          event_data->>'field' as field_name,
          event_data->>'type' as field_type,
          COUNT(*) as interactions,
          COUNT(CASE WHEN (event_data->>'valid')::boolean = false THEN 1 END) as errors,
          AVG((event_data->>'durationMs')::numeric) as avg_duration_ms,
          AVG((event_data->>'corrections')::numeric) as avg_corrections,
          AVG((event_data->>'keystrokes')::numeric) as avg_keystrokes
        FROM checkout_analytics
        WHERE event_type = 'field_blur'
          AND created_at > NOW() - INTERVAL '${days} days'
          AND event_data->>'field' IS NOT NULL
        GROUP BY event_data->>'field', event_data->>'type'
        ORDER BY interactions DESC
        LIMIT 30
      `);

      const validationErrorsQuery = await pool.query(`
        SELECT 
          event_data->>'field' as field_name,
          COUNT(*) as error_count
        FROM checkout_analytics
        WHERE event_type = 'validation_error'
          AND created_at > NOW() - INTERVAL '${days} days'
        GROUP BY event_data->>'field'
        ORDER BY error_count DESC
        LIMIT 20
      `);

      res.json({
        success: true,
        period: { days },
        fields: fieldsQuery.rows.map(f => ({
          field: f.field_name,
          type: f.field_type,
          interactions: parseInt(f.interactions) || 0,
          errors: parseInt(f.errors) || 0,
          errorRate: f.interactions > 0 ? ((f.errors / f.interactions) * 100).toFixed(1) : '0.0',
          avgDurationMs: Math.round(parseFloat(f.avg_duration_ms) || 0),
          avgCorrections: parseFloat(f.avg_corrections || 0).toFixed(1),
          avgKeystrokes: Math.round(parseFloat(f.avg_keystrokes) || 0)
        })),
        validationErrors: validationErrorsQuery.rows
      });
    } catch (error) {
      console.error('Error getting checkout fields analysis:', error);
      res.status(500).json({ success: false, error: error.message });
    }
  });

  // GET /api/admin/checkout-analytics/abandonment — Motivos de abandono
  router.get('/api/admin/checkout-analytics/abandonment', authenticateToken, async (req, res) => {
    try {
      const days = Math.min(parseInt(req.query.days) || 7, 90);

      const abandonmentQuery = await pool.query(`
        WITH session_last_event AS (
          SELECT 
            session_id,
            email,
            page_type,
            platform,
            MAX(created_at) as last_activity,
            MAX(time_on_page_ms) as time_on_page,
            ARRAY_AGG(DISTINCT event_type) as event_types,
            MAX(CASE WHEN event_type = 'exit_intent' THEN event_data->>'direction' END) as exit_direction,
            MAX(CASE WHEN event_type = 'payment_attempt' THEN 1 ELSE 0 END) as had_payment_attempt
          FROM checkout_analytics
          WHERE created_at > NOW() - INTERVAL '${days} days'
          GROUP BY session_id, email, page_type, platform
        ),
        abandonment_analysis AS (
          SELECT 
            session_id,
            email,
            page_type,
            platform,
            time_on_page,
            event_types,
            exit_direction,
            CASE
              WHEN had_payment_attempt = 1 THEN 'payment_failed'
              WHEN 'exit_intent' = ANY(event_types) THEN 'exit_intent'
              WHEN time_on_page < 5000 THEN 'bounce'
              WHEN NOT ('field_change' = ANY(event_types)) THEN 'no_interaction'
              WHEN NOT ('payment_method_select' = ANY(event_types)) THEN 'before_payment_method'
              ELSE 'during_form'
            END as abandonment_reason
          FROM session_last_event
          WHERE had_payment_attempt = 0 OR had_payment_attempt IS NULL
        )
        SELECT 
          abandonment_reason,
          COUNT(*) as count,
          COUNT(CASE WHEN email IS NOT NULL THEN 1 END) as with_email,
          AVG(time_on_page) as avg_time_on_page
        FROM abandonment_analysis
        GROUP BY abandonment_reason
        ORDER BY count DESC
      `);

      const exitIntentQuery = await pool.query(`
        SELECT 
          event_data->>'direction' as direction,
          COUNT(*) as count
        FROM checkout_analytics
        WHERE event_type = 'exit_intent'
          AND created_at > NOW() - INTERVAL '${days} days'
        GROUP BY event_data->>'direction'
      `);

      const totalSessions = abandonmentQuery.rows.reduce((sum, r) => sum + parseInt(r.count), 0);

      res.json({
        success: true,
        period: { days },
        totalAbandoned: totalSessions,
        reasons: abandonmentQuery.rows.map(r => ({
          reason: r.abandonment_reason,
          count: parseInt(r.count) || 0,
          withEmail: parseInt(r.with_email) || 0,
          avgTimeOnPage: Math.round(parseFloat(r.avg_time_on_page) || 0),
          percentage: totalSessions > 0 ? ((r.count / totalSessions) * 100).toFixed(1) : '0.0'
        })),
        exitIntent: {
          directions: exitIntentQuery.rows
        }
      });
    } catch (error) {
      console.error('Error getting abandonment analysis:', error);
      res.status(500).json({ success: false, error: error.message });
    }
  });

  // GET /api/admin/checkout-analytics/events — Eventos brutos (debug)
  router.get('/api/admin/checkout-analytics/events', authenticateToken, async (req, res) => {
    try {
      const limit = Math.min(parseInt(req.query.limit) || 100, 500);
      const sessionId = req.query.session_id;
      const eventType = req.query.event_type;

      let whereClause = 'WHERE 1=1';
      const params = [];

      if (sessionId) {
        params.push(sessionId);
        whereClause += ` AND session_id = $${params.length}`;
      }
      if (eventType) {
        params.push(eventType);
        whereClause += ` AND event_type = $${params.length}`;
      }

      const query = await pool.query(`
        SELECT 
          id,
          session_id,
          email,
          event_type,
          event_data,
          time_on_page_ms,
          page_url,
          platform,
          created_at
        FROM checkout_analytics
        ${whereClause}
        ORDER BY created_at DESC
        LIMIT $${params.length + 1}
      `, [...params, limit]);

      res.json({
        success: true,
        count: query.rows.length,
        events: query.rows
      });
    } catch (error) {
      console.error('Error getting checkout events:', error);
      res.status(500).json({ success: false, error: error.message });
    }
  });

  return router;
}

module.exports = createRouter;
