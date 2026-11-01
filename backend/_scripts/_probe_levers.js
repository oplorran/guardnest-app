'use strict';
// READ-ONLY. Mede as alavancas 2 (nudge de ativação) e 3 (recuperação de
// carrinho de crédito) + confirma a natureza do pico de supressões.
const { Pool } = require('pg');
const TZ = 'America/Sao_Paulo';
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
async function q(sql, p = []) { try { return (await pool.query(sql, p)).rows; } catch (e) { return [{ ERRO: e.message }]; } }
function show(t, rows) { console.log('\n=== ' + t + ' ==='); rows.forEach(r => console.log('  ' + Object.entries(r).map(([k, v]) => `${k}=${v}`).join('  '))); if (!rows.length) console.log('  (vazio)'); }

(async () => {
  // ---------- ALAVANCA 2: NUDGE DE ATIVAÇÃO ----------
  show('L2 · nudges de ativação enviados', await q(`
    SELECT count(*) FILTER (WHERE activation_emailed_at > now()-interval '24 hours')::int h24,
           count(*) FILTER (WHERE activation_emailed_at > now()-interval '48 hours')::int h48,
           count(*) FILTER (WHERE activation_emailed_at > now()-interval '7 days')::int d7,
           count(*) FILTER (WHERE activation_emailed_at IS NOT NULL)::int total
      FROM zapspy_users`));

  show('L2 · nudges por dia (7d, SP)', await q(`
    SELECT (activation_emailed_at AT TIME ZONE '${TZ}')::date dia, count(*)::int enviados
      FROM zapspy_users
     WHERE activation_emailed_at > now()-interval '7 days'
     GROUP BY 1 ORDER BY 1 DESC`));

  show('L2 · conversão (recebeu nudge 7d -> rodou análise DEPOIS)', await q(`
    WITH nudged AS (
      SELECT lower(email) email, activation_emailed_at ae
        FROM zapspy_users WHERE activation_emailed_at > now()-interval '7 days'
    )
    SELECT count(*)::int nudged,
           count(*) FILTER (WHERE conv.hit IS NOT NULL)::int converteu,
           round(100.0*count(*) FILTER (WHERE conv.hit IS NOT NULL)/greatest(count(*),1),1) pct
      FROM nudged n
      LEFT JOIN LATERAL (
        SELECT 1 hit FROM zapspy_analyses a
         WHERE lower(a.email)=n.email AND a.created_at > n.ae LIMIT 1
      ) conv ON true`));

  show('L2 · backlog elegível (conta D1+, 0 análises, ainda sem nudge)', await q(`
    SELECT count(*)::int backlog
      FROM zapspy_users u
     WHERE u.activation_emailed_at IS NULL
       AND u.created_at < now()-interval '20 hours'
       AND u.created_at > now()-interval '21 days'
       AND NOT EXISTS (SELECT 1 FROM zapspy_analyses a WHERE lower(a.email)=lower(u.email))`));

  // ---------- ALAVANCA 3: RECUPERAÇÃO DE CARRINHO (CRÉDITOS) ----------
  show('L3 · recuperações enviadas (recovery_emailed_at)', await q(`
    SELECT count(*) FILTER (WHERE recovery_emailed_at > now()-interval '24 hours')::int h24,
           count(*) FILTER (WHERE recovery_emailed_at > now()-interval '48 hours')::int h48,
           count(distinct lower(email)) FILTER (WHERE recovery_emailed_at > now()-interval '48 hours')::int emails48,
           count(*) FILTER (WHERE recovery_emailed_at IS NOT NULL)::int total
      FROM zapspy_recharges`));

  show('L3 · recuperações por dia (7d, SP)', await q(`
    SELECT (recovery_emailed_at AT TIME ZONE '${TZ}')::date dia, count(*)::int toques
      FROM zapspy_recharges WHERE recovery_emailed_at > now()-interval '7 days'
     GROUP BY 1 ORDER BY 1 DESC`));

  show('L3 · conversão (recebeu recovery 7d -> recarga APROVADA depois)', await q(`
    WITH touched AS (
      SELECT lower(email) email, min(recovery_emailed_at) ft
        FROM zapspy_recharges WHERE recovery_emailed_at > now()-interval '7 days'
        GROUP BY 1
    )
    SELECT count(*)::int emails_tocados,
           count(*) FILTER (WHERE c.hit IS NOT NULL)::int converteu,
           round(100.0*count(*) FILTER (WHERE c.hit IS NOT NULL)/greatest(count(*),1),1) pct,
           coalesce(sum(c.usd),0) usd_recuperado
      FROM touched t
      LEFT JOIN LATERAL (
        SELECT 1 hit, (r.amount_cents/100.0) usd FROM zapspy_recharges r
         WHERE lower(r.email)=t.email AND r.status='approved' AND r.approved_at > t.ft
         ORDER BY r.approved_at LIMIT 1
      ) c ON true`));

  show('L3 · pending atual (backlog) + quanto já foi tocado', await q(`
    SELECT count(*)::int pend_linhas,
           count(distinct lower(email))::int pend_emails,
           round(coalesce(sum(amount_cents),0)/100.0,2) pend_usd,
           count(*) FILTER (WHERE recovery_emailed_at IS NOT NULL)::int ja_tocadas,
           count(*) FILTER (WHERE recovery_emailed_at IS NULL)::int nunca_tocadas
      FROM zapspy_recharges WHERE status='pending'`));

  show('L3 · distribuição de recovery_touches (pending)', await q(`
    SELECT coalesce(recovery_touches,0) toques, count(*)::int n
      FROM zapspy_recharges WHERE status='pending' GROUP BY 1 ORDER BY 1`));

  // ---------- (b) SUPRESSÕES: natureza do pico ----------
  show('SUP · por reason por dia (7d, SP)', await q(`
    SELECT (created_at AT TIME ZONE '${TZ}')::date dia,
           count(*) FILTER (WHERE reason='ac_unsubscribe')::int ac_unsub,
           count(*) FILTER (WHERE reason='ac_bounce')::int ac_bounce,
           count(*) FILTER (WHERE reason='email.bounced')::int bounced,
           count(*) FILTER (WHERE reason='email.complained')::int complained
      FROM resend_suppressions WHERE created_at > now()-interval '7 days'
     GROUP BY 1 ORDER BY 1 DESC`));

  show('SUP · bounces/complaints REAIS via resend_events (7d, SP)', await q(`
    SELECT (created_at AT TIME ZONE '${TZ}')::date dia,
           count(*) FILTER (WHERE event_type='email.delivered')::int entregues,
           count(*) FILTER (WHERE event_type='email.bounced')::int bounced,
           count(*) FILTER (WHERE event_type='email.complained')::int complained
      FROM resend_events WHERE created_at > now()-interval '7 days'
     GROUP BY 1 ORDER BY 1 DESC`));

  await pool.end();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
