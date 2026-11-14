// Checkout de crédito: aprovado vs recusado, meio de pagamento, e comparação com o front.
// Uso: NODE_ENV=production DATABASE_URL=... node _scripts/credit_checkout_audit.js [dias]
const { Client } = require('pg');

const DAYS = String(parseInt(process.argv[2] || '7', 10));

const SQL = `
WITH ev AS (
  SELECT
    coalesce(body#>>'{body,event}', body->>'event') evt,
    coalesce(body#>'{body,data}', body->'data') d
  FROM postback_logs
  WHERE created_at > now() - ($1 || ' days')::interval
    AND body::text ILIKE '%paggins%' OR (created_at > now() - ($1 || ' days')::interval AND body::text ILIKE '%paymentMethod%')
)
SELECT
  CASE WHEN (d->>'productName') ~* 'cr[eé]dit' OR (d->>'productName') ~* 'credits' THEN 'CRÉDITO' ELSE 'outros' END grupo,
  lower(coalesce(d->>'paymentMethod', '?')) metodo,
  coalesce(evt, '?') evento,
  COUNT(*) n
FROM ev
WHERE d IS NOT NULL
GROUP BY 1, 2, 3
ORDER BY 1, 4 DESC`;

(async () => {
  const c = new Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
  await c.connect();
  const r = await c.query(SQL, [DAYS]);
  let g = null;
  for (const x of r.rows) {
    if (x.grupo !== g) { g = x.grupo; console.log(`\n=== ${g} ===`); }
    console.log(`  ${String(x.n).padStart(5)}  ${x.metodo.padEnd(14)} ${x.evento}`);
  }
  const names = await c.query(`
    SELECT coalesce(body#>>'{body,data,productName}', body#>>'{data,productName}') p, COUNT(*) n
    FROM postback_logs WHERE created_at > now() - ($1 || ' days')::interval
      AND coalesce(body#>>'{body,data,productName}', body#>>'{data,productName}') ~* 'cr[eé]dit'
    GROUP BY 1 ORDER BY 2 DESC LIMIT 10`, [DAYS]);
  console.log('\n=== produtos de crédito nos webhooks ===');
  for (const x of names.rows) console.log(`  ${String(x.n).padStart(5)}  ${x.p}`);
  await c.end();
})().catch((e) => { console.error(e.message); process.exit(1); });
