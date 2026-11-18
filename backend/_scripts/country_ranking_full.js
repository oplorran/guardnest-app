const { Client } = require('pg');
(async () => {
  const c = new Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
  c.query_timeout = 120000;
  await c.connect();

  console.log('Criando lookup de países...');
  await c.query(`CREATE TEMP TABLE _email_country AS
    SELECT DISTINCT ON (lower(email)) lower(email) as email, country_code
    FROM (
      SELECT email, country_code FROM leads WHERE country_code IS NOT NULL AND country_code != '' AND created_at > now() - interval '180 days'
      UNION ALL
      SELECT email, country_code FROM insta_stalker_leads WHERE country_code IS NOT NULL AND country_code != '' AND created_at > now() - interval '180 days'
    ) x ORDER BY lower(email), country_code`);
  await c.query(`CREATE INDEX ON _email_country(email)`);

  await c.query(`CREATE TEMP TABLE _insta_emails AS
    SELECT DISTINCT lower(email) as email FROM insta_stalker_leads WHERE created_at > now() - interval '180 days'`);
  await c.query(`CREATE INDEX ON _insta_emails(email)`);

  function printTable(title, rows) {
    console.log('\n═══════════════════════════════════════════════════════════════════════════');
    console.log('  ' + title);
    console.log('═══════════════════════════════════════════════════════════════════════════');
    console.log('#    País            Front    Upsell   Crédito  TOTAL    Compradores  Receita ($)');
    console.log('─────────────────────────────────────────────────────────────────────────────');
    let pos = 0;
    for (const r of rows) {
      pos++;
      console.log(`${String(pos).padStart(3)}  ${r.country.padEnd(16)} ${String(r.front).padStart(6)}   ${String(r.upsell).padStart(6)}   ${String(r.credito).padStart(7)}  ${String(r.total).padStart(6)}   ${String(r.compradores).padStart(11)}  $${String(Math.round(r.receita)).padStart(10)}`);
      if (pos >= 30) break;
    }
    const tf = rows.reduce((s,x)=>s+parseInt(x.front),0);
    const tu = rows.reduce((s,x)=>s+parseInt(x.upsell),0);
    const tc = rows.reduce((s,x)=>s+parseInt(x.credito),0);
    const tt = rows.reduce((s,x)=>s+parseInt(x.total),0);
    const tr = rows.reduce((s,x)=>s+parseFloat(x.receita),0);
    console.log('─────────────────────────────────────────────────────────────────────────────');
    console.log(`     TOTAL (${rows.length} países) ${String(tf).padStart(6)}   ${String(tu).padStart(6)}   ${String(tc).padStart(7)}  ${String(tt).padStart(6)}                $${String(Math.round(tr)).padStart(10)}`);
  }

  // INSTA EN — TUDO
  const insta = await c.query(`
    SELECT COALESCE(ec.country_code, 'UNKNOWN') country,
      COUNT(*) FILTER (WHERE t.product !~* 'credit|cu[1-7]|Console|Message Vault|360|VIP|Invisible|Live|Multi|AI Behav|View-once|Temporary') front,
      COUNT(*) FILTER (WHERE t.product ~* 'Message Vault|360|VIP|Invisible|Live|Multi|AI Behav|View-once|Temporary') upsell,
      COUNT(*) FILTER (WHERE t.product ~* 'credit|cu[1-7]|Console|Crédito') credito,
      COUNT(*) total,
      COUNT(DISTINCT t.email) compradores,
      ROUND(SUM(t.value::numeric)) receita
    FROM transactions t
    LEFT JOIN _email_country ec ON ec.email = lower(t.email)
    WHERE t.status='approved' AND t.created_at > now() - interval '180 days'
      AND t.funnel_language = 'en'
      AND EXISTS (SELECT 1 FROM _insta_emails ie WHERE ie.email = lower(t.email))
    GROUP BY 1 ORDER BY 5 DESC`);
  printTable('FUNIL INSTA EN — COMPLETO (Front + Upsell + Crédito) — 6 MESES', insta.rows);

  // ZAP EN — TUDO
  const zap = await c.query(`
    SELECT COALESCE(ec.country_code, 'UNKNOWN') country,
      COUNT(*) FILTER (WHERE t.product !~* 'credit|cu[1-7]|Console|Message Vault|360|VIP|Invisible|Live|Multi|AI Behav|View-once|Temporary') front,
      COUNT(*) FILTER (WHERE t.product ~* 'Message Vault|360|VIP|Invisible|Live|Multi|AI Behav|View-once|Temporary') upsell,
      COUNT(*) FILTER (WHERE t.product ~* 'credit|cu[1-7]|Console|Crédito') credito,
      COUNT(*) total,
      COUNT(DISTINCT t.email) compradores,
      ROUND(SUM(t.value::numeric)) receita
    FROM transactions t
    LEFT JOIN _email_country ec ON ec.email = lower(t.email)
    WHERE t.status='approved' AND t.created_at > now() - interval '180 days'
      AND t.funnel_language = 'en'
      AND NOT EXISTS (SELECT 1 FROM _insta_emails ie WHERE ie.email = lower(t.email))
    GROUP BY 1 ORDER BY 5 DESC`);
  printTable('FUNIL ZAP EN — COMPLETO (Front + Upsell + Crédito) — 6 MESES', zap.rows);

  // RESUMO GERAL
  const geral = await c.query(`
    SELECT 
      COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM _insta_emails ie WHERE ie.email = lower(t.email))) insta_total,
      COUNT(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM _insta_emails ie WHERE ie.email = lower(t.email))) zap_total,
      ROUND(SUM(t.value::numeric) FILTER (WHERE EXISTS (SELECT 1 FROM _insta_emails ie WHERE ie.email = lower(t.email)))) insta_receita,
      ROUND(SUM(t.value::numeric) FILTER (WHERE NOT EXISTS (SELECT 1 FROM _insta_emails ie WHERE ie.email = lower(t.email)))) zap_receita
    FROM transactions t
    WHERE t.status='approved' AND t.created_at > now() - interval '180 days' AND t.funnel_language = 'en'`);
  const g = geral.rows[0];
  console.log('\n═══════════════════════════════════════════════════════════');
  console.log('  RESUMO GERAL (EN, 6 meses)');
  console.log('═══════════════════════════════════════════════════════════');
  console.log(`  Insta: ${g.insta_total} vendas | $${g.insta_receita}`);
  console.log(`  Zap:   ${g.zap_total} vendas | $${g.zap_receita}`);
  console.log(`  TOTAL: ${parseInt(g.insta_total)+parseInt(g.zap_total)} vendas | $${parseInt(g.insta_receita)+parseInt(g.zap_receita)}`);

  await c.end();
})().catch(e => { console.error(e.message); process.exit(1); });
