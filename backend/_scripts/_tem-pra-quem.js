'use strict';
// READ-ONLY. Subir o teto de 12k -> 25k so vira dinheiro se existir audiencia
// elegivel. Mede o estoque real de enderecos que ainda podem receber.
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const q = async (s, p) => (await pool.query(s, p)).rows;
const t = (s) => console.log('\n' + '─'.repeat(76) + '\n' + s + '\n' + '─'.repeat(76));

(async () => {
    t('ESTOQUE de leads');
    const a = await q(`
        SELECT count(*)::int total,
               count(*) FILTER (WHERE status='converted')::int compradores,
               count(*) FILTER (WHERE created_at > now()-interval '30 days')::int novos_30d,
               count(*) FILTER (WHERE created_at > now()-interval '7 days')::int novos_7d
          FROM leads`);
    const x = a[0];
    console.log('   leads no total:        ' + x.total);
    console.log('   ja compraram:          ' + x.compradores);
    console.log('   entraram em 30 dias:   ' + x.novos_30d);
    console.log('   entraram em 7 dias:    ' + x.novos_7d + '   (' + Math.round(x.novos_7d / 7) + '/dia de entrada nova)');

    t('QUANTOS AINDA PODEM RECEBER (nao suprimido, nao comprador)');
    const b = await q(`
        SELECT count(*)::int elegiveis
          FROM leads l
         WHERE coalesce(l.status,'') <> 'converted'
           AND l.email IS NOT NULL AND l.email <> ''
           AND NOT EXISTS (SELECT 1 FROM resend_suppressions s WHERE s.email = lower(l.email))`);
    console.log('   elegíveis (bruto): ' + b[0].elegiveis);

    t('DESSES, quantos ja receberam blast recentemente (freq-cap)');
    for (const d of [1, 3, 7, 30]) {
        const r = await q(`
            SELECT count(*)::int n FROM leads l
             WHERE coalesce(l.status,'') <> 'converted' AND l.email IS NOT NULL AND l.email <> ''
               AND NOT EXISTS (SELECT 1 FROM resend_suppressions s WHERE s.email = lower(l.email))
               AND NOT EXISTS (SELECT 1 FROM email_dispatch_log e
                                WHERE lower(e.email)=lower(l.email) AND e.status='sent'
                                  AND e.sent_at > now() - ($1 || ' days')::interval)`, [String(d)]);
        console.log('   sem receber nada há ' + String(d).padStart(2) + ' dias: ' + r[0].n +
            '   -> daria pra ' + (r[0].n / 25000).toFixed(1) + ' dias a 25k/dia');
    }

    t('a esteira do blast v4 ja esgotou a copy? (quantos e-mails cada um ja levou)');
    const c = await q(`
        SELECT email_num, count(*)::int n FROM email_dispatch_log
         WHERE category LIKE 'blast_%' AND status='sent' AND sent_at > now()-interval '7 days'
         GROUP BY 1 ORDER BY 1`);
    for (const y of c) console.log('   e-mail #' + y.email_num + ': ' + y.n + ' envios');
    await pool.end();
})().catch(e => { console.error('FATAL', e.message || e); process.exit(1); });
