'use strict';
// READ-ONLY. Refazendo a conta com o mapa CERTO motor -> utm_source:
//   v3            BLAST_AUTO=0  (OFF)  -> email_blast_{lang}
//   insta launch  BLAST_INSTA_LAUNCH_AUTO=0 (OFF) -> email_blast_insta / ac_blast_insta
//   v4            BLAST_V4_AUTO=1 (ON) -> email_blast_v4_{lang}
//   insta recov   BLAST_INSTA_RECOVERY_AUTO=1 (ON) -> email_blast_insta_recovery
//   resend blast  RESEND_BLAST_AUTO=1 (ON) -> email_blast_{lang} (MESMO utm do v3!)
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const q = async (s, p = []) => { try { return (await pool.query(s, p)).rows; } catch (e) { return [{ ERRO: e.message || e.code }]; } };
const t = (s) => console.log('\n' + '='.repeat(78) + '\n ' + s + '\n' + '='.repeat(78));
const p = (r) => { if (!r.length) return console.log('   (vazio)'); if (r[0].ERRO) return console.log('   ERRO: ' + r[0].ERRO);
    r.forEach(x => console.log('   ' + Object.entries(x).map(([k, v]) => k + '=' + (v instanceof Date ? v.toISOString().slice(0,10) : String(v ?? '-'))).join('  '))); };
const V = `coalesce(nullif(regexp_replace(value,'[^0-9.]','','g'),'')::numeric,0)`;
const MOTOR = `CASE
   WHEN funnel_source ILIKE 'email_blast_v4%'            THEN 'v4 (LIGADO)'
   WHEN funnel_source ILIKE '%insta_recov%'              THEN 'insta recovery (LIGADO)'
   WHEN funnel_source ILIKE '%insta%'                    THEN 'insta launch (DESLIGADO)'
   WHEN funnel_source ILIKE 'email_blast_clickers%'      THEN 'clicadores'
   WHEN funnel_source ILIKE 'email_blast_openers%'       THEN 'abridores'
   WHEN funnel_source ILIKE 'email_blast_cross%'         THEN 'cross-sell'
   WHEN funnel_source ILIKE 'email_blast%'               THEN 'v3 + resend (v3 DESLIGADO)'
   WHEN funnel_source ILIKE '%activecamp%' OR funnel_source ILIKE 'ac\\_%' THEN 'AC avulso'
   ELSE 'outro' END`;

(async () => {
    t('1) POR MOTOR: media diaria de US$ no pico (20-27/ago) x agora (29/ago-2/set)');
    p(await q(`
        SELECT ${MOTOR} motor,
               round(sum(${V}) FILTER (WHERE created_at >= '2026-08-20' AND created_at < '2026-08-28')/8)::int usd_dia_pico,
               round(sum(${V}) FILTER (WHERE created_at >= '2026-08-29')/5)::int usd_dia_agora,
               count(*) FILTER (WHERE created_at >= '2026-08-20' AND created_at < '2026-08-28')::int vendas_pico,
               count(*) FILTER (WHERE created_at >= '2026-08-29')::int vendas_agora
          FROM transactions
         WHERE lower(status)='approved' AND created_at >= '2026-08-20'
           AND (funnel_source ILIKE '%email%' OR funnel_source ILIKE '%blast%'
                OR funnel_source ILIKE '%activecamp%' OR funnel_source ILIKE 'ac\\_%')
         GROUP BY 1 ORDER BY 2 DESC NULLS LAST`));

    t('2) O QUE cada motor ainda tem de fila (audiencia por receber)');
    console.log('   insta launch le de leads/transactions e exclui quem comprou Gram Detect.');
    console.log('   insta recovery le de insta_stalker_leads.\n');
    p(await q(`
        SELECT 'insta launch: ja recebeu blast_insta_v1' rotulo,
               count(DISTINCT lower(email))::int n
          FROM email_dispatch_log WHERE category='blast_insta_v1'`));
    p(await q(`
        SELECT 'v3: ja recebeu blast_recovery_v3' rotulo, count(DISTINCT lower(email))::int n
          FROM email_dispatch_log WHERE category='blast_recovery_v3'`));
    p(await q(`
        SELECT 'v4: ja recebeu blast_recovery_v4*' rotulo, count(DISTINCT lower(email))::int n
          FROM email_dispatch_log WHERE category LIKE 'blast_recovery_v4%'`));

    t('3) FILA do insta launch: nao-compradores de Gram Detect que nunca receberam');
    p(await q(`
        WITH aud AS (
            SELECT DISTINCT lower(email) em FROM leads
             WHERE email IS NOT NULL AND email <> '' AND funnel_language IN ('en','ingles','english','mtz-en','es','espanol','spanish')
        ), insta_buyers AS (
            SELECT DISTINCT lower(email) em FROM transactions
             WHERE status='approved' AND (product ILIKE '%gram detect%' OR product ILIKE '%gram esp%')
        ), ja AS (
            SELECT DISTINCT lower(email) em FROM email_dispatch_log WHERE category='blast_insta_v1'
        )
        SELECT count(*)::int fila_disponivel FROM aud
         WHERE NOT EXISTS (SELECT 1 FROM insta_buyers b WHERE b.em=aud.em)
           AND NOT EXISTS (SELECT 1 FROM ja WHERE ja.em=aud.em)`));

    t('4) FILA do v3: nunca recebeu blast_recovery_v3');
    p(await q(`
        WITH aud AS (
            SELECT DISTINCT lower(email) em FROM leads
             WHERE email IS NOT NULL AND email <> '' AND funnel_language IN ('en','ingles','english','mtz-en')
        ), buyers AS (SELECT DISTINCT lower(email) em FROM transactions WHERE status='approved'),
          ja AS (SELECT DISTINCT lower(email) em FROM email_dispatch_log WHERE category='blast_recovery_v3')
        SELECT count(*)::int fila_v3_en FROM aud
         WHERE NOT EXISTS (SELECT 1 FROM buyers b WHERE b.em=aud.em)
           AND NOT EXISTS (SELECT 1 FROM ja WHERE ja.em=aud.em)`));

    t('5) TETO x consumo atual (o orcamento compartilhado tem folga?)');
    p(await q(`
        SELECT (SELECT value FROM app_settings WHERE key='blast_daily_max') teto_atual,
               count(*)::int enviados_24h
          FROM email_dispatch_log
         WHERE status='sent' AND sent_at > now()-interval '24 hours'
           AND category LIKE 'blast_%' AND category NOT LIKE 'blast_app_console%'`));

    await pool.end();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
