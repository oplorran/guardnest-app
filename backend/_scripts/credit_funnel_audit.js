// Auditoria do funil comprador → email de acesso → console → compra de crédito.
// Uso: NODE_ENV=production DATABASE_URL=... node _scripts/credit_funnel_audit.js [dias]
const { Client } = require('pg');

const DAYS = parseInt(process.argv[2] || '7', 10);

const FUNNEL_SQL = `
WITH buyers AS (
  SELECT lower(email) em, MIN(created_at) t0,
    CASE WHEN bool_or(product ~* 'Espi[aã]o') THEN 'PT' ELSE 'EN' END lang
  FROM transactions
  WHERE status = 'approved' AND monetizze_status LIKE 'pp_%'
    AND created_at > now() - ($1 || ' days')::interval
    AND created_at < now() - interval '6 hours'
    AND (product IN ('Gram Detect', 'Gram Espião') OR product ~* '^Gram Espi[aã]o - Acesso Completo')
    AND coalesce(funnel_source, '') <> 'credit_recharge'
    AND email ~ '@'
  GROUP BY 1
), f AS (
  SELECT b.*,
    EXISTS(SELECT 1 FROM resend_events r WHERE lower(r.email_to) = b.em AND r.event_type = 'email.sent'      AND r.created_at >= b.t0 - interval '5 min') rs_sent,
    EXISTS(SELECT 1 FROM resend_events r WHERE lower(r.email_to) = b.em AND r.event_type = 'email.delivered' AND r.created_at >= b.t0 - interval '5 min') rs_deliv,
    EXISTS(SELECT 1 FROM resend_events r WHERE lower(r.email_to) = b.em AND r.event_type = 'email.bounced'   AND r.created_at >= b.t0 - interval '5 min') rs_bounce,
    EXISTS(SELECT 1 FROM resend_events r WHERE lower(r.email_to) = b.em AND r.event_type = 'email.opened'    AND r.created_at >= b.t0 - interval '5 min') rs_open,
    EXISTS(SELECT 1 FROM resend_events r WHERE lower(r.email_to) = b.em AND r.event_type = 'email.clicked'   AND r.created_at >= b.t0 - interval '5 min') rs_click,
    EXISTS(SELECT 1 FROM ac_delivery_sent a WHERE lower(a.email) = b.em) ac_sent,
    EXISTS(SELECT 1 FROM resend_suppressions s WHERE lower(s.email) = b.em) suppressed,
    EXISTS(SELECT 1 FROM zapspy_access_landings l WHERE lower(l.email) = b.em) landed,
    EXISTS(SELECT 1 FROM zapspy_users u WHERE lower(u.email) = b.em) account,
    EXISTS(SELECT 1 FROM zapspy_users u WHERE lower(u.email) = b.em AND coalesce(u.total_active_seconds, 0) > 30) active,
    EXISTS(SELECT 1 FROM transactions x WHERE lower(x.email) = b.em AND x.status = 'approved' AND x.created_at > b.t0
           AND (x.funnel_source = 'credit_recharge' OR x.product ~* 'cu[0-9]|Créditos|Credits')) bought_credit
  FROM buyers b
)
SELECT lang, COUNT(*) buyers,
  SUM(rs_sent::int) rs_sent, SUM(ac_sent::int) ac_sent, SUM((rs_sent OR ac_sent)::int) any_email,
  SUM(rs_deliv::int) rs_deliv, SUM(rs_bounce::int) bounce, SUM(suppressed::int) suppressed,
  SUM(rs_open::int) opened, SUM(rs_click::int) clicked,
  SUM(landed::int) landed, SUM(account::int) account, SUM(active::int) active, SUM(bought_credit::int) credit
FROM f GROUP BY 1 ORDER BY 1`;

const ROWS = [
  ['Email enviado (Resend)', 'rs_sent'],
  ['Email enviado (ActiveCampaign)', 'ac_sent'],
  ['Recebeu ALGUM email de acesso', 'any_email'],
  ['Entregue (Resend)', 'rs_deliv'],
  ['Bounce', 'bounce'],
  ['Suprimido (não recebe mais)', 'suppressed'],
  ['Abriu', 'opened'],
  ['Clicou', 'clicked'],
  ['Entrou na página de acesso', 'landed'],
  ['Conta criada no console', 'account'],
  ['Usou o console (>30s)', 'active'],
  ['Comprou crédito', 'credit'],
];

(async () => {
  const c = new Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
  await c.connect();
  const r = await c.query(FUNNEL_SQL, [String(DAYS)]);
  for (const x of r.rows) {
    const b = +x.buyers;
    console.log(`\n===== ${x.lang} — ${b} compradores (${DAYS}d) =====`);
    for (const [label, key] of ROWS) {
      const v = +x[key];
      console.log(`  ${label.padEnd(34)}${String(v).padStart(5)}  ${Math.round((100 * v) / b)}%`);
    }
  }
  await c.end();
})().catch((e) => { console.error(e.message); process.exit(1); });
