/* eslint-disable no-console */
const { Pool } = require('pg');
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false,
  max: 2, statement_timeout: 25000, query_timeout: 25000,
});
async function q(sql) { try { return (await pool.query(sql)).rows; } catch (e) { return [{ erro: e.message }]; } }
(async () => {
  const cap = 25000;
  const cold = (await q(`SELECT COUNT(*)::int AS n FROM email_dispatch_log
     WHERE status='sent' AND sent_at > NOW()-INTERVAL '24 hours'
       AND category LIKE 'blast_%' AND category NOT LIKE 'blast_app_console%'`))[0]?.n;
  const cold2h = (await q(`SELECT COUNT(*)::int AS n FROM email_dispatch_log
     WHERE status='sent' AND sent_at > NOW()-INTERVAL '2 hours'
       AND category LIKE 'blast_%' AND category NOT LIKE 'blast_app_console%'`))[0]?.n;
  const conv = await q(`
    WITH b AS (SELECT lower(t.email) AS email, MIN(t.created_at) AS compra
      FROM transactions t WHERE t.status='approved' AND t.email<>''
        AND t.created_at > date_trunc('day', now() AT TIME ZONE 'America/Sao_Paulo')
        AND NOT (t.product ILIKE '%credit%' OR t.product ILIKE '%crédito%') GROUP BY 1)
    SELECT COUNT(*)::int AS compradores, COUNT(u.id)::int AS contas,
           COUNT(*) FILTER (WHERE u.created_at IS NOT NULL AND u.created_at - b.compra < interval '1 hour')::int AS em_1h
    FROM b LEFT JOIN zapspy_users u ON lower(u.email)=b.email AND u.created_at>=b.compra`);
  const ty = await q(`SELECT COUNT(*)::int AS n FROM zapspy_users
     WHERE acq_source='thankyou' AND created_at > now()-INTERVAL '24 hours'`);
  console.log(`[MONITOR ${new Date().toISOString()}]`);
  console.log(`  Volume FRIO 24h: ${cold}/${cap}  -> ${cold > cap ? 'AINDA ACIMA (cold pausado, cicatrizando)' : 'ABAIXO DO TETO (seguro voltar/subir gradual)'}`);
  console.log(`  Volume FRIO 2h:  ${cold2h}`);
  console.log(`  Conversão HOJE:  ${JSON.stringify(conv[0])}`);
  console.log(`  Cadastros via botão obrigado (24h, acq_source=thankyou): ${JSON.stringify(ty[0])}`);
  await pool.end();
})();
