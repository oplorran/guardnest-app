'use strict';
// READ-ONLY. O bounce dos dominios em aquecimento vem de endereco que o
// MillionVerifier NAO confirmou (unknown/catch-all) ou de 'valid' mesmo?
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const q = async (s, p) => (await pool.query(s, p)).rows;

(async () => {
    console.log('\nBOUNCE por status do Million, em cada domínio (14 dias)\n');
    const rows = await q(`
        WITH ev AS (
            SELECT lower(raw->'data'->'to'->>0) email,
                   substring(lower(raw->'data'->>'from') from '([a-z0-9._%+-]+@[a-z0-9.-]+)') dom,
                   event_type
              FROM resend_events
             WHERE created_at >= now() - interval '14 days'
               AND raw->'data'->>'from' IS NOT NULL
        )
        SELECT ev.dom,
               coalesce(v.status,'(nunca validado)') status,
               count(*) FILTER (WHERE ev.event_type IN ('email.sent','email.delivered'))::int enviados,
               count(*) FILTER (WHERE ev.event_type='email.bounced')::int bounces
          FROM ev LEFT JOIN email_validation v ON v.email = ev.email
         WHERE ev.dom IN (SELECT from_email FROM resend_blast_domains)
         GROUP BY 1,2 HAVING count(*) > 0 ORDER BY 1, 4 DESC, 3 DESC`);

    let atual = null;
    for (const r of rows) {
        if (r.dom !== atual) { console.log('\n   ' + r.dom); atual = r.dom; }
        const pct = r.enviados ? (100 * r.bounces / r.enviados).toFixed(1) + '%' : '-';
        console.log('      ' + String(r.status).padEnd(20) + 'enviados=' + String(r.enviados).padStart(5) +
            '   bounces=' + String(r.bounces).padStart(4) + '   (' + pct + ')');
    }
    await pool.end();
})().catch(e => { console.error('FATAL', e.message || e); process.exit(1); });
