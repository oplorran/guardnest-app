'use strict';
// READ-ONLY. Entrega x abertura x clique por dia, por dominio de marketing.
// Abertura baixa com bounce zero e assinatura de caixa de spam.
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const q = async (s, p) => (await pool.query(s, p)).rows;

(async () => {
    console.log('\nPOR DIA e por domínio: entregue / abriu / clicou / bounce / spam\n');
    for (const r of await q(`
        SELECT (created_at AT TIME ZONE 'America/Sao_Paulo')::date dia,
               substring(lower(raw->'data'->>'from') from '([a-z0-9._%+-]+@[a-z0-9.-]+)') dom,
               count(DISTINCT email_id) FILTER (WHERE event_type='email.delivered')::int entregue,
               count(DISTINCT email_id) FILTER (WHERE event_type='email.opened')::int abriu,
               count(DISTINCT email_id) FILTER (WHERE event_type='email.clicked')::int clicou,
               count(DISTINCT email_id) FILTER (WHERE event_type='email.bounced')::int bounce,
               count(DISTINCT email_id) FILTER (WHERE event_type='email.complained')::int spam
          FROM resend_events
         WHERE created_at > now() - interval '7 days' AND raw->'data'->>'from' IS NOT NULL
           AND lower(raw->'data'->>'from') ~ '(myperfil|agenciagram)'
         GROUP BY 1,2 HAVING count(*) > 3 ORDER BY 1 DESC, 2`)) {
        const ab = r.entregue ? (100 * r.abriu / r.entregue).toFixed(1) : '-';
        const cl = r.entregue ? (100 * r.clicou / r.entregue).toFixed(1) : '-';
        console.log('   ' + r.dia.toISOString().slice(0, 10) + '  ' + String(r.dom).padEnd(23) +
            'entregue=' + String(r.entregue).padStart(5) +
            '  abriu=' + String(r.abriu).padStart(4) + ' (' + ab + '%)' +
            '  clicou=' + String(r.clicou).padStart(3) + ' (' + cl + '%)' +
            '  bounce=' + r.bounce + '  spam=' + r.spam);
    }

    console.log('\nCOMPARAÇÃO: o blast do ActiveCampaign no mesmo período\n');
    for (const r of await q(`
        SELECT (e.created_at AT TIME ZONE 'America/Sao_Paulo')::date dia,
               count(DISTINCT t.email)::int abriu
          FROM email_tracking_events e JOIN email_tracking t ON t.track_id=e.track_id
         WHERE e.event_type='open' AND e.created_at > now() - interval '5 days'
         GROUP BY 1 ORDER BY 1 DESC`))
        console.log('   ' + r.dia.toISOString().slice(0, 10) + '   abriram (AC): ' + r.abriu);
    await pool.end();
})().catch(e => { console.error('FATAL', e.message || e); process.exit(1); });
