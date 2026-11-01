'use strict';
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const q = async (s, p) => (await pool.query(s, p)).rows;

(async () => {
    console.log('\n1) quantos receberam v4 #1 em EN, e ha mais de 8h:');
    console.log('   ' + JSON.stringify((await q(`
        SELECT count(DISTINCT lower(email))::int total,
               count(DISTINCT lower(email)) FILTER (WHERE sent_at <= now()-interval '8 hours')::int mais_8h
          FROM email_dispatch_log
         WHERE category='blast_recovery_v4' AND language='en' AND email_num=1 AND status='sent'`))[0]));

    console.log('\n2) desses, quantos JA receberam o #2:');
    console.log('   ' + JSON.stringify((await q(`
        SELECT count(DISTINCT lower(email))::int n FROM email_dispatch_log
         WHERE category='blast_recovery_v4' AND language='en' AND email_num=2 AND status='sent'`))[0]));

    console.log('\n3) quantos estao na supressao:');
    console.log('   ' + JSON.stringify((await q(`
        SELECT count(*)::int n FROM (
          SELECT DISTINCT lower(email) email FROM email_dispatch_log
           WHERE category='blast_recovery_v4' AND language='en' AND email_num=1 AND status='sent'
             AND sent_at <= now()-interval '8 hours') p
        WHERE EXISTS (SELECT 1 FROM resend_suppressions s WHERE s.email=p.email)`))[0]));

    console.log('\n4) o horario dos envios do #1 EN (por dia):');
    for (const r of await q(`
        SELECT (sent_at AT TIME ZONE 'America/Sao_Paulo')::date dia, count(*)::int n
          FROM email_dispatch_log
         WHERE category='blast_recovery_v4' AND language='en' AND email_num=1 AND status='sent'
         GROUP BY 1 ORDER BY 1 DESC LIMIT 10`))
        console.log('   ' + r.dia.toISOString().slice(0, 10) + '  ' + r.n);

    console.log('\n5) TODOS os email_num ja existentes na categoria v4 (historico completo):');
    for (const r of await q(`
        SELECT email_num, language, count(*)::int n, min(sent_at)::date de, max(sent_at)::date ate
          FROM email_dispatch_log WHERE category='blast_recovery_v4' AND status='sent'
         GROUP BY 1,2 ORDER BY 1,2`))
        console.log('   #' + r.email_num + ' ' + r.language + '  n=' + String(r.n).padStart(7) +
            '  de ' + r.de.toISOString().slice(0, 10) + ' ate ' + r.ate.toISOString().slice(0, 10));
    await pool.end();
})().catch(e => { console.error('FATAL', e.message || e); process.exit(1); });
