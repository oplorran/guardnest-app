'use strict';
// READ-ONLY. Na fila de cada follow-up, quantos sao abridores? Isso diz se a
// priorizacao sozinha resolve ou se o volume diario tambem precisa de teto.
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const q = async (s, p) => (await pool.query(s, p)).rows;
const TERM = "('sent','invalid','skipped','error')";
const GAP = { 2: 8, 3: 16, 4: 24, 5: 36, 6: 48 };

(async () => {
    console.log('\nFILA de cada follow-up: abridores x não-abridores\n');
    for (const lang of ['en', 'es']) {
        const variants = lang === 'en' ? ['en', 'en-US', 'en-us', 'english', ''] : ['es', 'es-ES', 'es-es', 'spanish', 'espanol'];
        for (const n of [2, 3, 4]) {
            const r = await q(`
                WITH prev AS (
                    SELECT LOWER(email) email FROM email_dispatch_log
                     WHERE category LIKE 'blast_recovery_v4%' AND language=$1 AND email_num=${n - 1}
                       AND status='sent' AND sent_at <= NOW() - INTERVAL '${GAP[n]} hours' GROUP BY 1
                ), already AS (
                    SELECT LOWER(email) email FROM email_dispatch_log
                     WHERE category LIKE 'blast_recovery_v4%' AND language=$1 AND email_num=${n}
                       AND status IN ${TERM} GROUP BY 1
                ), opens AS (
                    SELECT DISTINCT LOWER(t.email) email FROM email_tracking_events e
                      JOIN email_tracking t ON t.track_id=e.track_id
                     WHERE e.event_type='open' AND e.created_at > NOW()-INTERVAL '14 days'
                )
                SELECT count(*)::int fila,
                       count(*) FILTER (WHERE EXISTS (SELECT 1 FROM opens o WHERE o.email=l.email))::int abridores
                  FROM (SELECT DISTINCT LOWER(le.email) email FROM leads le
                         WHERE le.email IS NOT NULL AND le.funnel_language = ANY($2::text[])) l
                  JOIN prev p ON p.email=l.email
                  LEFT JOIN already a ON a.email=l.email
                 WHERE a.email IS NULL
                   AND NOT EXISTS (SELECT 1 FROM transactions t WHERE lower(t.email)=l.email AND t.status='approved')
                   AND NOT EXISTS (SELECT 1 FROM email_validation ev WHERE ev.email=l.email AND ev.sendable=false)`,
                [lang, variants]);
            const x = r[0];
            const pct = x.fila ? (100 * x.abridores / x.fila).toFixed(1) : '0';
            console.log('   ' + lang + ' #' + n + '   fila=' + String(x.fila).padStart(6) +
                '   abridores=' + String(x.abridores).padStart(5) + '  (' + pct + '%)' +
                '   desperdício se mandar tudo: ' + (x.fila - x.abridores));
        }
    }
    await pool.end();
})().catch(e => { console.error('FATAL', e.message || e); process.exit(1); });
