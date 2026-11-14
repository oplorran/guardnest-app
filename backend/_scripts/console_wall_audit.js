// O comprador ativo no console bate na "parede" (saldo baixo)? E quem bate, compra?
// Também mede o A/B de créditos de boas-vindas (0 vs 90).
// Uso: NODE_ENV=production DATABASE_URL=... node _scripts/console_wall_audit.js [dias]
const { Client } = require('pg');

const DAYS = String(parseInt(process.argv[2] || '7', 10));

const COHORT = `
  SELECT u.id, lower(u.email) em, u.credits, u.total_active_seconds secs, u.locale,
    (SELECT coalesce(SUM(delta), 0) FROM zapspy_credit_ledger l WHERE l.user_id = u.id::text AND l.reason = 'welcome') welcome,
    (SELECT coalesce(SUM(delta), 0) FROM zapspy_credit_ledger l WHERE l.user_id = u.id::text AND l.reason = 'daily') daily,
    (SELECT coalesce(-SUM(delta), 0) FROM zapspy_credit_ledger l WHERE l.user_id = u.id::text AND l.delta < 0) spent,
    (SELECT COUNT(*) FROM zapspy_credit_ledger l WHERE l.user_id = u.id::text AND l.reason = 'recharge') recharges,
    (SELECT MIN(balance_after) FROM zapspy_credit_ledger l WHERE l.user_id = u.id::text) min_bal
  FROM zapspy_users u
  WHERE u.created_at > now() - ($1 || ' days')::interval
    AND coalesce(u.total_active_seconds, 0) > 30`;

(async () => {
  const c = new Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
  await c.connect();

  const wall = await c.query(`
    WITH u AS (${COHORT})
    SELECT
      COUNT(*) users,
      COUNT(*) FILTER (WHERE min_bal <= 10) hit_wall,
      COUNT(*) FILTER (WHERE min_bal <= 10 AND recharges > 0) wall_bought,
      COUNT(*) FILTER (WHERE min_bal > 10) never_wall,
      COUNT(*) FILTER (WHERE min_bal > 10 AND recharges > 0) nowall_bought,
      COUNT(*) FILTER (WHERE recharges > 0) bought,
      ROUND(AVG(spent)) avg_spent, ROUND(AVG(daily)) avg_daily, ROUND(AVG(welcome)) avg_welcome,
      ROUND(AVG(credits)) avg_balance_now
    FROM u`, [DAYS]);
  const w = wall.rows[0];
  const pc = (a, b) => (+b ? Math.round((100 * +a) / +b) + '%' : '-');
  console.log(`\n=== Usuários ativos no console criados nos últimos ${DAYS}d: ${w.users} ===`);
  console.log(`  Bateram na parede (saldo <=10)     ${w.hit_wall}  (${pc(w.hit_wall, w.users)})`);
  console.log(`    → destes, compraram               ${w.wall_bought}  (${pc(w.wall_bought, w.hit_wall)})`);
  console.log(`  Nunca ficaram sem saldo             ${w.never_wall}  (${pc(w.never_wall, w.users)})`);
  console.log(`    → destes, compraram               ${w.nowall_bought}  (${pc(w.nowall_bought, w.never_wall)})`);
  console.log(`  Compraram (total)                   ${w.bought}  (${pc(w.bought, w.users)})`);
  console.log(`  Médias: gastou ${w.avg_spent} · ganhou daily ${w.avg_daily} · welcome ${w.avg_welcome} · saldo agora ${w.avg_balance_now}`);

  const ab = await c.query(`
    WITH u AS (${COHORT})
    SELECT CASE WHEN welcome = 0 THEN '0 (sem welcome)' WHEN welcome BETWEEN 1 AND 99 THEN '1-99' ELSE '100+' END grp,
      COUNT(*) users, COUNT(*) FILTER (WHERE recharges > 0) bought,
      ROUND(AVG(spent)) avg_spent, COUNT(*) FILTER (WHERE min_bal <= 10) hit_wall
    FROM u GROUP BY 1 ORDER BY 1`, [DAYS]);
  console.log(`\n=== A/B créditos de boas-vindas ===`);
  for (const r of ab.rows) console.log(`  welcome ${r.grp.padEnd(16)} usuários ${String(r.users).padStart(4)}  compraram ${String(r.bought).padStart(3)} (${pc(r.bought, r.users)})  bateram parede ${pc(r.hit_wall, r.users)}  gasto médio ${r.avg_spent}`);

  await c.end();
})().catch((e) => { console.error(e.message); process.exit(1); });
