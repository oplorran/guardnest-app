'use strict';
// READ-ONLY. As tres coisas que ficaram em aberto:
//  1) a supressao auto-infligida parou mesmo depois do remendo?
//  2) os follow-ups (e-mail 2..6) sairam da fome?
//  3) o volume de envio reagiu?
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const q = async (s, p) => (await pool.query(s, p)).rows;
const t = (s) => console.log('\n' + '─'.repeat(76) + '\n' + s + '\n' + '─'.repeat(76));

(async () => {
    t('1) SUPRESSÕES por hora (o remendo subiu ~21:45 de ontem)');
    for (const r of await q(`
        SELECT date_trunc('hour', created_at) h,
               count(*) FILTER (WHERE reason='ac_unsubscribe')::int auto_infligida,
               count(*) FILTER (WHERE reason<>'ac_unsubscribe')::int reais,
               count(*)::int total
          FROM resend_suppressions
         WHERE created_at > now() - interval '30 hours'
         GROUP BY 1 ORDER BY 1`)) {
        const barra = '█'.repeat(Math.min(40, Math.round(r.auto_infligida / 25)));
        console.log('   ' + r.h.toISOString().slice(0, 16) + '  nossa=' + String(r.auto_infligida).padStart(5) +
            '  reais=' + String(r.reais).padStart(4) + '   ' + barra);
    }

    t('2) FOLLOW-UPS: envios por número de e-mail (blast do AC)');
    for (const r of await q(`
        SELECT (sent_at AT TIME ZONE 'America/Sao_Paulo')::date dia,
               coalesce(email_num,0) num, count(*)::int n
          FROM email_dispatch_log
         WHERE category LIKE 'blast_recovery_v4%' AND status='sent'
           AND sent_at > now() - interval '4 days'
         GROUP BY 1,2 ORDER BY 1 DESC, 2`)) {
        console.log('   ' + r.dia.toISOString().slice(0, 10) + '   e-mail #' + r.num + '   ' + String(r.n).padStart(6));
    }

    t('3) VOLUME total de envio por dia');
    for (const r of await q(`
        SELECT (sent_at AT TIME ZONE 'America/Sao_Paulo')::date dia,
               count(*) FILTER (WHERE category='blast_resend')::int resend,
               count(*) FILTER (WHERE category LIKE 'blast%' AND category<>'blast_resend')::int active,
               count(*)::int total
          FROM email_dispatch_log
         WHERE status='sent' AND sent_at > now() - interval '7 days'
         GROUP BY 1 ORDER BY 1 DESC`))
        console.log('   ' + r.dia.toISOString().slice(0, 10) + '   resend=' + String(r.resend).padStart(5) +
            '   active=' + String(r.active).padStart(6) + '   total=' + String(r.total).padStart(6));

    t('4) AUDIÊNCIA disponível agora pro blast do AC (depois da devolução)');
    const a = await q(`
        SELECT count(*)::int n FROM (
            SELECT DISTINCT lower(l.email) email FROM leads l
             WHERE coalesce(l.status,'') <> 'converted' AND l.email IS NOT NULL AND l.email <> ''
               AND NOT EXISTS (SELECT 1 FROM resend_suppressions s WHERE s.email=lower(l.email))
               AND NOT EXISTS (SELECT 1 FROM email_dispatch_log d WHERE d.email=lower(l.email)
                                 AND d.sent_at > now()-interval '3 days')) x`);
    console.log('   ' + a[0].n + ' endereços elegíveis');
    await pool.end();
})().catch(e => { console.error('FATAL', e.message || e); process.exit(1); });
