'use strict';
// READ-ONLY. Se sobram 108k elegiveis, o que segura a fila? Teto diario + ritmo.
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const q = async (s, p = []) => { try { return (await pool.query(s, p)).rows; } catch (e) { return [{ ERRO: e.message }]; } };
const t = (s) => console.log('\n' + '='.repeat(74) + '\n ' + s + '\n' + '='.repeat(74));
const p = (r) => r.forEach(x => console.log('  ' + Object.entries(x).map(([k, v]) => `${k}=${String(v).slice(0, 70)}`).join('  ')));
const TZ = 'America/Sao_Paulo';

(async () => {
    t('1) TETO DIARIO configurado hoje');
    p(await q(`SELECT key, value FROM app_settings WHERE key ~ 'blast|ramp|daily' ORDER BY key`));

    t('2) RITMO REAL dos ultimos 10 dias (o que de fato saiu)');
    p(await q(`
        SELECT (sent_at AT TIME ZONE $1)::date dia, count(*)::int enviados,
               count(DISTINCT lower(email))::int pessoas
          FROM email_dispatch_log
         WHERE status='sent' AND sent_at > now()-interval '10 days'
         GROUP BY 1 ORDER BY 1 DESC`, [TZ]));

    t('3) ABERTURA por coorte (o freio: se cair, o ramp recua)');
    p(await q(`
        WITH msg AS (
            SELECT raw->'data'->>'email_id' id,
                   min(created_at) FILTER (WHERE event_type IN ('email.sent','email.delivered')) enviado,
                   bool_or(event_type='email.opened') abriu
              FROM resend_events
             WHERE created_at > now()-interval '10 days' AND raw->'data'->>'email_id' IS NOT NULL
             GROUP BY 1
        )
        SELECT (enviado AT TIME ZONE $1)::date dia, count(*)::int enviados,
               count(*) FILTER (WHERE abriu)::int abriram,
               round(100.0*count(*) FILTER (WHERE abriu)/greatest(count(*),1),1) pct
          FROM msg WHERE enviado IS NOT NULL GROUP BY 1 ORDER BY 1 DESC`, [TZ]));

    t('4) OS 108k ELEGIVEIS: de que funil/idioma sao?');
    p(await q(`
        WITH base AS (
            SELECT DISTINCT lower(l.email) email, 'zapspy' funil,
                   COALESCE(NULLIF(l.funnel_language,''),'(sem idioma)') idioma
              FROM leads l WHERE l.email IS NOT NULL AND l.email <> ''
            UNION
            SELECT DISTINCT lower(i.email), 'instaspy',
                   COALESCE(NULLIF(i.funnel_language,''),'(sem idioma)')
              FROM insta_stalker_leads i WHERE i.email IS NOT NULL AND i.email <> ''
        ), n AS (
            SELECT b.* FROM base b
             WHERE NOT EXISTS (SELECT 1 FROM email_dispatch_log e WHERE lower(e.email)=b.email
                                AND e.status='sent' AND e.sent_at > now()-interval '30 days')
               AND NOT EXISTS (SELECT 1 FROM transactions x WHERE lower(x.email)=b.email AND x.status='approved')
               AND NOT EXISTS (SELECT 1 FROM global_blocks g WHERE g.active AND lower(g.email)=b.email)
               AND NOT EXISTS (SELECT 1 FROM resend_suppressions s WHERE s.email=b.email)
               AND NOT EXISTS (SELECT 1 FROM email_validation v WHERE v.email=b.email AND v.sendable=false)
        )
        SELECT funil, idioma, count(*)::int pessoas FROM n
         GROUP BY 1,2 HAVING count(*) > 200 ORDER BY 3 DESC LIMIT 20`));

    t('5) ESSES ELEGIVEIS SAO FRIOS OU NOVOS? (idade do lead)');
    p(await q(`
        WITH base AS (
            SELECT DISTINCT lower(l.email) email, l.created_at FROM leads l
             WHERE l.email IS NOT NULL AND l.email <> ''
        ), n AS (
            SELECT b.* FROM base b
             WHERE NOT EXISTS (SELECT 1 FROM email_dispatch_log e WHERE lower(e.email)=b.email
                                AND e.status='sent' AND e.sent_at > now()-interval '30 days')
               AND NOT EXISTS (SELECT 1 FROM transactions x WHERE lower(x.email)=b.email AND x.status='approved')
               AND NOT EXISTS (SELECT 1 FROM global_blocks g WHERE g.active AND lower(g.email)=b.email)
               AND NOT EXISTS (SELECT 1 FROM resend_suppressions s WHERE s.email=b.email)
               AND NOT EXISTS (SELECT 1 FROM email_validation v WHERE v.email=b.email AND v.sendable=false)
        )
        SELECT CASE WHEN created_at IS NULL THEN 'sem data'
                    WHEN created_at > now()-interval '30 days' THEN '1. ate 30 dias'
                    WHEN created_at > now()-interval '90 days' THEN '2. 30-90 dias'
                    WHEN created_at > now()-interval '180 days' THEN '3. 90-180 dias'
                    ELSE '4. mais de 180 dias' END idade, count(*)::int pessoas
          FROM n GROUP BY 1 ORDER BY 1`));

    t('6) JA RECEBERAM ALGUMA VEZ NA VIDA, ou nunca?');
    p(await q(`
        WITH base AS (
            SELECT DISTINCT lower(l.email) email FROM leads l WHERE l.email IS NOT NULL AND l.email <> ''
            UNION SELECT DISTINCT lower(i.email) FROM insta_stalker_leads i WHERE i.email IS NOT NULL AND i.email <> ''
        ), n AS (
            SELECT b.email FROM base b
             WHERE NOT EXISTS (SELECT 1 FROM email_dispatch_log e WHERE lower(e.email)=b.email
                                AND e.status='sent' AND e.sent_at > now()-interval '30 days')
               AND NOT EXISTS (SELECT 1 FROM transactions x WHERE lower(x.email)=b.email AND x.status='approved')
               AND NOT EXISTS (SELECT 1 FROM global_blocks g WHERE g.active AND lower(g.email)=b.email)
               AND NOT EXISTS (SELECT 1 FROM resend_suppressions s WHERE s.email=b.email)
               AND NOT EXISTS (SELECT 1 FROM email_validation v WHERE v.email=b.email AND v.sendable=false)
        )
        SELECT CASE WHEN d.email IS NOT NULL THEN 'ja recebeu antes (fora da janela de 30d)'
                    ELSE 'NUNCA recebeu nada nossa vida inteira' END situacao,
               count(*)::int pessoas
          FROM n LEFT JOIN LATERAL (
              SELECT 1 email FROM email_dispatch_log e
               WHERE lower(e.email)=n.email AND e.status='sent' LIMIT 1
          ) d ON true GROUP BY 1 ORDER BY 1`));

    await pool.end();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
