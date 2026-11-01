'use strict';
// READ-ONLY. Replica a regra do getBlastAudience: elegivel pro e-mail #n quem
// recebeu o #n-1 ha mais de GAP horas e ainda nao recebeu o #n.
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const CAT = ['blast_recovery_v4', 'blast_recovery_v4_fp', 'blast_recovery_v4_sb'];
const GAP = { 2: 8, 3: 16, 4: 24, 5: 36, 6: 48 };

(async () => {
    console.log('\nBACKLOG da sequência (quem já pode receber o próximo e-mail)\n');
    for (const lang of ['en', 'es']) {
        console.log('   idioma ' + lang.toUpperCase());
        for (let n = 2; n <= 6; n++) {
            const r = await pool.query(`
                SELECT count(*)::int n FROM (
                    SELECT lower(email) email FROM email_dispatch_log
                     WHERE category = ANY($1) AND language=$2 AND email_num=$3 AND status='sent'
                       AND sent_at <= now() - ($4 || ' hours')::interval
                     GROUP BY 1
                ) prev
                WHERE NOT EXISTS (
                    SELECT 1 FROM email_dispatch_log d
                     WHERE lower(d.email)=prev.email AND d.category = ANY($1)
                       AND d.language=$2 AND d.email_num=$5 AND d.status='sent')
                  AND NOT EXISTS (SELECT 1 FROM resend_suppressions s WHERE s.email=prev.email)`,
                [CAT, lang, n - 1, String(GAP[n]), n]);
            console.log('      e-mail #' + n + ' (gap ' + String(GAP[n]).padStart(2) + 'h): ' +
                String(r.rows[0].n).padStart(6) + ' pessoas esperando');
        }
    }
    console.log('\n   Essas pessoas abriram a porta e ninguém voltou a falar com elas.');
    await pool.end();
})().catch(e => { console.error('FATAL', e.message || e); process.exit(1); });
