'use strict';
// READ-ONLY. Dos que receberam o e-mail #2, quem ABRIU o #1 converte melhor que
// quem nao abriu? E a evidencia pra decidir se o follow-up deve mirar so quem abriu.
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const q = async (s, p) => (await pool.query(s, p)).rows;
const t = (s) => console.log('\n' + '─'.repeat(76) + '\n' + s + '\n' + '─'.repeat(76));

(async () => {
    t('tabelas de rastreio disponíveis');
    for (const tb of ['email_tracking', 'email_tracking_events']) {
        const c = await q(`SELECT column_name FROM information_schema.columns
                            WHERE table_name=$1 ORDER BY ordinal_position`, [tb]);
        console.log('   ' + tb + ': ' + (c.map(x => x.column_name).join(', ') || '(não existe)'));
    }

    t('ABERTURA do #1: quantos dos que receberam abriram?');
    const ab = await q(`
        WITH r1 AS (
            SELECT DISTINCT lower(email) email FROM email_dispatch_log
             WHERE category LIKE 'blast_recovery_v4%' AND email_num=1 AND status='sent'
               AND sent_at > now() - interval '4 days'
        ), ab AS (
            SELECT DISTINCT lower(t.email) email
              FROM email_tracking_events e JOIN email_tracking t ON t.track_id = e.track_id
             WHERE e.event_type='open' AND e.created_at > now() - interval '4 days'
        )
        SELECT count(*)::int receberam,
               count(*) FILTER (WHERE EXISTS (SELECT 1 FROM ab WHERE ab.email=r1.email))::int abriram
          FROM r1`);
    console.log('   receberam o #1: ' + ab[0].receberam + '   abriram: ' + ab[0].abriram +
        '   (' + (100 * ab[0].abriram / Math.max(ab[0].receberam, 1)).toFixed(1) + '%)');

    t('CONVERSÃO do #2, separando quem tinha aberto o #1');
    for (const r of await q(`
        WITH r2 AS (
            SELECT DISTINCT lower(email) email, min(sent_at) enviado
              FROM email_dispatch_log
             WHERE category LIKE 'blast_recovery_v4%' AND email_num=2 AND status='sent'
               AND sent_at > now() - interval '4 days'
             GROUP BY 1
        ), ab AS (
            SELECT DISTINCT lower(t.email) email
              FROM email_tracking_events e JOIN email_tracking t ON t.track_id = e.track_id
             WHERE e.event_type='open' AND e.created_at > now() - interval '6 days'
        )
        SELECT CASE WHEN EXISTS (SELECT 1 FROM ab WHERE ab.email=r2.email)
                    THEN 'abriu o #1' ELSE 'não abriu' END grupo,
               count(*)::int receberam,
               count(*) FILTER (WHERE EXISTS (
                    SELECT 1 FROM transactions x WHERE lower(x.email)=r2.email
                      AND lower(x.status) IN ('approved','paid','completed')
                      AND x.created_at >= r2.enviado))::int compraram
          FROM r2 GROUP BY 1 ORDER BY 2 DESC`)) {
        const pct = r.receberam ? (100 * r.compraram / r.receberam).toFixed(3) : '0';
        console.log('   ' + r.grupo.padEnd(14) + 'receberam=' + String(r.receberam).padStart(6) +
            '   compraram=' + String(r.compraram).padStart(4) + '   (' + pct + '%)');
    }

    t('MESMO CORTE no #1, pra ter base de comparação justa');
    for (const r of await q(`
        WITH r1 AS (
            SELECT lower(email) email, min(sent_at) enviado FROM email_dispatch_log
             WHERE category LIKE 'blast_recovery_v4%' AND email_num=1 AND status='sent'
               AND sent_at > now() - interval '4 days' GROUP BY 1
        )
        SELECT count(*)::int receberam,
               count(*) FILTER (WHERE EXISTS (
                    SELECT 1 FROM transactions x WHERE lower(x.email)=r1.email
                      AND lower(x.status) IN ('approved','paid','completed')
                      AND x.created_at >= r1.enviado))::int compraram
          FROM r1`)) {
        const pct = r.receberam ? (100 * r.compraram / r.receberam).toFixed(3) : '0';
        console.log('   e-mail #1    receberam=' + String(r.receberam).padStart(6) +
            '   compraram=' + String(r.compraram).padStart(4) + '   (' + pct + '%)');
    }
    await pool.end();
})().catch(e => { console.error('FATAL', e.message || e); process.exit(1); });
