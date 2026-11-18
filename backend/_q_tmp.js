const { Client } = require('pg');
(async () => {
  const c = new Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
  await c.connect();

  // Insta leads: colunas reais
  const icols = (await c.query(`SELECT column_name FROM information_schema.columns WHERE table_name='insta_stalker_leads' ORDER BY ordinal_position`)).rows.map(r=>r.column_name);
  console.log('insta_stalker_leads cols:', icols.filter(c=>/country|ip|geo|lang|address/.test(c)).join(', '));

  // Transações: como associar país? Via lead email → country_code
  // Testar JOIN transactions → leads por email
  const test = await c.query(`
    SELECT t.email, l.country_code, l.ip_address, t.product, t.funnel_language
    FROM transactions t 
    LEFT JOIN LATERAL (
      SELECT country_code, ip_address FROM leads WHERE lower(email)=lower(t.email) AND country_code IS NOT NULL AND country_code != '' ORDER BY created_at DESC LIMIT 1
    ) l ON true
    WHERE t.status='approved' AND t.created_at > now() - interval '30 days' AND t.product !~* 'credit|cu[1-7]|Console'
    LIMIT 10`);
  console.log('\ntest join:'); test.rows.forEach(x=>console.log('  ', x.country_code || 'NULL', x.email.slice(0,15), x.product.slice(0,20)));

  // Também checar insta_stalker_leads
  const itest = await c.query(`
    SELECT t.email, il.country_code, t.product
    FROM transactions t
    LEFT JOIN LATERAL (
      SELECT country_code FROM insta_stalker_leads WHERE lower(email)=lower(t.email) AND country_code IS NOT NULL AND country_code != '' ORDER BY created_at DESC LIMIT 1
    ) il ON true
    WHERE t.status='approved' AND t.created_at > now() - interval '30 days' AND t.product !~* 'credit|cu[1-7]|Console'
    LIMIT 10`);
  console.log('\ntest insta join:'); itest.rows.forEach(x=>console.log('  ', x.country_code || 'NULL', x.email.slice(0,15), x.product.slice(0,20)));

  // Quantas transações front EN têm country via leads?
  const coverage = await c.query(`
    SELECT 
      COUNT(*) total,
      COUNT(*) FILTER (WHERE lc IS NOT NULL) com_pais_lead,
      COUNT(*) FILTER (WHERE ic IS NOT NULL) com_pais_insta,
      COUNT(*) FILTER (WHERE COALESCE(lc, ic) IS NOT NULL) com_pais_qualquer
    FROM (
      SELECT t.email,
        (SELECT country_code FROM leads WHERE lower(email)=lower(t.email) AND country_code IS NOT NULL AND country_code != '' ORDER BY created_at DESC LIMIT 1) lc,
        (SELECT country_code FROM insta_stalker_leads WHERE lower(email)=lower(t.email) AND country_code IS NOT NULL AND country_code != '' ORDER BY created_at DESC LIMIT 1) ic
      FROM transactions t
      WHERE t.status='approved' AND t.created_at > now() - interval '180 days' 
        AND t.product !~* 'credit|cu[1-7]|Console|Message Vault|360|VIP|Invisible|Live|Multi|AI Behav|View-once|Temporary'
        AND t.funnel_language = 'en'
    ) x`);
  console.log('\ncobertura de país (6 meses, front EN):', coverage.rows[0]);

  await c.end();
})().catch(e => { console.error(e.message); process.exit(1); });
