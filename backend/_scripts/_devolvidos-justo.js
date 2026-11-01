'use strict';
// READ-ONLY. Comparacao JUSTA: so o blast frio, mesma categoria, mesmo periodo.
// A rodada anterior misturou as esteiras (carrinho abandonado), que convertem
// muito melhor e so existem pra base nova — isso inflava o "resto da base".
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const q = async (s, p) => (await pool.query(s, p)).rows;
const t = (s) => console.log('\n' + '─'.repeat(74) + '\n' + s + '\n' + '─'.repeat(74));

(async () => {
    t('SÓ O BLAST FRIO, desde 1º/set: devolvido x resto');
    for (const r of await q(`
        WITH env AS (
            SELECT d.email, min(d.sent_at) enviado
              FROM email_dispatch_log d
             WHERE d.status='sent' AND d.sent_at >= '2026-09-01'::date
               AND d.category LIKE 'blast%'
             GROUP BY 1
        ), marc AS (
            SELECT env.email, env.enviado,
                   (v.email IS NOT NULL) devolvido
              FROM env LEFT JOIN resend_suppressions_devolvidos v ON v.email = env.email
        ), ab AS (
            SELECT DISTINCT lower(t.email) email FROM email_tracking_events e
              JOIN email_tracking t ON t.track_id=e.track_id
             WHERE e.event_type='open' AND e.created_at >= '2026-09-01'::date
        ), cp AS (
            SELECT DISTINCT lower(x.email) email, min(x.created_at) quando
              FROM transactions x
             WHERE lower(x.status) IN ('approved','paid','completed')
               AND x.created_at >= '2026-09-01'::date GROUP BY 1
        )
        SELECT CASE WHEN m.devolvido THEN 'devolvido' ELSE 'resto' END grupo,
               count(*)::int receberam,
               count(ab.email)::int abriram,
               count(cp.email) FILTER (WHERE cp.quando >= m.enviado)::int compraram
          FROM marc m
          LEFT JOIN ab ON ab.email = m.email
          LEFT JOIN cp ON cp.email = m.email
         GROUP BY 1 ORDER BY 2 DESC`)) {
        const a = r.receberam ? (100 * r.abriram / r.receberam).toFixed(2) : '0';
        const c = r.receberam ? (100 * r.compraram / r.receberam).toFixed(3) : '0';
        console.log('   ' + r.grupo.padEnd(12) + 'receberam=' + String(r.receberam).padStart(6) +
            '   abriram=' + String(r.abriram).padStart(5) + ' (' + a + '%)' +
            '   compraram=' + String(r.compraram).padStart(4) + ' (' + c + '%)');
    }

    t('E as ESTEIRAS (o que estava contaminando a conta anterior)');
    for (const r of await q(`
        SELECT category, count(*)::int envios
          FROM email_dispatch_log
         WHERE status='sent' AND sent_at >= '2026-09-01'::date AND category NOT LIKE 'blast%'
         GROUP BY 1 ORDER BY 2 DESC LIMIT 10`))
        console.log('   ' + r.category.padEnd(30) + String(r.envios).padStart(6));
    await pool.end();
})().catch(e => { console.error('FATAL', e.message || e); process.exit(1); });
