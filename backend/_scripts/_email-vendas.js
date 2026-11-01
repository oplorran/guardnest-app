'use strict';
// READ-ONLY. Clique é medição; venda é resultado. Para cada categoria de
// disparo, quantos destinatários COMPRARAM depois do e-mail? Faz o de-para do
// email bump (checkout_email_pairs) pra não perder venda por causa da letra a
// mais que mandamos pra PerfectPay.
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const q = async (s, p) => (await pool.query(s, p)).rows;
const t = (s) => console.log('\n' + '─'.repeat(78) + '\n' + s + '\n' + '─'.repeat(78));

(async () => {
    t('VENDA APÓS O E-MAIL — por categoria (disparos dos últimos 14 dias)');
    const r = await q(`
        WITH env AS (
          SELECT lower(d.email) email, d.category, min(d.sent_at) quando
            FROM email_dispatch_log d
           WHERE d.status='sent' AND d.sent_at > now()-interval '14 days'
           GROUP BY 1,2
        ), alias AS (
          -- e-mail real -> e-mail usado no checkout (bump) e vice-versa
          SELECT lower(email_original) a, lower(email_checkout) b FROM checkout_email_pairs
          UNION SELECT lower(email_checkout), lower(email_original) FROM checkout_email_pairs
        )
        SELECT e.category,
               count(*)::int destinatarios,
               count(*) FILTER (WHERE EXISTS (
                 SELECT 1 FROM transactions x
                  WHERE lower(x.status)='approved' AND x.created_at > e.quando
                    AND (lower(x.email)=e.email
                      OR lower(x.email) IN (SELECT b FROM alias WHERE a=e.email))
               ))::int compraram
          FROM env e
         GROUP BY 1 ORDER BY 2 DESC`);
    console.log('   ' + 'categoria'.padEnd(26) + 'destinatarios'.padStart(14) + 'compraram'.padStart(11) + 'taxa'.padStart(9));
    let td = 0, tc = 0;
    for (const x of r) {
        td += Number(x.destinatarios); tc += Number(x.compraram);
        const pct = (100 * x.compraram / Math.max(x.destinatarios, 1)).toFixed(2) + '%';
        console.log('   ' + String(x.category).padEnd(26) + String(x.destinatarios).padStart(14) +
            String(x.compraram).padStart(11) + pct.padStart(9));
    }
    console.log('   ' + '─'.repeat(58));
    console.log('   ' + 'TOTAL'.padEnd(26) + String(td).padStart(14) + String(tc).padStart(11) +
        ((100 * tc / Math.max(td, 1)).toFixed(2) + '%').padStart(9));

    t('QUANTO ISSO VIROU EM DINHEIRO (mesma janela)');
    const d = await q(`
        WITH env AS (
          SELECT lower(d.email) email, d.category, min(d.sent_at) quando
            FROM email_dispatch_log d
           WHERE d.status='sent' AND d.sent_at > now()-interval '14 days'
           GROUP BY 1,2
        ), alias AS (
          SELECT lower(email_original) a, lower(email_checkout) b FROM checkout_email_pairs
          UNION SELECT lower(email_checkout), lower(email_original) FROM checkout_email_pairs
        )
        SELECT e.category,
               round(coalesce(sum((
                 SELECT sum(coalesce(x.amount,0)) FROM transactions x
                  WHERE lower(x.status)='approved' AND x.created_at > e.quando
                    AND x.created_at < e.quando + interval '7 days'
                    AND (lower(x.email)=e.email
                      OR lower(x.email) IN (SELECT b FROM alias WHERE a=e.email))
               )),0),0) receita_7d
          FROM env e
         GROUP BY 1 ORDER BY 2 DESC`);
    for (const x of d) console.log('   ' + String(x.category).padEnd(26) + ('R$' + x.receita_7d).padStart(12));

    await pool.end();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
