const { Client } = require('pg');
(async () => {
  const c = new Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
  c.query_timeout = 120000;
  await c.connect();

  console.log('Criando lookup de países...');
  
  // Criar tabela temporária com email → country_code (mais recente)
  await c.query(`CREATE TEMP TABLE _email_country AS
    SELECT DISTINCT ON (lower(email)) lower(email) as email, country_code
    FROM (
      SELECT email, country_code FROM leads WHERE country_code IS NOT NULL AND country_code != '' AND created_at > now() - interval '180 days'
      UNION ALL
      SELECT email, country_code FROM insta_stalker_leads WHERE country_code IS NOT NULL AND country_code != '' AND created_at > now() - interval '180 days'
    ) x ORDER BY lower(email), country_code`);
  await c.query(`CREATE INDEX ON _email_country(email)`);
  
  const cnt = await c.query(`SELECT COUNT(*) n FROM _email_country`);
  console.log('Lookup criado:', cnt.rows[0].n, 'emails com país\n');

  // Separar Insta vs Zap: quem tem lead em insta_stalker_leads = Insta, senão = Zap
  await c.query(`CREATE TEMP TABLE _insta_emails AS
    SELECT DISTINCT lower(email) as email FROM insta_stalker_leads WHERE created_at > now() - interval '180 days'`);
  await c.query(`CREATE INDEX ON _insta_emails(email)`);

  // INSTA EN
  const insta = await c.query(`
    SELECT COALESCE(ec.country_code, 'UNKNOWN') country, COUNT(*) vendas, COUNT(DISTINCT t.email) compradores, ROUND(SUM(t.value::numeric)) receita
    FROM transactions t
    LEFT JOIN _email_country ec ON ec.email = lower(t.email)
    WHERE t.status='approved' AND t.created_at > now() - interval '180 days'
      AND t.funnel_language = 'en'
      AND t.product !~* 'credit|cu[1-7]|Console|Message Vault|360|VIP|Invisible|Live|Multi|AI Behav|View-once|Temporary'
      AND EXISTS (SELECT 1 FROM _insta_emails ie WHERE ie.email = lower(t.email))
    GROUP BY 1 ORDER BY 2 DESC`);

  console.log('═══════════════════════════════════════════════════════════');
  console.log('       RANKING DE PAÍSES — FUNIL INSTA EN (6 MESES)');
  console.log('═══════════════════════════════════════════════════════════');
  console.log('#    País            Vendas   Compradores   Receita ($)');
  console.log('───────────────────────────────────────────────────────────');
  let pos = 0;
  for (const r of insta.rows) {
    pos++;
    console.log(`${String(pos).padStart(3)}  ${r.country.padEnd(16)} ${String(r.vendas).padStart(6)}   ${String(r.compradores).padStart(11)}   $${String(Math.round(r.receita)).padStart(10)}`);
  }
  const ti = insta.rows.reduce((s,x)=>s+parseInt(x.vendas),0);
  const ri = insta.rows.reduce((s,x)=>s+parseFloat(x.receita),0);
  console.log('───────────────────────────────────────────────────────────');
  console.log(`     TOTAL           ${String(ti).padStart(6)}                  $${String(Math.round(ri)).padStart(10)}\n`);

  // ZAP EN (quem NÃO é Insta)
  const zap = await c.query(`
    SELECT COALESCE(ec.country_code, 'UNKNOWN') country, COUNT(*) vendas, COUNT(DISTINCT t.email) compradores, ROUND(SUM(t.value::numeric)) receita
    FROM transactions t
    LEFT JOIN _email_country ec ON ec.email = lower(t.email)
    WHERE t.status='approved' AND t.created_at > now() - interval '180 days'
      AND t.funnel_language = 'en'
      AND t.product !~* 'credit|cu[1-7]|Console|Message Vault|360|VIP|Invisible|Live|Multi|AI Behav|View-once|Temporary'
      AND NOT EXISTS (SELECT 1 FROM _insta_emails ie WHERE ie.email = lower(t.email))
    GROUP BY 1 ORDER BY 2 DESC`);

  console.log('═══════════════════════════════════════════════════════════');
  console.log('       RANKING DE PAÍSES — FUNIL ZAP EN (6 MESES)');
  console.log('═══════════════════════════════════════════════════════════');
  console.log('#    País            Vendas   Compradores   Receita ($)');
  console.log('───────────────────────────────────────────────────────────');
  pos = 0;
  for (const r of zap.rows) {
    pos++;
    console.log(`${String(pos).padStart(3)}  ${r.country.padEnd(16)} ${String(r.vendas).padStart(6)}   ${String(r.compradores).padStart(11)}   $${String(Math.round(r.receita)).padStart(10)}`);
  }
  const tz = zap.rows.reduce((s,x)=>s+parseInt(x.vendas),0);
  const rz = zap.rows.reduce((s,x)=>s+parseFloat(x.receita),0);
  console.log('───────────────────────────────────────────────────────────');
  console.log(`     TOTAL           ${String(tz).padStart(6)}                  $${String(Math.round(rz)).padStart(10)}`);

  await c.end();
})().catch(e => { console.error(e.message); process.exit(1); });
