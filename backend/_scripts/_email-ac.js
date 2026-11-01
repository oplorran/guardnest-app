'use strict';
// READ-ONLY. Suspeita: o motor ActiveCampaign morreu ~28/ago e ele sozinho
// fazia 1/3 da venda por e-mail (ac_blast_insta 74 + ActiveCampaign 23 em 4 dias
// no pico -> 0 agora).
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const q = async (s, p = []) => { try { return (await pool.query(s, p)).rows; } catch (e) { return [{ ERRO: e.message || e.code }]; } };
const t = (s) => console.log('\n' + '='.repeat(78) + '\n ' + s + '\n' + '='.repeat(78));
const p = (r) => { if (!r.length) return console.log('   (vazio)'); if (r[0].ERRO) return console.log('   ERRO: ' + r[0].ERRO);
    r.forEach(x => console.log('   ' + Object.entries(x).map(([k, v]) => k + '=' + (v instanceof Date ? v.toISOString().slice(0,10) : String(v ?? '-'))).join('  '))); };

(async () => {
    t('0) SCHEMA resend_events (as colunas que chutei nao existem)');
    p(await q(`SELECT column_name, data_type FROM information_schema.columns
                WHERE table_name='resend_events' ORDER BY ordinal_position`));

    t('1) VENDA por e-mail por DIA e por MOTOR (AC vs Resend), 16 dias');
    p(await q(`
        SELECT (created_at AT TIME ZONE 'America/Sao_Paulo')::date dia,
               count(*) FILTER (WHERE funnel_source ILIKE 'ac_%' OR funnel_source ILIKE '%activecamp%')::int via_AC,
               count(*) FILTER (WHERE funnel_source ILIKE 'email_blast%')::int via_Resend,
               round(sum(coalesce(nullif(regexp_replace(value,'[^0-9.]','','g'),'')::numeric,0))
                     FILTER (WHERE funnel_source ILIKE 'ac_%' OR funnel_source ILIKE '%activecamp%'))::int usd_AC,
               round(sum(coalesce(nullif(regexp_replace(value,'[^0-9.]','','g'),'')::numeric,0))
                     FILTER (WHERE funnel_source ILIKE 'email_blast%'))::int usd_Resend
          FROM transactions
         WHERE lower(status)='approved' AND created_at > now()-interval '16 days'
           AND (funnel_source ILIKE '%email%' OR funnel_source ILIKE '%blast%' OR funnel_source ILIKE '%activecamp%' OR funnel_source ILIKE 'ac\\_%')
         GROUP BY 1 ORDER BY 1 DESC`));

    t('2) O AC ainda esta MANDANDO alguma coisa? (ultimo registro)');
    p(await q(`
        SELECT 'email_dispatch_log' origem, max(sent_at) ultimo,
               count(*) FILTER (WHERE sent_at > now()-interval '3 days')::int ult_3d
          FROM email_dispatch_log WHERE provider ILIKE '%active%' OR category ILIKE 'ac_%'`));
    p(await q(`
        SELECT COALESCE(provider,'(sem)') provider, count(*)::int total,
               count(*) FILTER (WHERE sent_at > now()-interval '3 days')::int ult_3d, max(sent_at) ultimo
          FROM email_dispatch_log WHERE status='sent' GROUP BY 1 ORDER BY 2 DESC`));

    t('3) A troca AC->Resend no blast do Insta: volume x venda');
    console.log('   ac_blast_insta fazia 74 vendas em 4 dias. O substituto Resend');
    console.log('   (blast_insta_recovery_v1) manda 2.536 e faz quantas?\n');
    p(await q(`
        SELECT category, count(*)::int enviados_7d
          FROM email_dispatch_log
         WHERE status='sent' AND sent_at > now()-interval '7 days' AND category ILIKE '%insta%'
         GROUP BY 1 ORDER BY 2 DESC`));

    t('4) TAMANHO da base que o AC alcancava (contatos ativos la)');
    p(await q(`
        SELECT count(*)::int total_leads,
               count(*) FILTER (WHERE ac_contact_id IS NOT NULL)::int com_id_no_AC
          FROM leads`));

    await pool.end();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
