/* eslint-disable no-console */
// Snapshot único de saúde: conversão comprador->conta (hoje), contas na última
// hora (proxy de entrega chegando) e volume frio 24h vs teto. Imprime uma linha
// MONITOR_TICK e, em transições relevantes, MONITOR_ALERT. Estado em /tmp pra só
// alertar na virada (não a cada tick).
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Pool } = require('pg');

const CAP = parseInt(process.env.BLAST_DAILY_MAX || '25000', 10);
const CONV_GOOD = 35; // % conversão do dia considerada "recuperada"
const STATE = path.join(os.tmpdir(), 'zapspy_monitor_state.json');

const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false }, max: 2, statement_timeout: 25000 });
const one = async (s) => { try { return (await pool.query(s)).rows[0]; } catch (e) { return { erro: e.message }; } };

const COLD = `category LIKE 'blast_%' AND category NOT LIKE 'blast_app_console%'`;
const ACTIVE_2H = 3000; // >3k frio em 2h = voltou a blastar forte (fura cicatrização)

(async () => {
  const cold = await one(`SELECT
     (SELECT COUNT(*)::int FROM email_dispatch_log WHERE status='sent' AND sent_at > NOW()-INTERVAL '24 hours' AND ${COLD}) AS h24,
     (SELECT COUNT(*)::int FROM email_dispatch_log WHERE status='sent' AND sent_at > NOW()-INTERVAL '2 hours' AND ${COLD}) AS h2,
     (SELECT COUNT(*)::int FROM email_dispatch_log WHERE status='sent' AND ${COLD}
        AND sent_at > date_trunc('day', now() AT TIME ZONE 'America/Sao_Paulo') AT TIME ZONE 'America/Sao_Paulo') AS today`);
  const conv = await one(`WITH b AS (SELECT lower(t.email) AS email, MIN(t.created_at) AS compra
       FROM transactions t WHERE t.status='approved' AND t.email<>''
         AND t.created_at > date_trunc('day', now() AT TIME ZONE 'America/Sao_Paulo') AT TIME ZONE 'America/Sao_Paulo'
         AND NOT (t.product ILIKE '%credit%' OR t.product ILIKE '%crédito%') GROUP BY 1)
     SELECT COUNT(*)::int AS buyers, COUNT(u.id)::int AS accounts,
            COUNT(*) FILTER (WHERE u.created_at IS NOT NULL AND u.created_at - b.compra < interval '1 hour')::int AS accounts1h
     FROM b LEFT JOIN zapspy_users u ON lower(u.email)=b.email AND u.created_at>=b.compra`);
  const lastHour = await one(`SELECT COUNT(*)::int AS n FROM zapspy_users WHERE created_at > NOW()-INTERVAL '1 hour'`);
  const delivHour = await one(`SELECT COUNT(*)::int AS n FROM ac_delivery_sent WHERE sent_at > NOW()-INTERVAL '1 hour'`).catch(() => ({ n: 0 }));

  const buyers = conv.buyers || 0;
  const pct = buyers ? Math.round((conv.accounts / buyers) * 1000) / 10 : 0;
  const ts = new Date().toISOString();
  console.log(`MONITOR_TICK ${ts} | conv_hoje=${conv.accounts}/${buyers} (${pct}%) em1h=${conv.accounts1h} | contas_ult_hora=${lastHour.n} | entregas_backend_ult_hora=${delivHour.n} | frio_hoje=${cold.today}/${CAP} frio_2h=${cold.h2} frio_24h=${cold.h24}(resíduo)`);

  let prev = {};
  try { prev = JSON.parse(fs.readFileSync(STATE, 'utf8')); } catch (_) {}
  if (pct >= CONV_GOOD && (prev.pct || 0) < CONV_GOOD && buyers >= 20) {
    console.log(`MONITOR_ALERT conversão do dia recuperou pra ${pct}% (>=${CONV_GOOD}%) — entrega/Resend aquecendo bem.`);
  }
  if (cold.today > CAP && (prev.today || 0) <= CAP) {
    console.log(`MONITOR_ALERT frio do DIA furou o teto: ${cold.today}/${CAP} — checar drivers.`);
  }
  if (cold.h2 > ACTIVE_2H && (prev.h2 || 0) <= ACTIVE_2H) {
    console.log(`MONITOR_ALERT frio voltou a blastar forte: ${cold.h2} em 2h — cicatrização em risco.`);
  }
  try { fs.writeFileSync(STATE, JSON.stringify({ pct, today: cold.today, h2: cold.h2, at: ts })); } catch (_) {}
  await pool.end();
})();
