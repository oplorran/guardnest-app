'use strict';
// Confere o efeito e o custo da nova ordenacao do #1: os devolvidos saem da
// frente da fila? A consulta continua folgada dentro dos 20s do tick?
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const CAT = 'blast_recovery_v4', FP = 'blast_recovery_v4_fp', SB = 'blast_recovery_v4_sb';
const TERM = "('sent','invalid','skipped','error')";
const VARS = ['en', 'en-US', 'en-us', 'english', ''];

function montar(comOrdem) {
    const ph = VARS.map((_, i) => `$${i + 1}`).join(', ');
    const ci = VARS.length + 1, li = VARS.length + 2, ni = VARS.length + 3;
    const fi = VARS.length + 4, si = VARS.length + 5;
    return `
        WITH buyers AS (SELECT DISTINCT LOWER(email) email FROM transactions
                         WHERE status='approved' AND email IS NOT NULL AND email <> ''),
        already AS (SELECT LOWER(email) email FROM email_dispatch_log
                     WHERE category IN ($${ci},$${fi},$${si}) AND language=$${li} AND email_num=$${ni}
                       AND status IN ${TERM} GROUP BY 1),
        freqcap AS (SELECT LOWER(email) email FROM email_dispatch_log
                     WHERE status='sent' AND sent_at > NOW()-INTERVAL '24 hours'
                     GROUP BY 1 HAVING COUNT(*) >= 4),
        v4opens AS (SELECT DISTINCT LOWER(t.email) email FROM email_tracking_events e
                      JOIN email_tracking t ON t.track_id=e.track_id
                     WHERE e.event_type='open' AND e.created_at > NOW()-INTERVAL '14 days'),
        v4hits AS (SELECT LOWER(email) email, COUNT(*) n FROM email_dispatch_log
                    WHERE category=$${ci} AND status='sent' AND sent_at > NOW()-INTERVAL '14 days'
                    GROUP BY 1),
        deadweight AS (SELECT v.email FROM v4hits v LEFT JOIN v4opens o ON o.email=v.email
                        WHERE v.n >= 6 AND o.email IS NULL)
        SELECT l.email, BOOL_OR(dv.email IS NOT NULL) AS devolvido
        FROM (SELECT LOWER(le.email) email, le.created_at FROM leads le
               WHERE le.email IS NOT NULL AND le.email <> '' AND le.funnel_language IN (${ph})) l
        LEFT JOIN buyers b ON b.email=l.email
        LEFT JOIN already a ON a.email=l.email
        LEFT JOIN freqcap fc ON fc.email=l.email
        LEFT JOIN deadweight dw ON dw.email=l.email
        LEFT JOIN resend_suppressions_devolvidos dv ON dv.email=l.email
        WHERE b.email IS NULL AND a.email IS NULL AND fc.email IS NULL AND dw.email IS NULL
          AND NOT EXISTS (SELECT 1 FROM email_validation ev WHERE ev.email=l.email AND ev.sendable=false)
        GROUP BY l.email
        ORDER BY ${comOrdem ? 'BOOL_OR(dv.email IS NOT NULL) ASC,' : ''} MAX(l.created_at) DESC NULLS LAST
        LIMIT 12000`;
}

(async () => {
    const params = [...VARS, CAT, 'en', 1, FP, SB];
    console.log('\nOs 12.000 primeiros da fila do #1 — quantos são devolvidos?\n');
    for (const [nome, ordem] of [['como estava  ', false], ['nova ordem   ', true]]) {
        const t0 = Date.now();
        const r = await pool.query(montar(ordem), params);
        const dev = r.rows.filter(x => x.devolvido).length;
        console.log('   ' + nome + String(Date.now() - t0).padStart(6) + 'ms   linhas=' +
            String(r.rows.length).padStart(6) + '   devolvidos=' + String(dev).padStart(6) +
            '  (' + (100 * dev / Math.max(r.rows.length, 1)).toFixed(1) + '%)');
    }
    await pool.end();
})().catch(e => { console.error('FATAL', e.message || e); process.exit(1); });
