'use strict';

/**
 * Casa checkout_sessions com transactions (e-mail + janela de tempo).
 * Usado pelo resolver em background e no postback (match imediato).
 */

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

function windowClause(csAlias, windowDays, windowHours) {
  if (windowHours) {
    const h = Math.min(Math.max(parseInt(windowHours, 10) || 12, 1), 168);
    return `WHERE ${csAlias}.created_at > NOW() - INTERVAL '${h} hours'`;
  }
  if (windowDays) {
    const d = Math.min(Math.max(parseInt(windowDays, 10) || 4, 1), 90);
    return `WHERE ${csAlias}.created_at > NOW() - INTERVAL '${d} days'`;
  }
  return `WHERE ${csAlias}.created_at > NOW() - INTERVAL '14 days'`;
}

async function resolveCheckoutSales(pool, { windowDays, windowHours } = {}) {
  const win = windowClause('cs2', windowDays, windowHours);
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

async function resolveCheckoutSalesByEmail(pool, email) {
  const e = String(email || '').trim();
  if (!e || !e.includes('@')) return 0;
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
      WHERE cs2.created_at > NOW() - INTERVAL '48 hours'
        AND cs2.email IS NOT NULL
        AND (
          LOWER(cs2.email) = LOWER($1)
          OR EXISTS (
            SELECT 1 FROM checkout_email_pairs p
            WHERE (LOWER(p.email_original) = LOWER($1) AND LOWER(p.email_checkout) = LOWER(cs2.email))
               OR (LOWER(p.email_checkout) = LOWER($1) AND LOWER(p.email_original) = LOWER(cs2.email))
          )
        )
    ) r
    WHERE cs.session_id = r.session_id
  `;
  const res = await pool.query(sql, [e]);
  return res.rowCount;
}

function kickResolveByEmail(pool, email) {
  resolveCheckoutSalesByEmail(pool, email).catch((err) => {
    console.error('[checkout-resolver] match por e-mail:', err.message);
  });
}

module.exports = {
  saleMatchJoinHeavy,
  grpKeyHeavy,
  resolveCheckoutSales,
  resolveCheckoutSalesByEmail,
  kickResolveByEmail
};
