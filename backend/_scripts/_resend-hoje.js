'use strict';
// READ-ONLY. O blast do Resend esta enviando? Por qual dominio? Se o agenciagram
// nao envia nada, ele nunca constroi historico e nunca sai do piso.
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const q = async (s, p) => (await pool.query(s, p)).rows;
const TZ = 'America/Sao_Paulo';
const t = (s) => console.log('\n' + '─'.repeat(74) + '\n' + s + '\n' + '─'.repeat(74));

(async () => {
    t('ENVIOS do Resend por dia e por domínio');
    for (const r of await q(`
        SELECT (sent_at AT TIME ZONE $1)::date dia, coalesce(sender,'(sem dono)') dom, count(*)::int n
          FROM email_dispatch_log
         WHERE category='blast_resend' AND status='sent' AND sent_at > now() - interval '6 days'
         GROUP BY 1,2 ORDER BY 1 DESC, 3 DESC`, [TZ]))
        console.log('   ' + r.dia.toISOString().slice(0, 10) + '   ' + r.dom.padEnd(26) + String(r.n).padStart(6));

    t('O auto-driver do Resend está ligado?');
    const e = await q(`SELECT key, value FROM app_settings WHERE key ILIKE '%resend%' OR key ILIKE '%blast%'`).catch(() => []);
    for (const r of e) console.log('   ' + r.key.padEnd(30) + String(r.value).slice(0, 60));

    t('ÚLTIMOS envios do agenciagram (quando parou?)');
    for (const r of await q(`
        SELECT date_trunc('hour', sent_at AT TIME ZONE $1) h, count(*)::int n
          FROM email_dispatch_log
         WHERE sender='team@agenciagram.com' AND status='sent'
         GROUP BY 1 ORDER BY 1 DESC LIMIT 10`, [TZ]))
        console.log('   ' + r.h.toISOString().slice(0, 16) + '   ' + r.n);

    t('AUDIÊNCIA do Resend hoje (a regra rigorosa deixou alguém?)');
    for (const lang of ['en', 'es']) {
        const vars = lang === 'en' ? ['en', 'en-US', 'en-us', 'english', ''] : ['es', 'es-ES', 'es-es', 'spanish', 'espanol'];
        const r = await q(`
            WITH pool AS (SELECT DISTINCT lower(l.email) email FROM leads l
                           WHERE l.email IS NOT NULL AND l.email <> '' AND l.funnel_language = ANY($1::text[]))
            SELECT count(*)::int total,
                   count(*) FILTER (WHERE p.email !~ '@(hotmail|outlook|live|msn)\\.')::int sem_microsoft
              FROM pool p
             WHERE NOT EXISTS (SELECT 1 FROM transactions t WHERE lower(t.email)=p.email AND t.status='approved')
               AND NOT EXISTS (SELECT 1 FROM resend_suppressions s WHERE s.email=p.email)
               AND EXISTS (SELECT 1 FROM email_validation v WHERE v.email=p.email AND v.status='valid')
               AND NOT EXISTS (SELECT 1 FROM email_dispatch_log d WHERE d.email=p.email
                                 AND d.sent_at > now()-interval '24 hours')`, [vars]);
        console.log('   ' + lang + ':  elegíveis=' + String(r[0].total).padStart(6) +
            '   sem Microsoft (pro agenciagram)=' + r[0].sem_microsoft);
    }
    await pool.end();
})().catch(e => { console.error('FATAL', e.message || e); process.exit(1); });
