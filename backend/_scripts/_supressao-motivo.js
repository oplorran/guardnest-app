'use strict';
// READ-ONLY. 41.912 supressoes em 14 dias e 100% de quem recebeu o blast #1
// suprimido. Isso e bounce real ou algo esta suprimindo quem apenas RECEBEU?
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const q = async (s, p) => (await pool.query(s, p)).rows;
const t = (s) => console.log('\n' + '─'.repeat(74) + '\n' + s + '\n' + '─'.repeat(74));

(async () => {
    t('MOTIVO das supressões');
    for (const r of await q(`SELECT reason, count(*)::int n FROM resend_suppressions
                              GROUP BY 1 ORDER BY 2 DESC LIMIT 20`))
        console.log('   ' + String(r.reason || '(null)').slice(0, 46).padEnd(48) + String(r.n).padStart(7));

    t('quando foram criadas');
    for (const r of await q(`SELECT (created_at AT TIME ZONE 'America/Sao_Paulo')::date dia,
                                    count(*)::int n FROM resend_suppressions
                              GROUP BY 1 ORDER BY 1 DESC LIMIT 12`))
        console.log('   ' + r.dia.toISOString().slice(0, 10) + '   ' + r.n);

    t('CONFRONTO: bounces reais registrados vs supressões criadas');
    const b = await q(`SELECT count(*)::int n FROM resend_events WHERE event_type='email.bounced'`);
    const c = await q(`SELECT count(*)::int n FROM resend_events WHERE event_type='email.complained'`);
    const s = await q(`SELECT count(*)::int n FROM resend_suppressions`);
    console.log('   bounces registrados no Resend:  ' + b[0].n);
    console.log('   reclamações registradas:        ' + c[0].n);
    console.log('   supressões criadas:             ' + s[0].n + '   <- se muito maior, algo mais está suprimindo');

    t('as supressões batem com quem RECEBEU blast (e não com quem bouncou)?');
    const x = await q(`
        SELECT count(*)::int total,
               count(*) FILTER (WHERE EXISTS (SELECT 1 FROM email_dispatch_log d
                    WHERE lower(d.email)=s.email AND d.status='sent'))::int recebeu_blast,
               count(*) FILTER (WHERE EXISTS (SELECT 1 FROM resend_events e
                    WHERE lower(e.raw->'data'->'to'->>0)=s.email
                      AND e.event_type IN ('email.bounced','email.complained')))::int bouncou
          FROM resend_suppressions s`);
    console.log('   supressões: ' + x[0].total);
    console.log('   dessas, apenas RECEBERAM um blast: ' + x[0].recebeu_blast);
    console.log('   dessas, realmente bouncaram/reclamaram: ' + x[0].bouncou);
    await pool.end();
})().catch(e => { console.error('FATAL', e.message || e); process.exit(1); });
