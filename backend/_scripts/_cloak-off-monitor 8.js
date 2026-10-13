'use strict';
// Monitor do teste de cloaking OFF — avisa em queda anormal (possível ban de
// conta de anúncio) ou se o cloaking for religado. Roda em loop; imprime status
// a cada ciclo e "🚨 ALERT" quando algo foge do normal (dispara notificação).
const fs = require('fs');
const { Pool } = require('pg');
const DATABASE_URL = fs.readFileSync('/tmp/zapdb', 'utf8').trim();
const pool = new Pool({ connectionString: DATABASE_URL, ssl: { rejectUnauthorized: false } });

const EVERY_MS = 20 * 60 * 1000; // 20 min
const TZ = 'America/Sao_Paulo';

async function snap() {
  // vendas última 1h vs baseline (média/h das 6h anteriores)
  const s = await pool.query(`
    SELECT
      count(*) FILTER (WHERE created_at > now()-interval '1 hour')::int v1h,
      round(count(*) FILTER (WHERE created_at <= now()-interval '1 hour' AND created_at > now()-interval '7 hours')::numeric/6,1) v_base_h
    FROM transactions WHERE status='approved' AND created_at > now()-interval '7 hours'`);
  // tráfego no funil última 1h vs baseline
  const t = await pool.query(`
    WITH e AS (
      SELECT created_at FROM whatsapp_check_logs WHERE created_at > now()-interval '7 hours'
      UNION ALL SELECT created_at FROM insta_stalker_leads WHERE created_at > now()-interval '7 hours'
    )
    SELECT count(*) FILTER (WHERE created_at > now()-interval '1 hour')::int t1h,
           round(count(*) FILTER (WHERE created_at <= now()-interval '1 hour')::numeric/6,0) t_base_h
    FROM e`);
  const c = await pool.query(`SELECT value FROM app_settings WHERE key='cloak_disabled_hosts'`);
  return { ...s.rows[0], ...t.rows[0], cloak: (c.rows[0] && c.rows[0].value) || '' };
}

async function tick() {
  try {
    const x = await snap();
    const now = new Intl.DateTimeFormat('pt-BR', { timeZone: TZ, hour: '2-digit', minute: '2-digit' }).format(new Date());
    const alerts = [];
    // tráfego despencou (principal sinal de ban): <35% do baseline e baseline relevante
    if (x.t_base_h >= 200 && x.t1h < 0.35 * x.t_base_h) {
      alerts.push(`tráfego do funil caiu p/ ${x.t1h}/h (baseline ${x.t_base_h}/h) — possível ban de conta de anúncio`);
    }
    // vendas zeraram com baseline relevante
    if (x.v_base_h >= 4 && x.v1h === 0) {
      alerts.push(`vendas zeraram na última hora (baseline ${x.v_base_h}/h)`);
    }
    // cloaking religado (tryfidelo saiu da lista de desligados)
    if (!/tryfidelo\.com/.test(x.cloak)) {
      alerts.push(`cloaking RELIGADO (cloak_disabled_hosts="${x.cloak}")`);
    }
    const line = `[${now}] vendas 1h=${x.v1h} (base ${x.v_base_h}/h) · tráfego 1h=${x.t1h} (base ${x.t_base_h}/h) · cloakOFF=[${x.cloak}]`;
    if (alerts.length) {
      console.log(`🚨 ALERT ${line}\n   → ${alerts.join('\n   → ')}`);
    } else {
      console.log(`✅ ok ${line}`);
    }
  } catch (e) {
    console.log(`(monitor erro não-fatal: ${e.message})`);
  }
}

(async () => {
  console.log('👁️ Monitor de cloaking-OFF iniciado — checa a cada 20min (ALERT em queda anormal / religamento).');
  await tick();
  setInterval(tick, EVERY_MS);
})();
