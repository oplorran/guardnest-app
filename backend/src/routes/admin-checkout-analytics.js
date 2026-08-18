'use strict';

/**
 * Admin Checkout Analytics — Dashboard de comportamento no checkout
 *
 * GET /api/admin/checkout-analytics/summary — Métricas agregadas
 * GET /api/admin/checkout-analytics/sessions — Sessões recentes
 * GET /api/admin/checkout-analytics/export.csv — Dump completo (admin)
 * GET /api/admin/checkout-analytics/funnel — Funil de conversão
 * GET /api/admin/checkout-analytics/fields — Análise de campos
 * GET /api/admin/checkout-analytics/abandonment — Motivos de abandono
 * GET /api/admin/checkout-analytics/bins — Análise de BINs problemáticos
 * GET /api/admin/checkout-analytics/live — Sessões ativas em tempo real
 * GET /api/admin/checkout-analytics/fraud — Detecção de fraude
 * GET /api/admin/checkout-analytics/cohort — Cohort de clientes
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

// RÁPIDO: lê o match já resolvido em background (colunas sale_* em checkout_sessions).
// Mantém o alias "sale" e os mesmos campos, então nenhuma query precisa mudar.
function saleMatchJoin(csAlias = 'cs') {
  return `
    LEFT JOIN LATERAL (
      SELECT
        ${csAlias}.sale_is_approved AS is_approved,
        ${csAlias}.sale_tx_status AS tx_status,
        ${csAlias}.sale_tx_value AS tx_value,
        ${csAlias}.sale_tx_id AS tx_id,
        ${csAlias}.sale_tx_product AS tx_product
    ) sale ON TRUE`;
}

// PESADO: match real contra a tabela transactions. Usado só pelo resolver em background.
function saleMatchJoinHeavy(csAlias = 'cs') {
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

// RÁPIDO: usa a chave de dedup já resolvida em background.
function grpKeySql(alias = 'cs') {
  return `COALESCE(${alias}.grp_key, ${alias}.session_id)`;
}

// PESADO: cálculo real da chave de dedup. Usado só pelo resolver em background.
function grpKeyHeavy(alias = 'cs') {
  return `COALESCE(
    (SELECT LOWER(p.email_original) FROM checkout_email_pairs p
      WHERE LOWER(p.email_checkout) = LOWER(${alias}.email) LIMIT 1),
    NULLIF(LOWER(${alias}.email), ''),
    CASE WHEN ${alias}.card_bin IS NOT NULL AND ${alias}.card_last4 IS NOT NULL
      THEN 'card:' || ${alias}.card_bin || ${alias}.card_last4 END,
    CASE WHEN ${alias}.phone IS NOT NULL AND length(regexp_replace(COALESCE(${alias}.phone, ''), '\\D', '', 'g')) >= 8
      THEN 'phone:' || regexp_replace(${alias}.phone, '\\D', '', 'g') END,
    ${alias}.session_id
  )`;
}

function isYmd(d) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(d || ''));
}

function parseDateRange(req) {
  const start = String(req.query.startDate || '').slice(0, 10);
  const end = String(req.query.endDate || '').slice(0, 10);
  if (isYmd(start) && isYmd(end)) return { start, end, days: null };
  const days = Math.min(Math.max(parseInt(req.query.days) || 7, 1), 365);
  return { start: null, end: null, days };
}

function dateClause(range, alias, params) {
  const col = alias ? `${alias}.created_at` : 'created_at';
  if (range.start && range.end) {
    params.push(range.start);
    const a = params.length;
    params.push(range.end);
    const b = params.length;
    // Datas do filtro global são calendário BRT (igual ao resto do admin).
    // Comparar ::date em UTC cortava o dia às 21:00 BRT — a lista "parava" à meia-noite UTC.
    return `${col} >= $${a}::timestamp AT TIME ZONE 'America/Sao_Paulo' AND ${col} < ($${b}::date + INTERVAL '1 day')::timestamp AT TIME ZONE 'America/Sao_Paulo'`;
  }
  return `${col} > NOW() - INTERVAL '${range.days} days'`;
}

const FX_TO_USD = {
  USD: 1, BRL: 0.18, EUR: 1.08, GBP: 1.27, CHF: 1.12,
  PKR: 0.0036, HUF: 0.0028, COP: 0.00024, MXN: 0.055,
  ARS: 0.0008, CLP: 0.00105, PEN: 0.27, CAD: 0.73,
  AUD: 0.66, INR: 0.012, PLN: 0.25, RON: 0.22,
  CZK: 0.043, SEK: 0.095, NOK: 0.093, DKK: 0.145,
  TRY: 0.031, JPY: 0.0065, AED: 0.27, SAR: 0.27
};

function toUsd(amount, currency) {
  const n = parseFloat(amount);
  if (!n) return 0;
  const rate = FX_TO_USD[String(currency || 'USD').toUpperCase()];
  return rate == null ? n : n * rate;
}

function previousRange(range) {
  if (range.start && range.end) {
    const s = new Date(range.start + 'T00:00:00Z');
    const e = new Date(range.end + 'T00:00:00Z');
    const days = Math.round((e - s) / 86400000) + 1;
    const prevEnd = new Date(s);
    prevEnd.setUTCDate(prevEnd.getUTCDate() - 1);
    const prevStart = new Date(prevEnd);
    prevStart.setUTCDate(prevStart.getUTCDate() - days + 1);
    return {
      start: prevStart.toISOString().slice(0, 10),
      end: prevEnd.toISOString().slice(0, 10),
      days: null
    };
  }
  return { start: null, end: null, days: range.days, offsetDays: range.days };
}

function dateClauseOffset(range, alias, params) {
  const col = alias ? `${alias}.created_at` : 'created_at';
  if (range.start && range.end) return dateClause(range, alias, params);
  const days = range.days || 7;
  const offset = range.offsetDays || 0;
  if (offset) {
    return `${col} > NOW() - INTERVAL '${days + offset} days' AND ${col} <= NOW() - INTERVAL '${offset} days'`;
  }
  return `${col} > NOW() - INTERVAL '${days} days'`;
}

function csvEscape(v) {
  if (v == null || v === undefined) return '';
  const s = String(v);
  if (/[",\n\r]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
  return s;
}

function pickFormValue(form, pred) {
  if (!form || typeof form !== 'object') return '';
  for (const [k, v] of Object.entries(form)) {
    if (!v || typeof v !== 'object') continue;
    if (pred(k, v)) return v.value || v.text || '';
  }
  return '';
}

function createRouter(pool) {

  // ── Resolver em background ────────────────────────────────────────────────
  // Faz o match caro (transactions) + dedup uma vez e grava o resultado nas
  // colunas sale_*/grp_key da checkout_sessions. Os endpoints depois só leem
  // essas colunas (join "sale" e grpKeySql viram leitura direta) → milissegundos.
  async function resolveCheckoutSales(windowDays) {
    const win = windowDays ? `WHERE cs2.created_at > NOW() - INTERVAL '${parseInt(windowDays)} days'` : '';
    const sql = `
      UPDATE checkout_sessions cs SET
        grp_key = r.grp,
        sale_is_approved = r.is_approved,
        sale_tx_status = r.tx_status,
        sale_tx_value = r.tx_value,
        sale_tx_id = r.tx_id,
        sale_tx_product = r.tx_product,
        sale_resolved_at = NOW()
      FROM (
        SELECT
          cs2.session_id,
          ${grpKeyHeavy('cs2')} AS grp,
          sale.is_approved, sale.tx_status, sale.tx_value, sale.tx_id, sale.tx_product
        FROM checkout_sessions cs2
        ${saleMatchJoinHeavy('cs2')}
        ${win}
      ) r
      WHERE cs.session_id = r.session_id
        AND (
          cs.grp_key IS DISTINCT FROM r.grp
          OR cs.sale_is_approved IS DISTINCT FROM r.is_approved
          OR cs.sale_tx_status IS DISTINCT FROM r.tx_status
          OR cs.sale_tx_value IS DISTINCT FROM r.tx_value
          OR cs.sale_tx_id IS DISTINCT FROM r.tx_id
          OR cs.sale_resolved_at IS NULL
        )
    `;
    const res = await pool.query(sql);
    return res.rowCount;
  }

  let resolving = false;
  async function runResolve(windowDays, tag) {
    if (resolving) return;
    resolving = true;
    const t0 = Date.now();
    try {
      const n = await resolveCheckoutSales(windowDays);
      if (n) console.log(`[checkout-resolver] ${tag}: ${n} sessões resolvidas em ${Date.now() - t0}ms`);
    } catch (e) {
      console.error('[checkout-resolver] erro:', e.message);
    } finally {
      resolving = false;
    }
  }

  // Backfill completo logo após o boot; depois refresca só a janela recente (onde
  // transações ainda podem chegar) a cada poucos minutos.
  setTimeout(() => runResolve(null, 'backfill inicial'), 8000);
  setInterval(() => runResolve(4, 'refresh 4d'), 2 * 60 * 1000);

  // Permite forçar o resolver manualmente (ex.: após ajustes)
  router.post('/api/admin/checkout-analytics/resolve', authenticateToken, async (req, res) => {
    try {
      const windowDays = req.query.all === '1' ? null : (parseInt(req.query.days) || 4);
      const n = await resolveCheckoutSales(windowDays);
      res.json({ success: true, resolved: n, window: windowDays || 'all' });
    } catch (e) {
      res.status(500).json({ success: false, error: e.message });
    }
  });

  // GET /api/admin/checkout-analytics/summary — Métricas agregadas
  router.get('/api/admin/checkout-analytics/summary', authenticateToken, async (req, res) => {
    try {
      const range = parseDateRange(req);
      const pageType = req.query.page_type || null;
      const params = [];
      let where = 'WHERE ' + dateClause(range, 'cs', params);
      if (pageType) {
        params.push(pageType);
        where += ` AND cs.page_type = $${params.length}`;
      }
      const uniqKey = grpKeySql('cs');

      // Um único scan pesado (saleMatchJoin + dedup por grp) materializado como CTE,
      // do qual derivamos summary, vendas e todos os breakdowns. Antes eram 5 scans
      // sequenciais do mesmo join — principal causa dos ~20s.
      const mainQueryPromise = pool.query(`
        WITH grp AS (
          SELECT
            ${uniqKey} AS grp,
            MAX(cs.payment_method) AS method,
            MAX(cs.card_brand) AS brand,
            MAX(cs.currency) AS currency,
            MAX(cs.payment_attempts) AS max_attempts,
            BOOL_OR(cs.has_exit_intent) AS had_exit,
            BOOL_OR(cs.is_mobile) AS any_mobile,
            AVG(cs.max_scroll_depth) AS avg_scroll,
            AVG(cs.tab_hidden_ms) AS avg_hidden,
            BOOL_OR(sale.is_approved) AS approved,
            BOOL_OR(sale.tx_status IN ('cancelled','refused','chargeback')) AS refused,
            MAX(CASE
              WHEN sale.is_approved AND sale.tx_value ~ '^[0-9]+([.,][0-9]+)?$'
                THEN replace(sale.tx_value, ',', '.')::numeric
              WHEN sale.is_approved THEN cs.order_value
              ELSE NULL
            END) AS approved_value
          FROM checkout_sessions cs
          ${saleMatchJoin('cs')}
          ${where}
          GROUP BY 1
        )
        SELECT
          (SELECT COUNT(*) FROM grp) AS total_sessions,
          (SELECT COUNT(*) FROM grp WHERE max_attempts > 0) AS sessions_with_payment_attempt,
          (SELECT COUNT(*) FROM grp WHERE had_exit) AS sessions_with_exit_intent,
          (SELECT COUNT(*) FROM grp WHERE any_mobile) AS mobile_sessions,
          (SELECT AVG(avg_scroll) FROM grp) AS avg_scroll_depth,
          (SELECT AVG(avg_hidden) FROM grp) AS avg_tab_hidden_ms,
          (SELECT AVG(max_attempts) FROM grp) AS avg_payment_attempts,
          (SELECT COUNT(*) FROM grp WHERE approved) AS approved_sessions,
          (SELECT COUNT(*) FROM grp WHERE refused) AS refused_sessions,
          (SELECT COALESCE(SUM(approved_value) FILTER (WHERE approved), 0) FROM grp) AS approved_revenue,
          (SELECT COALESCE(json_agg(row_to_json(m)), '[]') FROM (
            SELECT COALESCE(NULLIF(method, 'unknown'), 'credit') AS method,
                   COUNT(*) FILTER (WHERE max_attempts > 0) AS attempts,
                   COUNT(*) FILTER (WHERE approved) AS approved
            FROM grp WHERE method IS NOT NULL GROUP BY 1 ORDER BY attempts DESC
          ) m) AS by_method,
          (SELECT COALESCE(json_agg(row_to_json(b)), '[]') FROM (
            SELECT brand,
                   COUNT(*) FILTER (WHERE max_attempts > 0) AS attempts,
                   COUNT(*) FILTER (WHERE approved) AS approved
            FROM grp WHERE brand IS NOT NULL AND brand <> 'unknown' GROUP BY 1 ORDER BY attempts DESC
          ) b) AS by_brand,
          (SELECT COALESCE(json_agg(row_to_json(c)), '[]') FROM (
            SELECT COALESCE(NULLIF(UPPER(currency), ''), 'UNK') AS currency,
                   COUNT(*) AS sessions,
                   COUNT(*) FILTER (WHERE max_attempts > 0) AS attempts,
                   COUNT(*) FILTER (WHERE approved) AS approved,
                   COALESCE(SUM(approved_value) FILTER (WHERE approved), 0) AS revenue
            FROM grp GROUP BY 1 ORDER BY approved DESC, sessions DESC
          ) c) AS by_currency
      `, params);

      const methodsQueryPromise = pool.query(`
        SELECT
          COALESCE(NULLIF(cs.payment_method, 'unknown'), 'credit') as method,
          COUNT(*) as count
        FROM checkout_sessions cs
        ${where} AND cs.payment_attempts > 0 AND cs.payment_method IS NOT NULL AND cs.payment_method <> 'unknown'
        GROUP BY 1
        ORDER BY count DESC
      `, params);

      const platformQueryPromise = pool.query(`
        SELECT COALESCE(cs.platform, 'unknown') as platform, COUNT(*) as count
        FROM checkout_sessions cs
        ${where}
        GROUP BY 1
        ORDER BY count DESC
      `, params);

      const ptParams = [];
      const pageTypeQueryPromise = pool.query(`
        SELECT COALESCE(cs.page_type, 'checkout') as page_type, COUNT(*) as count
        FROM checkout_sessions cs
        WHERE ${dateClause(range, 'cs', ptParams)}
        GROUP BY 1
        ORDER BY count DESC
      `, ptParams);

      const dailyQueryPromise = pool.query(`
        SELECT
          DATE(cs.created_at) as date,
          COUNT(*) as sessions,
          COUNT(CASE WHEN cs.payment_attempts > 0 THEN 1 END) as with_payment,
          COUNT(CASE WHEN cs.has_exit_intent THEN 1 END) as with_exit_intent
        FROM checkout_sessions cs
        ${where}
        GROUP BY 1
        ORDER BY date DESC
        LIMIT 30
      `, params);

      const [mainRes, methodsQuery, platformQuery, pageTypeQuery, dailyQuery] = await Promise.all([
        mainQueryPromise, methodsQueryPromise, platformQueryPromise, pageTypeQueryPromise, dailyQueryPromise
      ]);

      const summary = mainRes.rows[0] || {};
      const sales = summary;
      const byMethodQuery = { rows: summary.by_method || [] };
      const byBrandQuery = { rows: summary.by_brand || [] };
      const byCurrencyQuery = { rows: summary.by_currency || [] };
      const approvedSessions = parseInt(sales.approved_sessions) || 0;
      const withPayment = parseInt(summary.sessions_with_payment_attempt) || 0;
      const approvedRevenue = parseFloat(sales.approved_revenue) || 0;

      const withRate = (rows) => (rows || []).map((r) => {
        const attempts = parseInt(r.attempts) || 0;
        const approved = parseInt(r.approved) || 0;
        return {
          method: r.method || null,
          brand: r.brand || null,
          attempts,
          approved,
          rate: attempts > 0 ? ((approved / attempts) * 100).toFixed(1) : '0.0'
        };
      });

      const byCurrency = (byCurrencyQuery.rows || []).map((r) => {
        const attempts = parseInt(r.attempts) || 0;
        const approved = parseInt(r.approved) || 0;
        const revenue = parseFloat(r.revenue) || 0;
        return {
          currency: r.currency,
          sessions: parseInt(r.sessions) || 0,
          attempts,
          approved,
          rate: attempts > 0 ? ((approved / attempts) * 100).toFixed(1) : '0.0',
          revenue,
          revenueUsd: toUsd(revenue, r.currency)
        };
      });
      const approvedRevenueUsd = byCurrency.reduce((s, r) => s + (r.revenueUsd || 0), 0);

      res.json({
        success: true,
        period: range,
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
            : '0.0',
          approvedRevenue,
          approvedRevenueUsd,
          avgTicket: approvedSessions > 0 ? (approvedRevenue / approvedSessions) : 0,
          avgTicketUsd: approvedSessions > 0 ? (approvedRevenueUsd / approvedSessions) : 0
        },
        breakdown: {
          paymentMethods: methodsQuery.rows,
          platforms: platformQuery.rows,
          pageTypes: pageTypeQuery.rows,
          byMethod: withRate(byMethodQuery.rows),
          byBrand: withRate(byBrandQuery.rows),
          byCurrency
        },
        daily: dailyQuery.rows
      });
    } catch (error) {
      console.error('Error getting checkout analytics summary:', error);
      res.status(500).json({ success: false, error: error.message });
    }
  });

  function buildSessionWhere(req, params) {
    const range = parseDateRange(req);
    const q = (req.query.q || req.query.email || '').toString().trim().toLowerCase();
    const pageType = req.query.page_type || null;
    const method = req.query.method || null;
    const brand = req.query.brand || null;
    const platform = req.query.platform || null;
    let where = 'WHERE ' + dateClause(range, 'cs', params);

    if (q) {
      params.push('%' + q + '%');
      const like = `$${params.length}`;
      const digits = q.replace(/\D/g, '');
      let extra = '';
      if (digits.length >= 3) {
        params.push(digits);
        extra = ` OR cs.card_last4 = $${params.length} OR cs.card_bin LIKE ${like}`;
      }
      where += ` AND (
        LOWER(cs.email) LIKE ${like}
        OR COALESCE(cs.phone, '') LIKE ${like}
        OR COALESCE(cs.country, '') ILIKE ${like}
        OR COALESCE(cs.form_data::text, '') ILIKE ${like}
        ${extra}
      )`;
    }
    if (pageType) { params.push(pageType); where += ` AND cs.page_type = $${params.length}`; }
    if (method) {
      const WALLET = "('apple','apple_pay','gpay','google_pay','googlepay','google pay','apple pay')";
      if (method === 'credit' || method === 'card') {
        // Cartão estrito: precisa de evidência real de cartão (método de cartão,
        // BIN ou bandeira detectada). Aprovadas sem captura ficam só em "Todos".
        where += ` AND LOWER(COALESCE(cs.payment_method, '')) NOT IN ${WALLET}
                   AND LOWER(COALESCE(cs.payment_method, '')) NOT IN ('pix','boleto')
                   AND LOWER(COALESCE(cs.card_brand, '')) <> 'wallet'
                   AND (
                     LOWER(COALESCE(cs.payment_method, '')) IN ('credit','credit_card','card','debit')
                     OR cs.card_bin IS NOT NULL
                     OR (cs.card_brand IS NOT NULL AND LOWER(cs.card_brand) NOT IN ('', 'unknown', 'wallet'))
                   )`;
      } else if (method === 'apple') {
        where += ` AND (LOWER(COALESCE(cs.payment_method, '')) IN ('apple','apple_pay','apple pay')
                   OR (LOWER(COALESCE(cs.card_brand, '')) = 'wallet' AND LOWER(COALESCE(cs.payment_method,'')) NOT LIKE '%g%'))`;
      } else if (method === 'gpay') {
        where += ` AND LOWER(COALESCE(cs.payment_method, '')) IN ('gpay','google_pay','googlepay','google pay')`;
      } else {
        params.push(method); where += ` AND cs.payment_method = $${params.length}`;
      }
    }
    if (brand) { params.push(brand); where += ` AND cs.card_brand = $${params.length}`; }
    if (platform) { params.push(platform); where += ` AND cs.platform = $${params.length}`; }
    const has3ds = String(req.query.has_3ds || '').toLowerCase();
    if (has3ds === 'yes' || has3ds === '1') {
      where += ` AND cs.has_3ds IS TRUE`;
    } else if (has3ds === 'no' || has3ds === '0') {
      where += ` AND COALESCE(cs.has_3ds, FALSE) IS FALSE`;
    }
    const cardEntry = String(req.query.card_entry || '').toLowerCase();
    if (cardEntry && ['typed','paste','autofill','scan','password_manager'].includes(cardEntry)) {
      params.push(cardEntry);
      where += ` AND cs.card_entry = $${params.length}`;
    }
    const inApp = String(req.query.in_app || '').toLowerCase();
    if (inApp === 'yes') where += ` AND cs.in_app_browser IS NOT NULL`;
    else if (inApp === 'no') where += ` AND cs.in_app_browser IS NULL`;
    const buy = String(req.query.buy_trusted || '').toLowerCase();
    if (buy === 'no') where += ` AND cs.buy_trusted IS FALSE`;
    else if (buy === 'yes') where += ` AND cs.buy_trusted IS TRUE`;
    const trans = String(req.query.tds || '').toUpperCase();
    if (['Y','N','A','C','U','R'].includes(trans)) {
      params.push(trans);
      where += ` AND cs.three_ds_trans_status = $${params.length}`;
    }
    const currency = (req.query.currency || '').toString().trim().toUpperCase();
    if (currency && currency.length === 3) {
      params.push(currency);
      where += ` AND UPPER(cs.currency) = $${params.length}`;
    }
    return { where, range, status: req.query.status || null };
  }

  const STATUS_OK = ['approved', 'refused', 'pending', 'attempted', 'abandoned', 'refunded'];

  function rankedCte(where, statusSql) {
    const grpKey = grpKeySql('cs');
    return `
      WITH base AS (
        SELECT
          cs.session_id, cs.email, cs.page_url, cs.page_type, cs.platform, cs.browser, cs.os,
          cs.is_mobile, cs.max_scroll_depth, cs.tab_hidden_ms, cs.payment_attempts, cs.payment_method,
          cs.has_exit_intent, cs.card_brand, cs.card_bin, cs.card_last4, cs.installments, cs.order_value,
          cs.coupon, cs.country, cs.ip_country, cs.phone, cs.form_data, cs.created_at, cs.updated_at,
          cs.currency, cs.gateway_code, cs.gateway_message, cs.has_3ds, cs.three_ds_status,
          cs.three_ds_trans_status, cs.three_ds_source, cs.three_ds_dwell_ms, cs.buy_trusted,
          cs.charge_latency_ms, cs.card_entry, cs.in_app_browser, cs.signals,
          cs.decline_class, cs.duplicate_charge, cs.js_errors, cs.long_tasks, cs.price_mismatch,
          cs.utm_source, cs.utm_medium, cs.utm_campaign, cs.language, cs.timezone,
          sale.is_approved, sale.tx_status, sale.tx_value, sale.tx_id, sale.tx_product,
          (${statusSql}) AS row_sale_status,
          ${grpKey} AS grp
        FROM checkout_sessions cs
        ${saleMatchJoin('cs')}
        ${where}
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
          MAX(payment_attempts) OVER (PARTITION BY grp) AS grp_attempts,
          BOOL_OR(gateway_code IS NOT NULL OR gateway_message IS NOT NULL) OVER (PARTITION BY grp) AS grp_has_reason,
          CASE
            WHEN BOOL_OR(is_approved) OVER (PARTITION BY grp) THEN 'approved'
            WHEN BOOL_OR(tx_status IN ('cancelled','refused','chargeback')) OVER (PARTITION BY grp) THEN 'refused'
            WHEN BOOL_OR(tx_status = 'refunded') OVER (PARTITION BY grp) THEN 'refunded'
            WHEN BOOL_OR(tx_status = 'pending_payment') OVER (PARTITION BY grp) THEN 'pending'
            WHEN MAX(payment_attempts) OVER (PARTITION BY grp) > 0 THEN 'attempted'
            ELSE 'abandoned'
          END AS sale_status
        FROM base
      )`;
  }

  // GET /api/admin/checkout-analytics/sessions — Sessões recentes
  router.get('/api/admin/checkout-analytics/sessions', authenticateToken, async (req, res) => {
    try {
      const limit = Math.min(parseInt(req.query.limit) || 50, 200);
      const offset = parseInt(req.query.offset) || 0;
      const params = [];
      const { where, status } = buildSessionWhere(req, params);
      const statusSql = saleStatusExpr('cs');
      const statusFilter = STATUS_OK.includes(status) ? `AND sale_status = '${status}'` : '';
      const sortMap = {
        created_at: 'created_at DESC',
        created_at_asc: 'created_at ASC',
        attempts: 'payment_attempts DESC NULLS LAST, created_at DESC',
        value: "COALESCE(order_value, NULLIF(replace(COALESCE(tx_value::text, ''), ',', '.'), '')::numeric) DESC NULLS LAST, created_at DESC",
        status: 'sale_status, created_at DESC'
      };
      const orderBy = sortMap[req.query.sort] || sortMap.created_at;

      const cte = rankedCte(where, statusSql);
      const query = await pool.query(`
        ${cte}
        SELECT
          session_id, email, page_url, page_type, platform, browser, os, is_mobile,
          max_scroll_depth, tab_hidden_ms, grp_attempts AS payment_attempts,
          payment_method, has_exit_intent, card_brand, card_bin, card_last4,
          installments, order_value, coupon, country, ip_country, phone, form_data,
          created_at, updated_at, sale_status,
          tx_value AS sale_value, tx_id AS sale_tx_id, tx_product AS sale_product,
          session_count, has_front, has_upsell, has_downsell,
          currency, gateway_code, gateway_message, has_3ds, three_ds_status,
          three_ds_trans_status, three_ds_source, three_ds_dwell_ms, buy_trusted,
          charge_latency_ms, card_entry, in_app_browser, signals,
          decline_class, duplicate_charge, js_errors, long_tasks, price_mismatch,
          utm_source, utm_medium, utm_campaign, language, timezone
        FROM ranked
        WHERE rn = 1 ${statusFilter}
        ORDER BY ${orderBy}
        LIMIT $${params.length + 1} OFFSET $${params.length + 2}
      `, [...params, limit, offset]);

      const countQuery = await pool.query(`
        ${cte}
        SELECT COUNT(*) AS total FROM ranked WHERE rn = 1 ${statusFilter}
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

  // GET /api/admin/checkout-analytics/sessions-stats — KPIs + projeção que seguem os filtros
  router.get('/api/admin/checkout-analytics/sessions-stats', authenticateToken, async (req, res) => {
    try {
      const params = [];
      const { where, status, range } = buildSessionWhere(req, params);
      const statusSql = saleStatusExpr('cs');
      const statusFilter = STATUS_OK.includes(status) ? `AND sale_status = '${status}'` : '';
      const cte = rankedCte(where, statusSql);

      // Contagem que respeita o filtro de status (o "total" que a tabela mostra)
      const totalsQuery = await pool.query(`
        ${cte}
        SELECT COUNT(*) AS total
        FROM ranked
        WHERE rn = 1 ${statusFilter}
      `, params);

      // Aprovação/recusa/tentativas SEM o filtro de status — pra taxa fazer sentido
      // mesmo quando o usuário está vendo só "Aprovadas".
      const baseQuery = await pool.query(`
        ${cte}
        SELECT
          COUNT(*) FILTER (WHERE sale_status = 'approved') AS approved,
          COUNT(*) FILTER (WHERE sale_status = 'refused') AS refused,
          COUNT(*) FILTER (WHERE sale_status = 'refused' AND grp_has_reason) AS refused_with_reason,
          COUNT(*) FILTER (WHERE sale_status = 'attempted' OR grp_attempts > 0) AS attempts,
          COUNT(*) FILTER (WHERE sale_status = 'approved' AND (
            COALESCE(payment_method, '') = ''
            AND card_bin IS NULL
            AND (card_brand IS NULL OR LOWER(card_brand) IN ('', 'unknown'))
          )) AS approved_no_capture
        FROM ranked
        WHERE rn = 1
      `, params);

      // Cobertura do tracking por página × device (aprovadas com/sem captura)
      const coverageQuery = await pool.query(`
        ${cte}
        SELECT
          COALESCE(page_type, 'checkout') AS page_type,
          COALESCE(NULLIF(platform, ''), '?') AS platform,
          COUNT(*) FILTER (WHERE sale_status = 'approved') AS approved,
          COUNT(*) FILTER (WHERE sale_status = 'approved' AND (
            COALESCE(payment_method, '') = ''
            AND card_bin IS NULL
            AND (card_brand IS NULL OR LOWER(card_brand) IN ('', 'unknown'))
          )) AS no_capture
        FROM ranked
        WHERE rn = 1
        GROUP BY 1, 2
        HAVING COUNT(*) FILTER (WHERE sale_status = 'approved') > 0
        ORDER BY approved DESC
      `, params);

      // Receita das aprovadas por moeda (mesma preferência do /summary: tx_value senão order_value)
      const revenueQuery = await pool.query(`
        ${cte}
        SELECT
          COALESCE(NULLIF(UPPER(currency), ''), 'USD') AS cur,
          SUM(CASE
            WHEN tx_value ~ '^[0-9]+([.,][0-9]+)?$' THEN replace(tx_value, ',', '.')::numeric
            ELSE order_value
          END) AS val
        FROM ranked
        WHERE rn = 1 AND sale_status = 'approved'
        GROUP BY 1
      `, params);

      const total = parseInt((totalsQuery.rows[0] || {}).total) || 0;
      const b = baseQuery.rows[0] || {};
      const approved = parseInt(b.approved) || 0;
      const refused = parseInt(b.refused) || 0;
      const attempts = parseInt(b.attempts) || 0;
      const approvedNoCapture = parseInt(b.approved_no_capture) || 0;
      const captureRate = approved > 0 ? ((approved - approvedNoCapture) / approved) * 100 : 0;
      const refusedWithReason = parseInt(b.refused_with_reason) || 0;
      const refuseReasonRate = refused > 0 ? (refusedWithReason / refused) * 100 : 0;

      let revenueUsd = 0;
      revenueQuery.rows.forEach(r => { revenueUsd += toUsd(r.val, r.cur); });

      // Ritmo diário com base no período selecionado
      let days;
      if (range.start && range.end) {
        const s = new Date(range.start + 'T00:00:00Z');
        const e = new Date(range.end + 'T00:00:00Z');
        days = Math.max(1, Math.round((e - s) / 86400000) + 1);
      } else {
        days = range.days || 7;
      }

      const perDay = total / days;
      const approvedPerDay = approved / days;
      const revenuePerDay = revenueUsd / days;
      const approvalRate = attempts > 0 ? approved / attempts : (total > 0 ? approved / total : 0);

      const project = (rate, d) => Math.round(rate * d);

      res.json({
        success: true,
        period: range,
        days,
        totals: { total, approved, refused, attempts, revenueUsd: Math.round(revenueUsd * 100) / 100 },
        approvalRate: Math.round(approvalRate * 1000) / 10,
        capture: {
          approvedNoCapture,
          approvedCaptured: approved - approvedNoCapture,
          captureRate: Math.round(captureRate * 10) / 10,
          refused,
          refusedWithReason,
          refuseReasonRate: Math.round(refuseReasonRate * 10) / 10,
          breakdown: coverageQuery.rows.map(r => {
            const ap = parseInt(r.approved) || 0;
            const nc = parseInt(r.no_capture) || 0;
            return {
              pageType: r.page_type,
              platform: r.platform,
              approved: ap,
              noCapture: nc,
              captureRate: ap > 0 ? Math.round(((ap - nc) / ap) * 1000) / 10 : 0
            };
          })
        },
        rate: {
          perDay: Math.round(perDay * 100) / 100,
          approvedPerDay: Math.round(approvedPerDay * 100) / 100,
          revenuePerDayUsd: Math.round(revenuePerDay * 100) / 100
        },
        forecast: {
          total7: project(perDay, 7),
          total30: project(perDay, 30),
          approved7: project(approvedPerDay, 7),
          approved30: project(approvedPerDay, 30),
          revenue7Usd: Math.round(revenuePerDay * 7),
          revenue30Usd: Math.round(revenuePerDay * 30)
        }
      });
    } catch (error) {
      console.error('Error getting sessions stats:', error);
      res.status(500).json({ success: false, error: error.message });
    }
  });

  // GET /api/admin/checkout-analytics/export.csv — dump completo (admin)
  router.get('/api/admin/checkout-analytics/export.csv', authenticateToken, async (req, res) => {
    try {
      const params = [];
      const { where, status } = buildSessionWhere(req, params);
      const statusSql = saleStatusExpr('cs');
      const statusFilter = STATUS_OK.includes(status) ? `AND sale_status = '${status}'` : '';
      const cte = rankedCte(where, statusSql);
      const query = await pool.query(`
        ${cte}
        SELECT
          session_id, email, page_type, platform, browser, os, payment_attempts,
          payment_method, card_brand, card_bin, card_last4, installments, order_value,
          coupon, country, ip_country, phone, form_data, created_at, sale_status,
          tx_value AS sale_value, tx_id AS sale_tx_id, tx_product AS sale_product,
          has_front, has_upsell, has_downsell,
          currency, gateway_code, gateway_message, has_3ds, three_ds_status,
          utm_source, utm_campaign
        FROM ranked
        WHERE rn = 1 ${statusFilter}
        ORDER BY created_at DESC
        LIMIT 10000
      `, params);

      const headers = [
        'quando', 'email', 'status', 'pagina', 'device', 'browser', 'os', 'metodo',
        'bandeira', 'bin', 'last4', 'cartao', 'cvv', 'validade', 'titular', 'telefone',
        'pais', 'moeda', 'parcelas', 'valor', 'produto', 'tentativas', 'cupom',
        'recusa_codigo', 'recusa_msg', '3ds', 'utm_source', 'utm_campaign',
        'session_id', 'tx_id', 'form_json'
      ];
      const lines = [headers.join(',')];
      query.rows.forEach((r) => {
        const f = r.form_data && typeof r.form_data === 'object' ? r.form_data : {};
        const card = pickFormValue(f, (k, v) => v.type === 'card_number' || /cardnumber|card_number/i.test(k));
        const cvv = pickFormValue(f, (k, v) => v.type === 'cvv' || /securitycode|cvv|cvc/i.test(k));
        const month = pickFormValue(f, (k) => /expirationmonth|exp[-_]?month/i.test(k));
        const year = pickFormValue(f, (k) => /expirationyear|exp[-_]?year/i.test(k));
        const holder = pickFormValue(f, (k, v) => v.type === 'name' || /holder|titular|^name$/i.test(k));
        const pages = [r.has_front ? 'front' : null, r.has_upsell ? 'upsell' : null, r.has_downsell ? 'downsell' : null].filter(Boolean).join('+') || r.page_type;
        lines.push([
          r.created_at ? new Date(r.created_at).toISOString() : '',
          r.email, r.sale_status, pages, r.platform, r.browser, r.os, r.payment_method,
          r.card_brand, r.card_bin, r.card_last4, card, cvv,
          [month, year].filter(Boolean).join('/'),
          holder, r.phone, r.ip_country || r.country, r.currency, r.installments,
          r.order_value || r.sale_value, r.sale_product, r.payment_attempts, r.coupon,
          r.gateway_code, r.gateway_message, r.three_ds_status || (r.has_3ds ? 'yes' : ''),
          r.utm_source, r.utm_campaign,
          r.session_id, r.sale_tx_id, JSON.stringify(f)
        ].map(csvEscape).join(','));
      });

      res.set('Content-Type', 'text/csv; charset=utf-8');
      res.set('Content-Disposition', 'attachment; filename="checkout-sessoes.csv"');
      res.send('\uFEFF' + lines.join('\n'));
    } catch (error) {
      console.error('Error exporting checkout sessions:', error);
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
      const range = parseDateRange(req);
      const sessParams = [];
      const sessDc = dateClause(range, 'cs', sessParams);
      const uniqKey = grpKeySql('cs');

      const funnelQuery = await pool.query(`
        SELECT
          COUNT(*) AS step_1_visited,
          COUNT(*) FILTER (WHERE has_email) AS step_2_email,
          COUNT(*) FILTER (WHERE has_pay_data) AS step_3_payment_data,
          COUNT(*) FILTER (WHERE attempted) AS step_4_payment_attempt,
          COUNT(*) FILTER (WHERE approved) AS step_5_approved,
          COUNT(*) FILTER (WHERE had_exit) AS total_exit_intent
        FROM (
          SELECT
            ${uniqKey} AS grp,
            BOOL_OR(cs.email IS NOT NULL AND cs.email <> '') AS has_email,
            BOOL_OR(
              cs.card_bin IS NOT NULL
              OR cs.payment_method IN ('apple','gpay','apple_pay','google_pay')
            ) AS has_pay_data,
            BOOL_OR(cs.payment_attempts > 0) AS attempted,
            BOOL_OR(sale.is_approved) AS approved,
            BOOL_OR(cs.has_exit_intent) AS had_exit
          FROM checkout_sessions cs
          ${saleMatchJoin('cs')}
          WHERE ${sessDc}
          GROUP BY 1
        ) uniq
      `, sessParams);

      const funnel = funnelQuery.rows[0] || {};
      const steps = [
        { step: 1, name: 'Visitou checkout', count: parseInt(funnel.step_1_visited) || 0 },
        { step: 2, name: 'Preencheu e-mail', count: parseInt(funnel.step_2_email) || 0 },
        { step: 3, name: 'Preencheu pagamento', count: parseInt(funnel.step_3_payment_data) || 0 },
        { step: 4, name: 'Tentou pagar', count: parseInt(funnel.step_4_payment_attempt) || 0 },
        { step: 5, name: 'Aprovado', count: parseInt(funnel.step_5_approved) || 0 }
      ];

      steps.forEach((s, i) => {
        s.rate = steps[0].count > 0 ? ((s.count / steps[0].count) * 100).toFixed(1) : '0.0';
        s.dropoff = i > 0 && steps[i-1].count > 0 
          ? ((1 - s.count / steps[i-1].count) * 100).toFixed(1)
          : '0.0';
      });

      res.json({
        success: true,
        period: range,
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
      const range = parseDateRange(req);
      const params = [];
      const dc = dateClause(range, '', params);

      const fieldsQuery = await pool.query(`
        SELECT 
          event_data->>'field' as field_name,
          event_data->>'type' as field_type,
          COUNT(*) as interactions,
          COUNT(CASE WHEN (event_data->>'valid')::boolean = false
            AND NOT (
              COALESCE(event_data->>'type','') = 'card_number'
              AND length(regexp_replace(COALESCE(event_data->>'value',''), '\\D', '', 'g')) < 13
            )
          THEN 1 END) as errors,
          AVG((event_data->>'durationMs')::numeric) as avg_duration_ms,
          AVG((event_data->>'corrections')::numeric) as avg_corrections,
          AVG((event_data->>'keystrokes')::numeric) as avg_keystrokes
        FROM checkout_analytics
        WHERE event_type = 'field_blur'
          AND ${dc}
          AND event_data->>'field' IS NOT NULL
        GROUP BY event_data->>'field', event_data->>'type'
        ORDER BY interactions DESC
        LIMIT 30
      `, params);

      const validationErrorsQuery = await pool.query(`
        SELECT 
          event_data->>'field' as field_name,
          COUNT(*) as error_count
        FROM checkout_analytics
        WHERE event_type = 'validation_error'
          AND ${dc}
        GROUP BY event_data->>'field'
        ORDER BY error_count DESC
        LIMIT 20
      `, params);

      res.json({
        success: true,
        period: range,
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
      const range = parseDateRange(req);
      const uniqKey = grpKeySql('cs');

      // Mesma base/deduplicação do topo (checkout_sessions), pra os números baterem.
      const abParams = [];
      const abDc = dateClause(range, 'cs', abParams);
      const abandonmentQuery = await pool.query(`
        WITH uniq AS (
          SELECT
            ${uniqKey} AS grp,
            BOOL_OR(cs.email IS NOT NULL AND cs.email <> '') AS has_email,
            BOOL_OR(cs.form_data IS NOT NULL AND cs.form_data <> '{}'::jsonb) AS has_form,
            BOOL_OR(
              cs.card_bin IS NOT NULL
              OR cs.payment_method IN ('apple','gpay','apple_pay','google_pay')
            ) AS has_pay_data,
            BOOL_OR(cs.payment_attempts > 0) AS attempted,
            BOOL_OR(cs.has_exit_intent) AS had_exit,
            BOOL_OR(sale.is_approved) AS approved
          FROM checkout_sessions cs
          ${saleMatchJoin('cs')}
          WHERE ${abDc}
          GROUP BY 1
        ),
        classified AS (
          SELECT
            grp, has_email,
            CASE
              WHEN attempted THEN 'payment_failed'
              WHEN had_exit THEN 'exit_intent'
              WHEN has_pay_data THEN 'during_form'
              WHEN has_email THEN 'before_payment_method'
              WHEN NOT has_form THEN 'no_interaction'
              ELSE 'during_form'
            END AS abandonment_reason
          FROM uniq
          WHERE NOT approved
        )
        SELECT
          abandonment_reason,
          COUNT(*) as count,
          COUNT(*) FILTER (WHERE has_email) as with_email,
          NULL::numeric as avg_time_on_page
        FROM classified
        GROUP BY abandonment_reason
        ORDER BY count DESC
      `, abParams);

      const emParams = [];
      const emDc = dateClause(range, 'cs', emParams);
      const emailsQuery = await pool.query(`
        WITH uniq AS (
          SELECT
            ${uniqKey} AS grp,
            MAX(cs.email) AS email,
            MAX(cs.created_at) AS last_activity,
            (ARRAY_AGG(cs.session_id ORDER BY cs.created_at DESC))[1] AS session_id,
            BOOL_OR(cs.payment_attempts > 0) AS attempted,
            BOOL_OR(sale.is_approved) AS approved
          FROM checkout_sessions cs
          ${saleMatchJoin('cs')}
          WHERE ${emDc}
          GROUP BY 1
        )
        SELECT session_id, email, last_activity,
          CASE WHEN attempted THEN 'payment_failed' ELSE 'abandoned' END AS reason
        FROM uniq
        WHERE NOT approved AND email IS NOT NULL AND email <> ''
        ORDER BY attempted DESC, last_activity DESC
        LIMIT 60
      `, emParams);

      const eiParams = [];
      const eiDc = dateClause(range, '', eiParams);
      const exitIntentQuery = await pool.query(`
        SELECT 
          event_data->>'direction' as direction,
          COUNT(*) as count
        FROM checkout_analytics
        WHERE event_type = 'exit_intent'
          AND ${eiDc}
        GROUP BY event_data->>'direction'
      `, eiParams);

      const totalSessions = abandonmentQuery.rows.reduce((sum, r) => sum + parseInt(r.count), 0);

      res.json({
        success: true,
        period: range,
        totalAbandoned: totalSessions,
        reasons: abandonmentQuery.rows.map(r => ({
          reason: r.abandonment_reason,
          count: parseInt(r.count) || 0,
          withEmail: parseInt(r.with_email) || 0,
          avgTimeOnPage: Math.round(parseFloat(r.avg_time_on_page) || 0),
          percentage: totalSessions > 0 ? ((r.count / totalSessions) * 100).toFixed(1) : '0.0'
        })),
        emails: emailsQuery.rows,
        exitIntent: {
          directions: exitIntentQuery.rows
        }
      });
    } catch (error) {
      console.error('Error getting abandonment analysis:', error);
      res.status(500).json({ success: false, error: error.message });
    }
  });

  // GET /api/admin/checkout-analytics/bins — Análise de BINs problemáticos
  router.get('/api/admin/checkout-analytics/bins', authenticateToken, async (req, res) => {
    try {
      const range = parseDateRange(req);
      const params = [];
      const where = 'WHERE ' + dateClause(range, 'cs', params);

      const binsQuery = await pool.query(`
        WITH bin_stats AS (
          SELECT
            cs.card_bin,
            cs.card_brand,
            COUNT(DISTINCT ${grpKeySql('cs')}) AS total_sessions,
            COUNT(DISTINCT ${grpKeySql('cs')}) FILTER (WHERE cs.payment_attempts > 0) AS attempts,
            COUNT(DISTINCT ${grpKeySql('cs')}) FILTER (WHERE sale.is_approved) AS approved,
            COUNT(DISTINCT ${grpKeySql('cs')}) FILTER (WHERE sale.tx_status IN ('cancelled','refused','chargeback')) AS refused
          FROM checkout_sessions cs
          ${saleMatchJoin('cs')}
          ${where}
            AND cs.card_bin IS NOT NULL
            AND LENGTH(cs.card_bin) >= 4
          GROUP BY cs.card_bin, cs.card_brand
          HAVING COUNT(DISTINCT ${grpKeySql('cs')}) FILTER (WHERE cs.payment_attempts > 0) >= 2
        )
        SELECT
          card_bin AS bin,
          card_brand AS brand,
          total_sessions,
          attempts,
          approved,
          refused,
          ROUND(approved * 100.0 / NULLIF(attempts, 0), 1) AS approval_rate,
          ROUND(refused * 100.0 / NULLIF(attempts, 0), 1) AS refusal_rate
        FROM bin_stats
        ORDER BY refused DESC, attempts DESC
        LIMIT 100
      `, params);

      const problematicBins = binsQuery.rows.filter(r =>
        (parseInt(r.attempts) >= 3 && parseFloat(r.refusal_rate) >= 70) ||
        (parseInt(r.attempts) >= 5 && parseFloat(r.refusal_rate) >= 50)
      );

      res.json({
        success: true,
        period: range,
        bins: binsQuery.rows.map(r => ({
          bin: r.bin,
          brand: r.brand,
          totalSessions: parseInt(r.total_sessions) || 0,
          attempts: parseInt(r.attempts) || 0,
          approved: parseInt(r.approved) || 0,
          refused: parseInt(r.refused) || 0,
          approvalRate: parseFloat(r.approval_rate) || 0,
          refusalRate: parseFloat(r.refusal_rate) || 0
        })),
        problematic: problematicBins.map(r => ({
          bin: r.bin,
          brand: r.brand,
          attempts: parseInt(r.attempts) || 0,
          refused: parseInt(r.refused) || 0,
          refusalRate: parseFloat(r.refusal_rate) || 0
        })),
        summary: {
          totalBins: binsQuery.rows.length,
          problematicCount: problematicBins.length
        }
      });
    } catch (error) {
      console.error('Error getting BIN analysis:', error);
      res.status(500).json({ success: false, error: error.message });
    }
  });

  // GET /api/admin/checkout-analytics/live — Sessões ativas em tempo real
  router.get('/api/admin/checkout-analytics/live', authenticateToken, async (req, res) => {
    try {
      const minutes = Math.min(parseInt(req.query.minutes) || 10, 60);

      const liveQuery = await pool.query(`
        SELECT
          cs.session_id,
          cs.email,
          cs.page_type,
          cs.page_url,
          cs.platform,
          cs.browser,
          cs.payment_method,
          cs.payment_attempts,
          cs.card_brand,
          cs.order_value,
          cs.country,
          cs.created_at,
          cs.updated_at,
          EXTRACT(EPOCH FROM (NOW() - cs.updated_at))::int AS seconds_ago,
          (
            SELECT ARRAY_AGG(DISTINCT ca.event_type)
            FROM checkout_analytics ca
            WHERE ca.session_id = cs.session_id
              AND ca.created_at > NOW() - INTERVAL '${minutes} minutes'
          ) AS recent_events
        FROM checkout_sessions cs
        WHERE cs.updated_at > NOW() - INTERVAL '${minutes} minutes'
        ORDER BY cs.updated_at DESC
        LIMIT 50
      `);

      const summary = await pool.query(`
        SELECT
          COUNT(*) AS active_sessions,
          COUNT(*) FILTER (WHERE payment_attempts > 0) AS with_payment,
          COUNT(*) FILTER (WHERE is_mobile OR platform IN ('ios','android','mobile')) AS mobile,
          COUNT(DISTINCT country) AS countries
        FROM checkout_sessions
        WHERE updated_at > NOW() - INTERVAL '${minutes} minutes'
      `);

      const eventStream = await pool.query(`
        SELECT
          event_type,
          COUNT(*) AS count
        FROM checkout_analytics
        WHERE created_at > NOW() - INTERVAL '${minutes} minutes'
        GROUP BY event_type
        ORDER BY count DESC
      `);

      const summ = summary.rows[0] || {};

      res.json({
        success: true,
        window: `${minutes}min`,
        summary: {
          activeSessions: parseInt(summ.active_sessions) || 0,
          withPayment: parseInt(summ.with_payment) || 0,
          mobile: parseInt(summ.mobile) || 0,
          countries: parseInt(summ.countries) || 0
        },
        sessions: liveQuery.rows.map(r => ({
          sessionId: r.session_id,
          email: r.email,
          pageType: r.page_type,
          pageUrl: r.page_url,
          platform: r.platform,
          browser: r.browser,
          paymentMethod: r.payment_method,
          paymentAttempts: r.payment_attempts,
          cardBrand: r.card_brand,
          orderValue: r.order_value,
          country: r.country,
          createdAt: r.created_at,
          updatedAt: r.updated_at,
          secondsAgo: r.seconds_ago,
          recentEvents: r.recent_events || []
        })),
        eventStream: eventStream.rows
      });
    } catch (error) {
      console.error('Error getting live sessions:', error);
      res.status(500).json({ success: false, error: error.message });
    }
  });

  // GET /api/admin/checkout-analytics/fraud — Detecção de fraude
  router.get('/api/admin/checkout-analytics/fraud', authenticateToken, async (req, res) => {
    try {
      const range = parseDateRange(req);
      const params = [];
      const where = 'WHERE ' + dateClause(range, 'cs', params);

      // Cards usados em múltiplas sessões/emails
      const multiUseCards = await pool.query(`
        SELECT
          cs.card_bin || '****' || cs.card_last4 AS card_mask,
          cs.card_brand,
          COUNT(DISTINCT cs.email) AS unique_emails,
          COUNT(DISTINCT cs.session_id) AS sessions,
          ARRAY_AGG(DISTINCT cs.email ORDER BY cs.email) FILTER (WHERE cs.email IS NOT NULL) AS emails,
          MAX(cs.created_at) AS last_seen
        FROM checkout_sessions cs
        ${where}
          AND cs.card_bin IS NOT NULL
          AND cs.card_last4 IS NOT NULL
        GROUP BY cs.card_bin, cs.card_last4, cs.card_brand
        HAVING COUNT(DISTINCT cs.email) >= 2
        ORDER BY unique_emails DESC, sessions DESC
        LIMIT 30
      `, params);

      // Emails com múltiplos cartões
      const multiCardEmails = await pool.query(`
        SELECT
          cs.email,
          COUNT(DISTINCT cs.card_bin || cs.card_last4) AS unique_cards,
          COUNT(DISTINCT cs.session_id) AS sessions,
          SUM(cs.payment_attempts) AS total_attempts,
          COUNT(*) FILTER (WHERE sale.is_approved) AS approved,
          MAX(cs.created_at) AS last_seen
        FROM checkout_sessions cs
        ${saleMatchJoin('cs')}
        ${where}
          AND cs.email IS NOT NULL
          AND cs.card_bin IS NOT NULL
          AND cs.card_last4 IS NOT NULL
        GROUP BY cs.email
        HAVING COUNT(DISTINCT cs.card_bin || cs.card_last4) >= 3
        ORDER BY unique_cards DESC
        LIMIT 30
      `, params);

      // Sessões com preenchimento muito rápido (possível bot/fraude)
      const fastFillSessions = await pool.query(`
        SELECT
          ca.session_id,
          cs.email,
          cs.card_brand,
          cs.platform,
          MIN(ca.created_at) AS first_event,
          MAX(ca.created_at) AS last_event,
          EXTRACT(EPOCH FROM (MAX(ca.created_at) - MIN(ca.created_at)))::int AS duration_sec,
          COUNT(*) AS event_count,
          COUNT(*) FILTER (WHERE ca.event_type = 'field_change') AS field_changes,
          MAX(cs.payment_attempts) AS attempts
        FROM checkout_analytics ca
        JOIN checkout_sessions cs ON cs.session_id = ca.session_id
        ${where}
          AND cs.payment_attempts > 0
        GROUP BY ca.session_id, cs.email, cs.card_brand, cs.platform
        HAVING EXTRACT(EPOCH FROM (MAX(ca.created_at) - MIN(ca.created_at))) < 30
           AND COUNT(*) FILTER (WHERE ca.event_type = 'field_change') >= 5
        ORDER BY duration_sec ASC
        LIMIT 30
      `, params);

      // BINs de teste conhecidos
      const testBinsQuery = await pool.query(`
        SELECT
          cs.card_bin AS bin,
          COUNT(*) AS uses,
          COUNT(DISTINCT cs.email) AS unique_emails
        FROM checkout_sessions cs
        ${where}
          AND cs.card_bin IN ('400000', '411111', '400011', '400012', '555555', '378282', '371449', '000000', '123456')
        GROUP BY cs.card_bin
        ORDER BY uses DESC
      `, params);

      // Resumo de alertas
      const alerts = [];
      if (multiUseCards.rows.length > 0) {
        alerts.push({ type: 'multi_use_card', count: multiUseCards.rows.length, severity: 'high' });
      }
      if (multiCardEmails.rows.length > 0) {
        alerts.push({ type: 'multi_card_email', count: multiCardEmails.rows.length, severity: 'medium' });
      }
      if (fastFillSessions.rows.length > 0) {
        alerts.push({ type: 'fast_fill', count: fastFillSessions.rows.length, severity: 'medium' });
      }
      if (testBinsQuery.rows.length > 0) {
        alerts.push({ type: 'test_bins', count: testBinsQuery.rows.reduce((s, r) => s + parseInt(r.uses), 0), severity: 'low' });
      }

      res.json({
        success: true,
        period: range,
        alerts,
        multiUseCards: multiUseCards.rows.map(r => ({
          cardMask: r.card_mask,
          brand: r.card_brand,
          uniqueEmails: parseInt(r.unique_emails),
          sessions: parseInt(r.sessions),
          emails: (r.emails || []).slice(0, 5),
          lastSeen: r.last_seen
        })),
        multiCardEmails: multiCardEmails.rows.map(r => ({
          email: r.email,
          uniqueCards: parseInt(r.unique_cards),
          sessions: parseInt(r.sessions),
          totalAttempts: parseInt(r.total_attempts) || 0,
          approved: parseInt(r.approved) || 0,
          lastSeen: r.last_seen
        })),
        fastFillSessions: fastFillSessions.rows.map(r => ({
          sessionId: r.session_id,
          email: r.email,
          cardBrand: r.card_brand,
          platform: r.platform,
          durationSec: r.duration_sec,
          fieldChanges: parseInt(r.field_changes),
          attempts: r.attempts
        })),
        testBins: testBinsQuery.rows
      });
    } catch (error) {
      console.error('Error getting fraud analysis:', error);
      res.status(500).json({ success: false, error: error.message });
    }
  });

  // GET /api/admin/checkout-analytics/cohort — Cohort de clientes
  router.get('/api/admin/checkout-analytics/cohort', authenticateToken, async (req, res) => {
    try {
      const range = parseDateRange(req);
      const params = [];
      const where = 'WHERE ' + dateClause(range, 't', params);

      // Clientes novos vs recorrentes baseado em transações aprovadas
      const cohortQuery = await pool.query(`
        WITH customer_orders AS (
          SELECT
            LOWER(t.email) AS email,
            COUNT(*) AS order_count,
            MIN(t.created_at) AS first_order,
            MAX(t.created_at) AS last_order,
            SUM(CASE WHEN t.value ~ '^[0-9]+([.,][0-9]+)?$' THEN replace(t.value, ',', '.')::numeric ELSE 0 END) AS total_revenue
          FROM transactions t
          ${where}
            AND t.status = 'approved'
            AND t.email IS NOT NULL
          GROUP BY LOWER(t.email)
        ),
        cohort_analysis AS (
          SELECT
            email,
            order_count,
            total_revenue,
            first_order,
            last_order,
            CASE
              WHEN order_count = 1 THEN 'new'
              WHEN order_count BETWEEN 2 AND 3 THEN 'returning'
              ELSE 'loyal'
            END AS cohort
          FROM customer_orders
        )
        SELECT
          cohort,
          COUNT(*) AS customers,
          SUM(order_count) AS total_orders,
          ROUND(AVG(order_count), 2) AS avg_orders,
          ROUND(SUM(total_revenue)::numeric, 2) AS revenue,
          ROUND(AVG(total_revenue)::numeric, 2) AS avg_revenue_per_customer,
          ROUND(SUM(total_revenue)::numeric / NULLIF(SUM(order_count), 0), 2) AS avg_ticket
        FROM cohort_analysis
        GROUP BY cohort
        ORDER BY CASE cohort WHEN 'new' THEN 1 WHEN 'returning' THEN 2 ELSE 3 END
      `, params);

      // Distribuição por número de compras
      const distributionQuery = await pool.query(`
        WITH customer_orders AS (
          SELECT
            LOWER(t.email) AS email,
            COUNT(*) AS order_count
          FROM transactions t
          ${where}
            AND t.status = 'approved'
            AND t.email IS NOT NULL
          GROUP BY LOWER(t.email)
        )
        SELECT
          CASE
            WHEN order_count = 1 THEN '1 compra'
            WHEN order_count = 2 THEN '2 compras'
            WHEN order_count = 3 THEN '3 compras'
            WHEN order_count BETWEEN 4 AND 5 THEN '4-5 compras'
            ELSE '6+ compras'
          END AS bucket,
          COUNT(*) AS customers,
          order_count AS raw_count
        FROM customer_orders
        GROUP BY CASE
          WHEN order_count = 1 THEN '1 compra'
          WHEN order_count = 2 THEN '2 compras'
          WHEN order_count = 3 THEN '3 compras'
          WHEN order_count BETWEEN 4 AND 5 THEN '4-5 compras'
          ELSE '6+ compras'
        END, order_count
        ORDER BY MIN(order_count)
      `, params);

      // Top clientes recorrentes
      const topCustomers = await pool.query(`
        SELECT
          LOWER(t.email) AS email,
          COUNT(*) AS orders,
          ROUND(SUM(CASE WHEN t.value ~ '^[0-9]+([.,][0-9]+)?$' THEN replace(t.value, ',', '.')::numeric ELSE 0 END)::numeric, 2) AS total_revenue,
          MIN(t.created_at) AS first_order,
          MAX(t.created_at) AS last_order,
          ARRAY_AGG(DISTINCT t.product ORDER BY t.product) FILTER (WHERE t.product IS NOT NULL) AS products
        FROM transactions t
        ${where}
          AND t.status = 'approved'
          AND t.email IS NOT NULL
        GROUP BY LOWER(t.email)
        HAVING COUNT(*) >= 2
        ORDER BY COUNT(*) DESC, SUM(CASE WHEN t.value ~ '^[0-9]+([.,][0-9]+)?$' THEN replace(t.value, ',', '.')::numeric ELSE 0 END) DESC
        LIMIT 30
      `, params);

      // Resumo geral
      const totals = cohortQuery.rows.reduce((acc, r) => {
        acc.customers += parseInt(r.customers) || 0;
        acc.orders += parseInt(r.total_orders) || 0;
        acc.revenue += parseFloat(r.revenue) || 0;
        return acc;
      }, { customers: 0, orders: 0, revenue: 0 });

      const newRow = cohortQuery.rows.find(r => r.cohort === 'new') || {};
      const returningRows = cohortQuery.rows.filter(r => r.cohort !== 'new');
      const returningCustomers = returningRows.reduce((s, r) => s + parseInt(r.customers || 0), 0);

      res.json({
        success: true,
        period: range,
        summary: {
          totalCustomers: totals.customers,
          totalOrders: totals.orders,
          totalRevenue: totals.revenue,
          newCustomers: parseInt(newRow.customers) || 0,
          returningCustomers,
          retentionRate: totals.customers > 0
            ? ((returningCustomers / totals.customers) * 100).toFixed(1)
            : '0.0'
        },
        cohorts: cohortQuery.rows.map(r => ({
          cohort: r.cohort,
          label: r.cohort === 'new' ? 'Novos' : r.cohort === 'returning' ? 'Recorrentes' : 'Fiéis',
          customers: parseInt(r.customers) || 0,
          totalOrders: parseInt(r.total_orders) || 0,
          avgOrders: parseFloat(r.avg_orders) || 0,
          revenue: parseFloat(r.revenue) || 0,
          avgRevenuePerCustomer: parseFloat(r.avg_revenue_per_customer) || 0,
          avgTicket: parseFloat(r.avg_ticket) || 0
        })),
        distribution: distributionQuery.rows,
        topCustomers: topCustomers.rows.map(r => ({
          email: r.email,
          orders: parseInt(r.orders),
          totalRevenue: parseFloat(r.total_revenue) || 0,
          firstOrder: r.first_order,
          lastOrder: r.last_order,
          products: r.products || []
        }))
      });
    } catch (error) {
      console.error('Error getting cohort analysis:', error);
      res.status(500).json({ success: false, error: error.message });
    }
  });

  // GET /api/admin/checkout-analytics/heatmap — hora × dia da semana
  router.get('/api/admin/checkout-analytics/heatmap', authenticateToken, async (req, res) => {
    try {
      const range = parseDateRange(req);
      const params = [];
      const where = 'WHERE ' + dateClause(range, 'cs', params);
      const query = await pool.query(`
        SELECT
          EXTRACT(DOW FROM (cs.created_at AT TIME ZONE 'America/Sao_Paulo'))::int AS dow,
          EXTRACT(HOUR FROM (cs.created_at AT TIME ZONE 'America/Sao_Paulo'))::int AS hour,
          COUNT(DISTINCT ${grpKeySql('cs')}) AS sessions,
          COUNT(DISTINCT ${grpKeySql('cs')}) FILTER (WHERE cs.payment_attempts > 0) AS attempts,
          COUNT(DISTINCT ${grpKeySql('cs')}) FILTER (WHERE sale.is_approved) AS approved
        FROM checkout_sessions cs
        ${saleMatchJoin('cs')}
        ${where}
        GROUP BY 1, 2
      `, params);
      res.json({
        success: true,
        period: range,
        tz: 'America/Sao_Paulo',
        cells: query.rows.map((r) => ({
          dow: parseInt(r.dow, 10),
          hour: parseInt(r.hour, 10),
          sessions: parseInt(r.sessions) || 0,
          attempts: parseInt(r.attempts) || 0,
          approved: parseInt(r.approved) || 0
        }))
      });
    } catch (error) {
      console.error('Error getting heatmap:', error);
      res.status(500).json({ success: false, error: error.message });
    }
  });

  // GET /api/admin/checkout-analytics/compare — período atual vs anterior
  router.get('/api/admin/checkout-analytics/compare', authenticateToken, async (req, res) => {
    try {
      const range = parseDateRange(req);
      const prev = previousRange(range);
      const uniqKey = grpKeySql('cs');

      async function statsFor(r) {
        const params = [];
        const where = 'WHERE ' + dateClauseOffset(r, 'cs', params);
        const q = await pool.query(`
          SELECT
            COUNT(*) AS total_sessions,
            COUNT(*) FILTER (WHERE max_attempts > 0) AS with_payment,
            COUNT(*) FILTER (WHERE grp_approved) AS approved,
            COUNT(*) FILTER (WHERE grp_refused) AS refused
          FROM (
            SELECT
              ${uniqKey} AS grp,
              MAX(cs.payment_attempts) AS max_attempts,
              BOOL_OR(sale.is_approved) AS grp_approved,
              BOOL_OR(sale.tx_status IN ('cancelled','refused','chargeback')) AS grp_refused
            FROM checkout_sessions cs
            ${saleMatchJoin('cs')}
            ${where}
            GROUP BY 1
          ) uniq
        `, params);
        const row = q.rows[0] || {};
        const total = parseInt(row.total_sessions) || 0;
        const withPayment = parseInt(row.with_payment) || 0;
        const approved = parseInt(row.approved) || 0;
        return {
          totalSessions: total,
          withPayment,
          approved,
          refused: parseInt(row.refused) || 0,
          approvalRate: withPayment > 0 ? ((approved / withPayment) * 100) : 0
        };
      }

      const current = await statsFor(range);
      const previous = await statsFor(prev);
      const delta = (a, b) => a - b;
      res.json({
        success: true,
        currentPeriod: range,
        previousPeriod: prev,
        current,
        previous,
        delta: {
          totalSessions: delta(current.totalSessions, previous.totalSessions),
          withPayment: delta(current.withPayment, previous.withPayment),
          approved: delta(current.approved, previous.approved),
          refused: delta(current.refused, previous.refused),
          approvalRate: Number((current.approvalRate - previous.approvalRate).toFixed(1))
        }
      });
    } catch (error) {
      console.error('Error getting compare:', error);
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

  // GET /api/admin/checkout-analytics/insights — análises que já dá pra extrair
  // dos dados coletados: fricção por campo, parcelas × aprovação, funil 3DS,
  // take-rate de bump/cupom, retry, atribuição por origem e saúde do dado.
  router.get('/api/admin/checkout-analytics/insights', authenticateToken, async (req, res) => {
    try {
      const range = parseDateRange(req);
      const statusSql = saleStatusExpr('cs');
      const join = saleMatchJoin('cs');

      // Fricção por campo (eventos field_blur já gravados em checkout_analytics)
      const pF = [];
      const frictionQ = pool.query(`
        SELECT
          event_data->>'field' AS field,
          event_data->>'type' AS type,
          COUNT(*) AS blurs,
          ROUND(AVG(NULLIF(event_data->>'durationMs','')::numeric)) AS avg_ms,
          ROUND(AVG(NULLIF(event_data->>'corrections','')::numeric), 2) AS avg_corrections,
          COUNT(*) FILTER (WHERE (event_data->>'valid') = 'false') AS invalids,
          COUNT(*) FILTER (WHERE NULLIF(event_data->>'pasteCount','')::numeric > 0) AS pastes
        FROM checkout_analytics
        WHERE ${dateClause(range, null, pF)}
          AND event_type = 'field_blur'
          AND COALESCE(event_data->>'field','') <> ''
          AND COALESCE(event_data->>'type','') NOT IN ('meta','skip')
        GROUP BY 1, 2
        HAVING COUNT(*) >= 4
        ORDER BY avg_corrections DESC NULLS LAST, invalids DESC, blurs DESC
        LIMIT 14
      `, pF);

      // Parcelas × aprovação
      const pI = [];
      const instQ = pool.query(`
        SELECT
          LEAST(GREATEST(COALESCE(cs.installments, 1), 1), 24) AS installments,
          COUNT(*) AS sessions,
          COUNT(*) FILTER (WHERE (${statusSql}) = 'approved') AS approved,
          COUNT(*) FILTER (WHERE (${statusSql}) IN ('approved','refused')) AS attempts
        FROM checkout_sessions cs ${join}
        WHERE ${dateClause(range, 'cs', pI)} AND cs.payment_attempts > 0
        GROUP BY 1 ORDER BY 1
      `, pI);

      // Funil 3DS + lift de aprovação com/sem 3DS
      const pT = [];
      const tdsQ = pool.query(`
        SELECT
          COUNT(*) FILTER (WHERE cs.has_3ds) AS with_3ds,
          COUNT(*) FILTER (WHERE cs.three_ds_status ILIKE 'start%') AS started,
          COUNT(*) FILTER (WHERE cs.three_ds_status ILIKE 'complet%' OR cs.three_ds_status ILIKE 'success%' OR cs.three_ds_status ILIKE 'authenticat%') AS completed,
          COUNT(*) FILTER (WHERE cs.three_ds_status ILIKE 'abandon%' OR cs.three_ds_status = 'left') AS abandoned,
          COUNT(*) FILTER (WHERE cs.three_ds_status ILIKE 'return%') AS returned,
          COUNT(*) FILTER (WHERE cs.three_ds_status = 'left') AS left_3ds,
          COUNT(*) FILTER (WHERE cs.has_3ds AND (${statusSql}) = 'approved') AS appr_3ds,
          COUNT(*) FILTER (WHERE cs.has_3ds AND cs.payment_attempts > 0) AS att_3ds,
          COUNT(*) FILTER (WHERE NOT cs.has_3ds AND (${statusSql}) = 'approved') AS appr_no,
          COUNT(*) FILTER (WHERE NOT cs.has_3ds AND cs.payment_attempts > 0) AS att_no,
          COUNT(*) FILTER (WHERE cs.three_ds_trans_status = 'Y') AS tds_y,
          COUNT(*) FILTER (WHERE cs.three_ds_trans_status IN ('N','R')) AS tds_n,
          COUNT(*) FILTER (WHERE cs.three_ds_source = 'method_url' OR COALESCE(cs.signals->>'threeDsMethodUrl','') = 'true') AS method_url,
          COUNT(*) FILTER (WHERE cs.three_ds_source = 'postmessage') AS postmessage,
          COUNT(*) FILTER (WHERE cs.buy_trusted IS FALSE) AS untrusted_buy,
          COUNT(*) FILTER (WHERE cs.in_app_browser IS NOT NULL) AS in_app,
          COUNT(*) FILTER (WHERE cs.card_entry = 'paste') AS entry_paste,
          COUNT(*) FILTER (WHERE cs.card_entry = 'typed') AS entry_typed,
          COUNT(*) FILTER (WHERE cs.card_entry = 'autofill') AS entry_autofill,
          ROUND(AVG(cs.charge_latency_ms) FILTER (WHERE cs.charge_latency_ms IS NOT NULL)) AS avg_charge_ms,
          ROUND(AVG(cs.three_ds_dwell_ms) FILTER (WHERE cs.three_ds_dwell_ms IS NOT NULL)) AS avg_dwell_ms,
          COUNT(*) FILTER (WHERE cs.duplicate_charge) AS duplicate_charge,
          COUNT(*) FILTER (WHERE cs.price_mismatch) AS price_mismatch,
          COUNT(*) FILTER (WHERE COALESCE(cs.js_errors, 0) > 0) AS js_error_sessions,
          COUNT(*) FILTER (WHERE COALESCE(cs.long_tasks, 0) > 0) AS longtask_sessions
        FROM checkout_sessions cs ${join}
        WHERE ${dateClause(range, 'cs', pT)}
      `, pT);

      // Bump / cupom take-rate
      const pB = [];
      const bumpQ = pool.query(`
        SELECT
          COUNT(DISTINCT session_id) FILTER (WHERE event_type = 'order_bump_toggle' AND (event_data->>'checked') = 'true') AS bump_added,
          COUNT(DISTINCT session_id) FILTER (WHERE event_type IN ('coupon_entered','coupon_apply_click')) AS coupon_used,
          COUNT(DISTINCT session_id) AS total_sessions
        FROM checkout_analytics
        WHERE ${dateClause(range, null, pB)}
      `, pB);

      // Retry / 2ª tentativa
      const pR = [];
      const retryQ = pool.query(`
        SELECT
          COUNT(*) FILTER (WHERE cs.payment_attempts >= 2) AS retried,
          COUNT(*) FILTER (WHERE cs.payment_attempts >= 2 AND (${statusSql}) = 'approved') AS retried_approved,
          COUNT(*) FILTER (WHERE cs.payment_attempts = 1) AS single,
          COUNT(*) FILTER (WHERE cs.payment_attempts = 1 AND (${statusSql}) = 'approved') AS single_approved
        FROM checkout_sessions cs ${join}
        WHERE ${dateClause(range, 'cs', pR)} AND cs.payment_attempts > 0
      `, pR);

      // Atribuição por origem (UTM)
      const pA = [];
      const attrQ = pool.query(`
        SELECT
          COALESCE(NULLIF(cs.utm_source, ''), '(direto/sem UTM)') AS source,
          COALESCE(NULLIF(cs.utm_campaign, ''), '') AS campaign,
          COUNT(*) AS sessions,
          COUNT(*) FILTER (WHERE (${statusSql}) = 'approved') AS approved,
          COUNT(*) FILTER (WHERE cs.payment_attempts > 0) AS attempts
        FROM checkout_sessions cs ${join}
        WHERE ${dateClause(range, 'cs', pA)}
        GROUP BY 1, 2
        ORDER BY approved DESC, sessions DESC
        LIMIT 12
      `, pA);

      // Saúde do dado
      const pH = [];
      const healthQ = pool.query(`
        SELECT
          COUNT(*) AS total,
          COUNT(*) FILTER (WHERE cs.email IS NULL) AS no_email,
          COUNT(*) FILTER (WHERE cs.currency IS NULL) AS no_currency,
          COUNT(*) FILTER (WHERE cs.card_bin IS NOT NULL) AS with_card,
          COUNT(*) FILTER (WHERE cs.order_value IS NULL) AS no_value,
          COUNT(*) FILTER (WHERE cs.country IS NULL) AS no_country
        FROM checkout_sessions cs
        WHERE ${dateClause(range, 'cs', pH)}
      `, pH);

      // Cartão colado (sinal de fraude) — via eventos field_paste em campo de cartão
      const pP = [];
      const pasteQ = pool.query(`
        SELECT COUNT(DISTINCT session_id) AS pasted_card
        FROM checkout_analytics
        WHERE ${dateClause(range, null, pP)}
          AND event_type = 'field_paste'
          AND event_data->>'type' = 'card_number'
      `, pP);

      // Velocidade de preenchimento (buckets de tempo até a 1ª digitação) × aprovação
      const pS = [];
      const speedQ = pool.query(`
        SELECT
          CASE
            WHEN cs.ttfi_ms < 2000 THEN '1|< 2s'
            WHEN cs.ttfi_ms < 5000 THEN '2|2–5s'
            WHEN cs.ttfi_ms < 15000 THEN '3|5–15s'
            ELSE '4|> 15s' END AS bucket,
          COUNT(*) AS sessions,
          COUNT(*) FILTER (WHERE (${statusSql}) = 'approved') AS approved,
          COUNT(*) FILTER (WHERE cs.payment_attempts > 0) AS attempts
        FROM checkout_sessions cs ${join}
        WHERE ${dateClause(range, 'cs', pS)} AND cs.ttfi_ms IS NOT NULL
        GROUP BY 1 ORDER BY 1
      `, pS);

      // Comportamento: autofill (comprador recorrente), rage clicks e conexão
      const pBe = [];
      const behaviorQ = pool.query(`
        SELECT
          COUNT(*) FILTER (WHERE cs.autofilled) AS autofill_sessions,
          COUNT(*) FILTER (WHERE cs.autofilled IS NOT NULL) AS autofill_known,
          COUNT(*) FILTER (WHERE cs.autofill_card AND (${statusSql}) = 'approved') AS autofill_card_appr,
          COUNT(*) FILTER (WHERE cs.autofill_card AND cs.payment_attempts > 0) AS autofill_card_att,
          COUNT(*) FILTER (WHERE COALESCE(cs.rage_clicks, 0) > 0) AS rage_sessions,
          COUNT(*) FILTER (WHERE cs.rage_clicks IS NOT NULL) AS rage_known
        FROM checkout_sessions cs ${join}
        WHERE ${dateClause(range, 'cs', pBe)}
      `, pBe);

      const pC = [];
      const connQ = pool.query(`
        SELECT
          cs.connection_type AS conn,
          COUNT(*) AS sessions,
          COUNT(*) FILTER (WHERE (${statusSql}) = 'approved') AS approved,
          COUNT(*) FILTER (WHERE cs.payment_attempts > 0) AS attempts
        FROM checkout_sessions cs ${join}
        WHERE ${dateClause(range, 'cs', pC)} AND cs.connection_type IS NOT NULL
        GROUP BY 1 ORDER BY sessions DESC
      `, pC);

      const pDc = [];
      const declineQ = pool.query(`
        SELECT
          COALESCE(NULLIF(cs.decline_class, ''), 'other') AS cls,
          COUNT(*) AS sessions,
          COUNT(*) FILTER (WHERE (${statusSql}) = 'approved') AS approved
        FROM checkout_sessions cs ${join}
        WHERE ${dateClause(range, 'cs', pDc)}
          AND cs.decline_class IS NOT NULL
        GROUP BY 1
        ORDER BY sessions DESC
        LIMIT 10
      `, pDc);

      const [friction, inst, tds, bump, retry, attr, health, paste, speed, behavior, conn, decline] = await Promise.all([
        frictionQ, instQ, tdsQ, bumpQ, retryQ, attrQ, healthQ, pasteQ, speedQ, behaviorQ, connQ, declineQ
      ]);

      const t = tds.rows[0] || {};
      const b = bump.rows[0] || {};
      const r = retry.rows[0] || {};
      const h = health.rows[0] || {};
      const pct = (num, den) => (Number(den) > 0 ? Math.round((Number(num) / Number(den)) * 1000) / 10 : null);

      res.json({
        success: true,
        friction: friction.rows.map(x => ({
          field: x.field, type: x.type, blurs: +x.blurs,
          avgMs: x.avg_ms == null ? null : +x.avg_ms,
          avgCorrections: x.avg_corrections == null ? null : +x.avg_corrections,
          invalids: +x.invalids, pastes: +x.pastes,
          invalidRate: pct(x.invalids, x.blurs)
        })),
        installments: inst.rows.map(x => ({
          installments: +x.installments, sessions: +x.sessions,
          approved: +x.approved, attempts: +x.attempts,
          approvalRate: pct(x.approved, x.attempts)
        })),
        threeDs: {
          with3ds: +(t.with_3ds || 0), started: +(t.started || 0),
          completed: +(t.completed || 0), abandoned: +(t.abandoned || 0),
          returned: +(t.returned || 0), left: +(t.left_3ds || 0),
          approvalWith: pct(t.appr_3ds, t.att_3ds),
          approvalWithout: pct(t.appr_no, t.att_no),
          transY: +(t.tds_y || 0), transN: +(t.tds_n || 0),
          methodUrl: +(t.method_url || 0), postmessage: +(t.postmessage || 0),
          untrustedBuy: +(t.untrusted_buy || 0), inApp: +(t.in_app || 0),
          entryPaste: +(t.entry_paste || 0), entryTyped: +(t.entry_typed || 0),
          entryAutofill: +(t.entry_autofill || 0),
          avgChargeMs: t.avg_charge_ms == null ? null : +t.avg_charge_ms,
          avgDwellMs: t.avg_dwell_ms == null ? null : +t.avg_dwell_ms,
          duplicateCharge: +(t.duplicate_charge || 0),
          priceMismatch: +(t.price_mismatch || 0),
          jsErrorSessions: +(t.js_error_sessions || 0),
          longtaskSessions: +(t.longtask_sessions || 0)
        },
        declineClasses: decline.rows.map(x => ({
          cls: x.cls, sessions: +x.sessions, approved: +x.approved
        })),
        bumpCoupon: {
          bumpAdded: +(b.bump_added || 0), couponUsed: +(b.coupon_used || 0),
          totalSessions: +(b.total_sessions || 0),
          bumpRate: pct(b.bump_added, b.total_sessions),
          couponRate: pct(b.coupon_used, b.total_sessions)
        },
        retry: {
          retried: +(r.retried || 0), retriedApproved: +(r.retried_approved || 0),
          single: +(r.single || 0), singleApproved: +(r.single_approved || 0),
          retryApprovalRate: pct(r.retried_approved, r.retried),
          singleApprovalRate: pct(r.single_approved, r.single)
        },
        attribution: attr.rows.map(x => ({
          source: x.source, campaign: x.campaign, sessions: +x.sessions,
          approved: +x.approved, attempts: +x.attempts,
          approvalRate: pct(x.approved, x.attempts)
        })),
        health: {
          total: +(h.total || 0), noEmail: +(h.no_email || 0),
          noCurrency: +(h.no_currency || 0), withCard: +(h.with_card || 0),
          noValue: +(h.no_value || 0), noCountry: +(h.no_country || 0),
          pastedCard: +((paste.rows[0] || {}).pasted_card || 0)
        },
        speed: speed.rows.map(x => ({
          label: String(x.bucket).split('|')[1] || x.bucket,
          sessions: +x.sessions, approved: +x.approved, attempts: +x.attempts,
          approvalRate: pct(x.approved, x.attempts)
        })),
        behavior: (() => {
          const be = behavior.rows[0] || {};
          return {
            autofillSessions: +(be.autofill_sessions || 0),
            autofillKnown: +(be.autofill_known || 0),
            autofillRate: pct(be.autofill_sessions, be.autofill_known),
            autofillCardApproval: pct(be.autofill_card_appr, be.autofill_card_att),
            rageSessions: +(be.rage_sessions || 0),
            rageKnown: +(be.rage_known || 0),
            connections: conn.rows.map(c => ({
              type: c.conn, sessions: +c.sessions, approved: +c.approved,
              attempts: +c.attempts, approvalRate: pct(c.approved, c.attempts)
            }))
          };
        })()
      });
    } catch (error) {
      console.error('Error getting checkout insights:', error);
      res.status(500).json({ success: false, error: error.message });
    }
  });

  // GET /api/admin/checkout-analytics/recovery — recusadas/abandonadas agrupadas
  // por motivo, com lista de contatos (e-mail limpo + dedup) pronta pra reengajar.
  router.get('/api/admin/checkout-analytics/recovery', authenticateToken, async (req, res) => {
    try {
      const range = parseDateRange(req);
      const statusSql = saleStatusExpr('cs');
      const join = saleMatchJoin('cs');
      const grp = grpKeySql('cs');
      const p = [];
      const dc = dateClause(range, 'cs', p);
      const q = await pool.query(`
        WITH base AS (
          SELECT DISTINCT ON (${grp})
            ${grp} AS grp, cs.email, cs.phone, cs.country, cs.currency,
            cs.order_value, cs.card_brand, cs.card_bin, cs.gateway_code,
            cs.gateway_message, cs.created_at, (${statusSql}) AS st
          FROM checkout_sessions cs ${join}
          WHERE ${dc} AND cs.email IS NOT NULL
          ORDER BY ${grp}, cs.created_at DESC
        )
        SELECT * FROM base
        WHERE st IN ('refused','attempted','abandoned')
        ORDER BY created_at DESC
        LIMIT 500
      `, p);

      const reasonOf = (code, msg, st) => {
        const t = `${code || ''} ${msg || ''}`.toLowerCase();
        if (st === 'abandoned') return 'Abandonou';
        if (/insufficient|saldo|funds|51/.test(t)) return 'Saldo insuficiente';
        if (/3ds|three|authentication|challenge/.test(t)) return '3DS / autenticação';
        if (/do.?not.?honor|05/.test(t)) return 'Do not honor';
        if (/stolen|lost|pickup|04|07|41|43/.test(t)) return 'Cartão bloqueado';
        if (/cvv|cvc|security|n7/.test(t)) return 'CVV inválido';
        if (/fraud/.test(t)) return 'Suspeita de fraude';
        if (/expir/.test(t)) return 'Cartão expirado';
        if (st === 'attempted') return 'Tentou sem resposta';
        return 'Recusa (motivo não capturado)';
      };

      const groups = {};
      q.rows.forEach(row => {
        const reason = reasonOf(row.gateway_code, row.gateway_message, row.st);
        if (!groups[reason]) groups[reason] = { reason, count: 0, emails: [], valueUsd: 0 };
        groups[reason].count++;
        if (row.email && groups[reason].emails.length < 200) groups[reason].emails.push(row.email);
        groups[reason].valueUsd += toUsd(row.order_value, row.currency);
      });
      const list = Object.values(groups)
        .map(g => ({ ...g, valueUsd: Math.round(g.valueUsd * 100) / 100 }))
        .sort((a, b) => b.count - a.count);

      res.json({ success: true, total: q.rows.length, groups: list });
    } catch (error) {
      console.error('Error getting recovery:', error);
      res.status(500).json({ success: false, error: error.message });
    }
  });

  // GET /api/admin/checkout-analytics/geo — quebra por país e device com aprovação
  router.get('/api/admin/checkout-analytics/geo', authenticateToken, async (req, res) => {
    try {
      const range = parseDateRange(req);
      const statusSql = saleStatusExpr('cs');
      const join = saleMatchJoin('cs');

      const pCo = [];
      const countryQ = pool.query(`
        SELECT
          COALESCE(NULLIF(cs.ip_country, ''), NULLIF(cs.country, ''), '(desconhecido)') AS country,
          BOOL_OR(cs.ip_country IS NOT NULL) AS by_ip,
          COUNT(*) AS sessions,
          COUNT(*) FILTER (WHERE (${statusSql}) = 'approved') AS approved,
          COUNT(*) FILTER (WHERE cs.payment_attempts > 0) AS attempts
        FROM checkout_sessions cs ${join}
        WHERE ${dateClause(range, 'cs', pCo)}
        GROUP BY 1 ORDER BY approved DESC, sessions DESC LIMIT 20
      `, pCo);

      const pDe = [];
      const deviceQ = pool.query(`
        SELECT
          COALESCE(NULLIF(cs.platform, ''), CASE WHEN cs.is_mobile THEN 'mobile' ELSE 'desktop' END) AS device,
          COUNT(*) AS sessions,
          COUNT(*) FILTER (WHERE (${statusSql}) = 'approved') AS approved,
          COUNT(*) FILTER (WHERE cs.payment_attempts > 0) AS attempts
        FROM checkout_sessions cs ${join}
        WHERE ${dateClause(range, 'cs', pDe)}
        GROUP BY 1 ORDER BY sessions DESC LIMIT 12
      `, pDe);

      const [country, device] = await Promise.all([countryQ, deviceQ]);
      const pct = (n, d) => (Number(d) > 0 ? Math.round((Number(n) / Number(d)) * 1000) / 10 : null);

      res.json({
        success: true,
        countries: country.rows.map(x => ({
          country: x.country, byIp: !!x.by_ip, sessions: +x.sessions,
          approved: +x.approved, attempts: +x.attempts, approvalRate: pct(x.approved, x.attempts)
        })),
        devices: device.rows.map(x => ({
          device: x.device, sessions: +x.sessions, approved: +x.approved,
          attempts: +x.attempts, approvalRate: pct(x.approved, x.attempts)
        }))
      });
    } catch (error) {
      console.error('Error getting geo:', error);
      res.status(500).json({ success: false, error: error.message });
    }
  });

  // GET /api/admin/checkout-analytics/customer?q= — visão 360 de uma pessoa:
  // todas as sessões/tentativas (agrupadas por dedup) por e-mail, cartão ou telefone.
  router.get('/api/admin/checkout-analytics/customer', authenticateToken, async (req, res) => {
    try {
      const q = (req.query.q || '').toString().trim().toLowerCase();
      if (!q || q.length < 3) return res.json({ success: true, sessions: [], summary: null });

      const statusSql = saleStatusExpr('cs');
      const join = saleMatchJoin('cs');
      const grp = grpKeySql('cs');
      const digits = q.replace(/\D/g, '');

      const params = ['%' + q + '%'];
      let match = `LOWER(cs.email) LIKE $1`;
      if (digits.length >= 4) {
        params.push(digits.slice(-4));
        match += ` OR cs.card_last4 = $${params.length}`;
      }
      if (digits.length >= 6) {
        params.push(digits.slice(0, 6));
        match += ` OR cs.card_bin = $${params.length}`;
      }
      if (digits.length >= 8) {
        params.push('%' + digits + '%');
        match += ` OR regexp_replace(COALESCE(cs.phone, ''), '\\D', '', 'g') LIKE $${params.length}`;
      }

      const sql = `
        WITH matches AS (
          SELECT DISTINCT ${grp} AS grp
          FROM checkout_sessions cs
          WHERE (${match})
          LIMIT 80
        )
        SELECT
          cs.session_id, cs.email, cs.phone, cs.country, cs.ip_country, cs.created_at,
          cs.page_type, cs.payment_method, cs.card_brand, cs.card_bin, cs.card_last4,
          cs.installments, cs.order_value, cs.currency, cs.gateway_code, cs.gateway_message,
          cs.platform, cs.utm_source, cs.utm_campaign,
          sale.tx_id AS sale_tx_id, sale.tx_product AS sale_product,
          (${statusSql}) AS sale_status
        FROM checkout_sessions cs ${join}
        WHERE ${grp} IN (SELECT grp FROM matches)
        ORDER BY cs.created_at DESC
        LIMIT 120
      `;
      const r = await pool.query(sql, params);
      const rows = r.rows;

      let approved = 0, approvedUsd = 0;
      const cards = new Set();
      const emails = new Set();
      rows.forEach(s => {
        if (s.sale_status === 'approved') { approved++; approvedUsd += toUsd(s.order_value, s.currency); }
        if (s.card_bin && s.card_last4) cards.add(s.card_bin + '****' + s.card_last4);
        if (s.email) emails.add(s.email);
      });

      res.json({
        success: true,
        summary: rows.length ? {
          sessions: rows.length,
          approved,
          approvedUsd: Math.round(approvedUsd * 100) / 100,
          distinctCards: cards.size,
          emails: Array.from(emails).slice(0, 10),
          firstSeen: rows[rows.length - 1].created_at,
          lastSeen: rows[0].created_at
        } : null,
        sessions: rows
      });
    } catch (error) {
      console.error('Error getting customer 360:', error);
      res.status(500).json({ success: false, error: error.message });
    }
  });

  return router;
}

module.exports = createRouter;
