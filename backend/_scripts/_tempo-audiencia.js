'use strict';
// Mede o custo da consulta de audiencia do follow-up ANTES e DEPOIS da
// priorizacao por abertura. O tick tem statement_timeout de 20s, entao isso
// precisa continuar folgado. Nao envia nada.
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });

const CAT = 'blast_recovery_v4', FP = 'blast_recovery_v4_fp', SB = 'blast_recovery_v4_sb';
const TERM = "('sent','invalid','skipped','error')";
const FREQ_CAP = 4, FREQ_H = 24, SUP_MIN = 6, SUP_DAYS = 14, GAP = 8;
const VARIANTS = ['en', 'en-US', 'en-us', 'english', ''];

function montar({ priorizar, soAbridores = false, emailNum = 2, cap = 20000 }) {
    const ph = VARIANTS.map((_, i) => `$${i + 1}`).join(', ');
    const ci = VARIANTS.length + 1, li = VARIANTS.length + 2, ni = VARIANTS.length + 3;
    const fi = VARIANTS.length + 4, si = VARIANTS.length + 5;
    const opens = `,
        v4opens AS (
            SELECT DISTINCT LOWER(t.email) AS email FROM email_tracking_events e
              JOIN email_tracking t ON t.track_id = e.track_id
             WHERE e.event_type='open' AND e.created_at > NOW() - INTERVAL '${SUP_DAYS} days')`;
    return `
        WITH buyers AS (
            SELECT DISTINCT LOWER(email) AS email FROM transactions
             WHERE status='approved' AND email IS NOT NULL AND email <> ''
        ), already AS (
            SELECT LOWER(email) AS email FROM email_dispatch_log
             WHERE category IN ($${ci},$${fi},$${si}) AND language=$${li} AND email_num=$${ni}
               AND status IN ${TERM} GROUP BY 1
        ), prev AS (
            SELECT LOWER(email) AS email FROM email_dispatch_log
             WHERE category IN ($${ci},$${fi},$${si}) AND language=$${li} AND email_num=${emailNum - 1}
               AND status='sent' AND sent_at <= NOW() - INTERVAL '${GAP} hours' GROUP BY 1
        ), freqcap AS (
            SELECT LOWER(email) AS email FROM email_dispatch_log
             WHERE status='sent' AND sent_at > NOW() - INTERVAL '${FREQ_H} hours'
             GROUP BY 1 HAVING COUNT(*) >= ${FREQ_CAP}
        )${opens}, v4hits AS (
            SELECT LOWER(email) AS email, COUNT(*) AS n FROM email_dispatch_log
             WHERE category=$${ci} AND status='sent' AND sent_at > NOW() - INTERVAL '${SUP_DAYS} days'
             GROUP BY 1
        ), deadweight AS (
            SELECT v.email FROM v4hits v LEFT JOIN v4opens o ON o.email=v.email
             WHERE v.n >= ${SUP_MIN} AND o.email IS NULL
        )
        SELECT l.email, MAX(l.name) AS name
        FROM (SELECT LOWER(le.email) AS email, le.name, le.created_at FROM leads le
               WHERE le.email IS NOT NULL AND le.email <> '' AND le.funnel_language IN (${ph})) l
        LEFT JOIN buyers b ON b.email=l.email
        LEFT JOIN already a ON a.email=l.email
        JOIN prev p ON p.email=l.email
        LEFT JOIN freqcap fc ON fc.email=l.email
        LEFT JOIN deadweight dw ON dw.email=l.email
        ${soAbridores ? 'JOIN v4opens op ON op.email=l.email' : (priorizar ? 'LEFT JOIN v4opens op ON op.email=l.email' : '')}
        WHERE b.email IS NULL AND a.email IS NULL AND fc.email IS NULL AND dw.email IS NULL
          AND NOT EXISTS (SELECT 1 FROM email_validation ev WHERE ev.email=l.email AND ev.sendable=false)
        GROUP BY l.email
        ORDER BY ${priorizar && !soAbridores ? 'BOOL_OR(op.email IS NOT NULL) DESC,' : ''} MAX(l.created_at) DESC NULLS LAST
        LIMIT ${cap}`;
}

(async () => {
    const params = [...VARIANTS, CAT, 'en', 2, FP, SB];
    for (const [nome, opt] of [
        ['como estava        ', { priorizar: false }],
        ['manual (ordenado)  ', { priorizar: true }],
        ['automático (corta) ', { priorizar: true, soAbridores: true }],
    ]) {
        const t0 = Date.now();
        const r = await pool.query(montar(opt), params);
        console.log('   ' + nome + String(Date.now() - t0).padStart(6) + 'ms   linhas=' + r.rows.length);
    }

    // A ordem realmente muda? Confere se os primeiros da fila abriram algo.
    const r = await pool.query(montar({ priorizar: true, cap: 3000 }), params);
    const top = r.rows.slice(0, 2000).map(x => x.email);
    const a = await pool.query(`
        SELECT count(*)::int n FROM (SELECT DISTINCT LOWER(t.email) email
          FROM email_tracking_events e JOIN email_tracking t ON t.track_id=e.track_id
         WHERE e.event_type='open' AND e.created_at > NOW()-INTERVAL '${SUP_DAYS} days') o
         WHERE o.email = ANY($1::text[])`, [top]);
    console.log('\n   dos 2.000 primeiros da fila nova, abriram antes: ' + a.rows[0].n +
        ' (' + (100 * a.rows[0].n / Math.max(top.length, 1)).toFixed(1) + '%)');
    await pool.end();
})().catch(e => { console.error('FATAL', e.message || e); process.exit(1); });
