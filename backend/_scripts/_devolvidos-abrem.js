'use strict';
// READ-ONLY. Os 37.516 enderecos que devolvemos abrem e-mail? Se nao abrem, foi
// a entrada deles que derrubou a taxa media -- e isso muda a decisao de volume.
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const q = async (s, p) => (await pool.query(s, p)).rows;
const t = (s) => console.log('\n' + '─'.repeat(74) + '\n' + s + '\n' + '─'.repeat(74));

(async () => {
    t('a tabela de backup dos devolvidos ainda existe?');
    const tb = await q(`SELECT count(*)::int n FROM resend_suppressions_devolvidos`).catch(() => null);
    if (!tb) { console.log('   NÃO existe — não dá pra separar o grupo'); await pool.end(); return; }
    console.log('   sim, ' + tb[0].n + ' endereços guardados');

    t('ABERTURA de quem recebeu desde 1º/set: devolvido x resto da base');
    for (const r of await q(`
        WITH env AS (
            SELECT DISTINCT d.email,
                   EXISTS (SELECT 1 FROM resend_suppressions_devolvidos v WHERE v.email = d.email) devolvido
              FROM email_dispatch_log d
             WHERE d.status='sent' AND d.sent_at >= '2026-09-01'::date
        ), ab AS (
            SELECT DISTINCT lower(t.email) email FROM email_tracking_events e
              JOIN email_tracking t ON t.track_id=e.track_id
             WHERE e.event_type='open' AND e.created_at >= '2026-09-01'::date
        )
        SELECT CASE WHEN env.devolvido THEN 'devolvido' ELSE 'resto da base' END grupo,
               count(*)::int receberam,
               count(*) FILTER (WHERE EXISTS (SELECT 1 FROM ab WHERE ab.email=env.email))::int abriram
          FROM env GROUP BY 1 ORDER BY 2 DESC`)) {
        const pct = r.receberam ? (100 * r.abriram / r.receberam).toFixed(2) : '0';
        console.log('   ' + r.grupo.padEnd(16) + 'receberam=' + String(r.receberam).padStart(6) +
            '   abriram=' + String(r.abriram).padStart(5) + '   (' + pct + '%)');
    }

    t('E COMPRARAM? (o que decide se vale continuar mandando pra eles)');
    for (const r of await q(`
        WITH env AS (
            SELECT DISTINCT d.email, min(d.sent_at) enviado,
                   EXISTS (SELECT 1 FROM resend_suppressions_devolvidos v WHERE v.email = d.email) devolvido
              FROM email_dispatch_log d
             WHERE d.status='sent' AND d.sent_at >= '2026-09-01'::date
             GROUP BY 1,3
        )
        SELECT CASE WHEN env.devolvido THEN 'devolvido' ELSE 'resto da base' END grupo,
               count(*)::int receberam,
               count(*) FILTER (WHERE EXISTS (
                   SELECT 1 FROM transactions x WHERE lower(x.email)=env.email
                     AND lower(x.status) IN ('approved','paid','completed')
                     AND x.created_at >= env.enviado))::int compraram
          FROM env GROUP BY 1 ORDER BY 2 DESC`)) {
        const pct = r.receberam ? (100 * r.compraram / r.receberam).toFixed(3) : '0';
        console.log('   ' + r.grupo.padEnd(16) + 'receberam=' + String(r.receberam).padStart(6) +
            '   compraram=' + String(r.compraram).padStart(4) + '   (' + pct + '%)');
    }
    await pool.end();
})().catch(e => { console.error('FATAL', e.message || e); process.exit(1); });
