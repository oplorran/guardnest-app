/**
 * Panorama de métricas do funil (vendas, e-mails, blast, leads).
 * Env: DATABASE_URL, NODE_ENV=production
 * Fuso: America/Sao_Paulo (Brasília).
 */
const pool = require('../src/database');
const TZ = 'America/Sao_Paulo';
const NUM = `NULLIF(regexp_replace(replace(COALESCE(value,''),',','.'),'[^0-9.]','','g'),'')::numeric`;

async function q(sql, a = []) {
  try { return (await pool.query(sql, a)).rows; } catch (e) { return [{ error: e.message }]; }
}
function show(title, rows) {
  console.log('\n=== ' + title + ' ===');
  console.table(rows);
}

(async () => {
  show('VENDAS APROVADAS (resumo, R$)', await q(`
    WITH t AS (
      SELECT created_at, ${NUM} v, (created_at AT TIME ZONE '${TZ}')::date d
      FROM transactions WHERE lower(status)='approved'
    ), hoje AS (SELECT (now() AT TIME ZONE '${TZ}')::date dd)
    SELECT
      count(*) FILTER (WHERE d = (SELECT dd FROM hoje)) AS hoje_qtd,
      round(COALESCE(sum(v) FILTER (WHERE d = (SELECT dd FROM hoje)),0),2) AS hoje_rs,
      count(*) FILTER (WHERE d = (SELECT dd FROM hoje) - 1) AS ontem_qtd,
      round(COALESCE(sum(v) FILTER (WHERE d = (SELECT dd FROM hoje) - 1),0),2) AS ontem_rs,
      count(*) FILTER (WHERE created_at > now() - interval '7 days') AS d7_qtd,
      round(COALESCE(sum(v) FILTER (WHERE created_at > now() - interval '7 days'),0),2) AS d7_rs,
      count(*) FILTER (WHERE created_at > now() - interval '30 days') AS d30_qtd,
      round(COALESCE(sum(v) FILTER (WHERE created_at > now() - interval '30 days'),0),2) AS d30_rs
    FROM t`));

  show('VENDAS por dia (últimos 8d, SP)', await q(`
    SELECT (created_at AT TIME ZONE '${TZ}')::date AS dia, count(*) qtd,
      round(COALESCE(sum(${NUM}),0),2) AS rs
    FROM transactions WHERE lower(status)='approved' AND created_at > now() - interval '8 days'
    GROUP BY 1 ORDER BY 1 DESC`));

  show('STATUS das transações (30d)', await q(`
    SELECT status, count(*) qtd FROM transactions
    WHERE created_at > now() - interval '30 days' GROUP BY 1 ORDER BY 2 DESC`));

  show('E-MAILS Resend — eventos (24h)', await q(`
    SELECT event_type, count(*) qtd FROM resend_events
    WHERE created_at > now() - interval '24 hours' GROUP BY 1 ORDER BY 2 DESC`));

  show('DISPATCH LOG (24h por categoria)', await q(`
    SELECT category, count(*) qtd FROM email_dispatch_log
    WHERE sent_at > now() - interval '24 hours' GROUP BY 1 ORDER BY 2 DESC`));

  show('BLAST — domínios em aquecimento', await q(`
    SELECT from_email, active, warmup_day FROM resend_blast_domains ORDER BY added_at`));

  show('SUPRESSÕES (bounce/queixa) — total e 24h', await q(`
    SELECT count(*) total, count(*) FILTER (WHERE created_at > now() - interval '24 hours') ult_24h
    FROM resend_suppressions`));

  show('LEADS', await q(`
    SELECT count(*) total,
      count(*) FILTER (WHERE funnel_source='recovered_ac') recuperados_ac,
      count(*) FILTER (WHERE created_at > now() - interval '24 hours') novos_24h
    FROM leads`));

  show('VALIDAÇÃO de e-mail (MillionVerifier)', await q(`
    SELECT count(*) total, count(*) FILTER (WHERE sendable) enviaveis,
      count(*) FILTER (WHERE NOT sendable) descartados FROM email_validation`));

  await pool.end();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
