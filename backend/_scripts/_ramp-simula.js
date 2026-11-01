'use strict';
// READ-ONLY. Roda EXATAMENTE a conta que o auto-ramp faria, sem alterar nada.
// Mostra que decisão ele tomaria se fosse religado hoje.
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const TZ = 'America/Sao_Paulo';
const PASSOS = [6000, 12000, 25000, 40000, 60000];
const SOBE = 18, DESCE = 10, COLAPSO = 3, FRAC = 0.5;

(async () => {
    const m = await pool.query(`
        WITH sent AS (
            SELECT DISTINCT lower(email) AS email FROM email_dispatch_log
             WHERE (sent_at AT TIME ZONE $1)::date = (now() AT TIME ZONE $1)::date - 1
               AND status='sent' AND category LIKE 'blast_%' AND category NOT LIKE 'blast_app_console%'
        ), opened AS (
            SELECT DISTINCT lower(t.email) AS email
              FROM email_tracking_events e JOIN email_tracking t ON t.track_id=e.track_id
             WHERE e.event_type='open' AND e.created_at >= now() - interval '3 days'
        )
        SELECT (SELECT count(*) FROM sent)::int sent,
               (SELECT count(*) FROM sent s WHERE s.email IN (SELECT email FROM opened))::int opened`, [TZ]);
    const sent = m.rows[0].sent, opened = m.rows[0].opened;
    const pct = sent ? 100 * opened / sent : 0;

    const cap = parseInt((await pool.query(
        `SELECT value FROM app_settings WHERE key='blast_daily_max'`)).rows[0]?.value || '12000', 10);
    let idx = 0; for (let i = 0; i < PASSOS.length; i++) if (PASSOS[i] <= cap) idx = i;
    const minSent = Math.max(1000, Math.floor(cap * FRAC));

    console.log('\n— o que o auto-ramp veria HOJE');
    console.log('   teto atual:            ' + cap + '/dia  (degrau ' + (idx + 1) + ' de ' + PASSOS.length + ')');
    console.log('   coorte de ontem:       ' + sent + ' destinatários');
    console.log('   abriram (até 3 dias):  ' + opened + '  =  ' + pct.toFixed(1) + '%');
    console.log('   sinal mínimo exigido:  ' + minSent + ' envios');

    let decisao, novo = cap;
    if (sent < minSent) decisao = 'sinal insuficiente — MANTÉM o teto';
    else if (pct < COLAPSO && idx > 0) { novo = PASSOS[0]; decisao = 'abertura < 3% (colapso) — DESPENCA pro piso ' + novo; }
    else if (pct >= SOBE && idx < PASSOS.length - 1) { novo = PASSOS[idx + 1]; decisao = 'abertura ≥ 18% — SOBE para ' + novo; }
    else if (pct < DESCE && idx > 0) { novo = PASSOS[idx - 1]; decisao = 'abertura < 10% — DESCE para ' + novo; }
    else decisao = 'abertura na faixa — MANTÉM';
    console.log('\n   DECISÃO: ' + decisao);

    console.log('\n— aferição independente: abertura pelos eventos do Resend (7d)');
    const r = await pool.query(`
        SELECT count(*) FILTER (WHERE event_type='email.delivered')::int ent,
               count(*) FILTER (WHERE event_type='email.opened')::int ab
          FROM resend_events WHERE created_at > now()-interval '7 days'`);
    const e = r.rows[0];
    console.log('   entregues=' + e.ent + '  abriram=' + e.ab + '  = ' +
        (e.ent ? (100 * e.ab / e.ent).toFixed(1) : '0') + '%');
    console.log('   (o painel do Resend mostrou ~15% de abertura e 97% de entregabilidade)');
    await pool.end();
})().catch(e => { console.error('FATAL', e.message || e); process.exit(1); });
