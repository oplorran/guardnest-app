const { Client } = require('pg');
(async () => {
  const c = new Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
  await c.connect();
  const since = "now() - interval '180 days'";

  // 1) INSTA EN: transações front aprovadas → country via insta_stalker_leads
  const insta = await c.query(`
    SELECT COALESCE(il.country_code, 'UNKNOWN') country, COUNT(DISTINCT t.email) compradores, COUNT(*) vendas, SUM(t.value::numeric) receita
    FROM transactions t
    LEFT JOIN LATERAL (
      SELECT country_code FROM insta_stalker_leads 
      WHERE lower(email)=lower(t.email) AND country_code IS NOT NULL AND country_code != '' 
      ORDER BY created_at DESC LIMIT 1
    ) il ON true
    WHERE t.status='approved' AND t.created_at > ${since}
      AND t.funnel_language = 'en'
      AND t.product !~* 'credit|cu[1-7]|Console|Message Vault|360|VIP|Invisible|Live|Multi|AI Behav|View-once|Temporary'
      AND (t.product ~* 'Gram Detect|Gram Esp' OR EXISTS (SELECT 1 FROM insta_stalker_leads i2 WHERE lower(i2.email)=lower(t.email)))
    GROUP BY 1 ORDER BY 3 DESC
  `);

  console.log('╔══════════════════════════════════════════════════════════════╗');
  console.log('║       RANKING DE PAÍSES — FUNIL INSTA EN (6 MESES)         ║');
  console.log('╠══════╦════════════════╦════════╦══════════╦════════════════╣');
  console.log('║ #    ║ País           ║ Vendas ║ Compradores ║ Receita ($) ║');
  console.log('╠══════╬════════════════╬════════╬══════════╬════════════════╣');
  let pos = 0;
  for (const r of insta.rows) {
    pos++;
    console.log(`║ ${String(pos).padStart(4)} ║ ${r.country.padEnd(14)} ║ ${String(r.vendas).padStart(6)} ║ ${String(r.compradores).padStart(8)}    ║ $${Math.round(r.receita).toLocaleString().padStart(12)} ║`);
  }
  console.log('╚══════╩════════════════╩════════╩══════════╩════════════════╝');
  const totalInsta = insta.rows.reduce((s,x) => s + parseInt(x.vendas), 0);
  const totalRecInsta = insta.rows.reduce((s,x) => s + parseFloat(x.receita), 0);
  console.log(`TOTAL: ${totalInsta} vendas | $${Math.round(totalRecInsta).toLocaleString()}\n`);

  // 2) ZAP EN: transações front aprovadas → country via leads (funil WhatsApp)
  const zap = await c.query(`
    SELECT COALESCE(l.country_code, 'UNKNOWN') country, COUNT(DISTINCT t.email) compradores, COUNT(*) vendas, SUM(t.value::numeric) receita
    FROM transactions t
    LEFT JOIN LATERAL (
      SELECT country_code FROM leads 
      WHERE lower(email)=lower(t.email) AND country_code IS NOT NULL AND country_code != '' 
      ORDER BY created_at DESC LIMIT 1
    ) l ON true
    WHERE t.status='approved' AND t.created_at > ${since}
      AND t.funnel_language = 'en'
      AND t.product !~* 'credit|cu[1-7]|Console|Gram Detect|Gram Esp'
      AND t.product !~* 'Message Vault|360|VIP|Invisible|Live|Multi|AI Behav|View-once|Temporary'
    GROUP BY 1 ORDER BY 3 DESC
  `);

  // Se zap deu pouco, tentar outra abordagem: todos os fronts EN que NÃO são Insta
  const zap2 = await c.query(`
    SELECT COALESCE(l.country_code, il.country_code, 'UNKNOWN') country, COUNT(DISTINCT t.email) compradores, COUNT(*) vendas, SUM(t.value::numeric) receita
    FROM transactions t
    LEFT JOIN LATERAL (
      SELECT country_code FROM leads 
      WHERE lower(email)=lower(t.email) AND country_code IS NOT NULL AND country_code != '' 
      ORDER BY created_at DESC LIMIT 1
    ) l ON true
    LEFT JOIN LATERAL (
      SELECT country_code FROM insta_stalker_leads 
      WHERE lower(email)=lower(t.email) AND country_code IS NOT NULL AND country_code != '' 
      ORDER BY created_at DESC LIMIT 1
    ) il ON true
    WHERE t.status='approved' AND t.created_at > ${since}
      AND t.funnel_language = 'en'
      AND t.product !~* 'credit|cu[1-7]|Console|Message Vault|360|VIP|Invisible|Live|Multi|AI Behav|View-once|Temporary'
      AND NOT EXISTS (SELECT 1 FROM insta_stalker_leads i3 WHERE lower(i3.email)=lower(t.email))
    GROUP BY 1 ORDER BY 3 DESC
  `);

  const zapData = zap2.rows.length > zap.rows.length ? zap2.rows : zap.rows;
  console.log('╔══════════════════════════════════════════════════════════════╗');
  console.log('║       RANKING DE PAÍSES — FUNIL ZAP EN (6 MESES)           ║');
  console.log('╠══════╦════════════════╦════════╦══════════╦════════════════╣');
  console.log('║ #    ║ País           ║ Vendas ║ Compradores ║ Receita ($) ║');
  console.log('╠══════╬════════════════╬════════╬══════════╬════════════════╣');
  pos = 0;
  for (const r of zapData) {
    pos++;
    console.log(`║ ${String(pos).padStart(4)} ║ ${r.country.padEnd(14)} ║ ${String(r.vendas).padStart(6)} ║ ${String(r.compradores).padStart(8)}    ║ $${Math.round(r.receita).toLocaleString().padStart(12)} ║`);
  }
  console.log('╚══════╩════════════════╩════════╩══════════╩════════════════╝');
  const totalZap = zapData.reduce((s,x) => s + parseInt(x.vendas), 0);
  const totalRecZap = zapData.reduce((s,x) => s + parseFloat(x.receita), 0);
  console.log(`TOTAL: ${totalZap} vendas | $${Math.round(totalRecZap).toLocaleString()}\n`);

  await c.end();
})().catch(e => { console.error(e.message); process.exit(1); });
