'use strict';
// READ-ONLY. A taxa de abertura do warmup usa count(sent)+count(delivered) como
// denominador. O Resend dispara os DOIS eventos pro mesmo e-mail, entao o
// denominador pode estar dobrado e a abertura, pela metade — o que travaria o
// aquecimento sem motivo.
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const q = async (s, p) => (await pool.query(s, p)).rows;
const t = (s) => console.log('\n' + '─'.repeat(74) + '\n' + s + '\n' + '─'.repeat(74));

(async () => {
    t('EVENTOS por tipo, por domínio (2 dias) — o mesmo e-mail gera vários?');
    for (const r of await q(`
        SELECT substring(lower(raw->'data'->>'from') from '([a-z0-9._%+-]+@[a-z0-9.-]+)') dom,
               event_type, count(*)::int n, count(DISTINCT email_id)::int emails_distintos
          FROM resend_events
         WHERE created_at > now() - interval '2 days' AND raw->'data'->>'from' IS NOT NULL
         GROUP BY 1,2 ORDER BY 1, 3 DESC`))
        console.log('   ' + String(r.dom).padEnd(24) + String(r.event_type).padEnd(20) +
            'eventos=' + String(r.n).padStart(6) + '   e-mails distintos=' + String(r.emails_distintos).padStart(6));

    t('ABERTURA: como é medida hoje x como deveria ser');
    for (const r of await q(`
        SELECT substring(lower(raw->'data'->>'from') from '([a-z0-9._%+-]+@[a-z0-9.-]+)') dom,
               count(*) FILTER (WHERE event_type IN ('email.sent','email.delivered'))::int denom_hoje,
               count(DISTINCT email_id) FILTER (WHERE event_type='email.delivered')::int entregues,
               count(DISTINCT email_id) FILTER (WHERE event_type='email.opened')::int abriram
          FROM resend_events
         WHERE created_at > now() - interval '2 days' AND raw->'data'->>'from' IS NOT NULL
         GROUP BY 1`)) {
        const hoje = r.denom_hoje ? (100 * r.abriram / r.denom_hoje).toFixed(1) : '0';
        const real = r.entregues ? (100 * r.abriram / r.entregues).toFixed(1) : '0';
        console.log('   ' + String(r.dom).padEnd(24));
        console.log('      denominador atual=' + String(r.denom_hoje).padStart(5) +
            '   entregues reais=' + String(r.entregues).padStart(5) +
            '   abriram=' + String(r.abriram).padStart(4));
        console.log('      abertura medida hoje: ' + hoje + '%   abertura real: ' + real +
            '%   (precisa de 15% pra subir)');
    }
    await pool.end();
})().catch(e => { console.error('FATAL', e.message || e); process.exit(1); });
