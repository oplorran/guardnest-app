'use strict';
// READ-ONLY. Estado real do ramp de disparo frio + volume por dia, separando
// o que sai pelo Resend (blast_*) do que sai pelo ActiveCampaign (esteiras).
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const q = async (s, p) => (await pool.query(s, p)).rows;
const t = (s) => console.log('\n' + '─'.repeat(78) + '\n' + s + '\n' + '─'.repeat(78));

(async () => {
    t('ESTADO DO RAMP (app_settings)');
    const s = await q(`SELECT key, value FROM app_settings
                        WHERE key LIKE 'blast%' OR key LIKE '%ramp%' ORDER BY key`);
    for (const x of s) console.log('   ' + x.key.padEnd(28) + String(x.value).slice(0, 130));

    t('VOLUME POR DIA — Resend (blast_*) vs ActiveCampaign (esteiras)');
    const v = await q(`
        SELECT (sent_at AT TIME ZONE 'America/Sao_Paulo')::date dia,
               count(*) FILTER (WHERE category LIKE 'blast_%'
                                  AND category NOT LIKE 'blast_app_console%')::int blast_frio,
               count(*) FILTER (WHERE category IN ('funnel_abandon','sale_cancelled','checkout_abandon'))::int esteiras_ac,
               count(*) FILTER (WHERE category NOT LIKE 'blast_%'
                                  AND category NOT IN ('funnel_abandon','sale_cancelled','checkout_abandon'))::int outros,
               count(*)::int total
          FROM email_dispatch_log
         WHERE status='sent' AND sent_at > now()-interval '21 days'
         GROUP BY 1 ORDER BY 1 DESC`);
    console.log('   ' + 'dia'.padEnd(12) + 'blast frio'.padStart(12) + 'esteiras AC'.padStart(13) +
        'outros'.padStart(9) + 'total'.padStart(9));
    for (const x of v) {
        console.log('   ' + x.dia.toISOString().slice(0, 10).padEnd(12) +
            String(x.blast_frio).padStart(12) + String(x.esteiras_ac).padStart(13) +
            String(x.outros).padStart(9) + String(x.total).padStart(9));
    }

    t('DOMÍNIOS DE DISPARO — capacidade de hoje');
    const d = await q(`SELECT from_email, active, warmup_day, last_note FROM resend_blast_domains ORDER BY 1`);
    for (const x of d) {
        console.log('   ' + x.from_email + '   ativo=' + x.active + '   dia=' + x.warmup_day);
        console.log('      ' + String(x.last_note || '').slice(0, 150));
    }
    await pool.end();
})().catch(e => { console.error('FATAL', e.message || e); process.exit(1); });
