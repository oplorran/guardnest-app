'use strict';
// READ-ONLY. As vendas vindas do ActiveCampaign aparecem como 'recovered_ac'?
// Meu filtro anterior ('%recovery%') não pegava esse nome — pode ter escondido
// justamente o que eu procurava.
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const q = async (s, p) => (await pool.query(s, p)).rows;
const t = (s) => console.log('\n' + '─'.repeat(76) + '\n' + s + '\n' + '─'.repeat(76));

(async () => {
    t('TODAS as fontes de venda dos últimos 30 dias (sem filtro nenhum)');
    const a = await q(`
        SELECT coalesce(nullif(funnel_source,''),'(vazio)') fonte, count(*)::int n
          FROM transactions
         WHERE lower(status)='approved' AND created_at > now()-interval '30 days'
         GROUP BY 1 ORDER BY 2 DESC`);
    for (const x of a) console.log('   ' + String(x.fonte).slice(0, 36).padEnd(38) + String(x.n).padStart(6));

    t('recovered_ac por dia (14 dias)');
    const b = await q(`
        SELECT (created_at AT TIME ZONE 'America/Sao_Paulo')::date dia, count(*)::int n
          FROM transactions
         WHERE lower(status)='approved' AND funnel_source='recovered_ac'
           AND created_at > now()-interval '14 days'
         GROUP BY 1 ORDER BY 1 DESC`);
    if (!b.length) console.log('   nenhuma venda com funnel_source=recovered_ac');
    for (const x of b) console.log('   ' + x.dia.toISOString().slice(0, 10) + '   ' + x.n);

    t('CRUZAMENTO REAL: quem recebeu e-mail do AC comprou depois? (7 dias)');
    const c = await q(`
        WITH env AS (
          SELECT DISTINCT lower(email) email
            FROM email_dispatch_log
           WHERE status='sent' AND sent_at > now()-interval '7 days'
             AND category IN ('funnel_abandon','sale_cancelled','checkout_abandon')
        )
        SELECT count(*)::int receberam,
               count(*) FILTER (WHERE EXISTS (
                 SELECT 1 FROM transactions x WHERE lower(x.email)=e.email
                   AND lower(x.status)='approved' AND x.created_at > now()-interval '7 days'))::int compraram
          FROM env e`);
    console.log('   esteiras AC: ' + c[0].receberam + ' pessoas receberam, ' + c[0].compraram + ' compraram (' +
        (100 * c[0].compraram / Math.max(c[0].receberam, 1)).toFixed(2) + '%)');

    const d = await q(`
        WITH env AS (
          SELECT DISTINCT lower(email) email
            FROM email_dispatch_log
           WHERE status='sent' AND sent_at > now()-interval '7 days'
             AND category LIKE 'blast_%' AND category NOT LIKE 'blast_app_console%'
        )
        SELECT count(*)::int receberam,
               count(*) FILTER (WHERE EXISTS (
                 SELECT 1 FROM transactions x WHERE lower(x.email)=e.email
                   AND lower(x.status)='approved' AND x.created_at > now()-interval '7 days'))::int compraram
          FROM env e`);
    console.log('   blast frio:  ' + d[0].receberam + ' pessoas receberam, ' + d[0].compraram + ' compraram (' +
        (100 * d[0].compraram / Math.max(d[0].receberam, 1)).toFixed(2) + '%)');
    await pool.end();
})().catch(e => { console.error('FATAL', e.message || e); process.exit(1); });
