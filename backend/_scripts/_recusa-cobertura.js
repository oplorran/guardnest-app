'use strict';
// READ-ONLY. O e-mail de recusa dispara em statusEnum==='5'. As recusas reais
// chegam mesmo com esse codigo? E quantas viraram e-mail?
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const q = async (s, p = []) => { try { return (await pool.query(s, p)).rows; } catch (e) { return [{ ERRO: e.message }]; } };
const t = (s) => console.log('\n' + '='.repeat(74) + '\n ' + s + '\n' + '='.repeat(74));
const p = (r) => r.forEach(x => console.log('  ' + Object.entries(x).map(([k, v]) => `${k}=${String(v).slice(0, 88)}`).join('  ')));

const CRED = `(COALESCE(body->'product'->>'name', body->>'productName','') ~* 'Spy App Credits|Gram Detect credits|Cr.ditos Gram|Console Boost')`;

(async () => {
    t('1) enum x resultado nos produtos de credito (30d)');
    p(await q(`
        SELECT body->>'sale_status_enum' enum, body->>'sale_status_enum_key' chave,
               count(*)::int n,
               left(min(body->>'sale_status_detail'), 55) exemplo_detalhe
          FROM postback_logs
         WHERE created_at > now()-interval '30 days' AND ${CRED}
         GROUP BY 1,2 ORDER BY 3 DESC`));

    t('2) recusas de credito x e-mails de recusa disparados (por dia, 7d)');
    p(await q(`
        WITH rec AS (
            SELECT (created_at AT TIME ZONE 'America/Sao_Paulo')::date dia,
                   count(*)::int recusas,
                   count(*) FILTER (WHERE body->>'sale_status_enum'='5')::int enum5
              FROM postback_logs
             WHERE created_at > now()-interval '7 days' AND ${CRED}
               AND COALESCE(body->>'sale_status_enum_key','') <> 'approved'
               AND body->>'sale_status_detail' IS NOT NULL
             GROUP BY 1
        ), mail AS (
            SELECT (sent_at AT TIME ZONE 'America/Sao_Paulo')::date dia, count(*)::int emails
              FROM email_dispatch_log
             WHERE category='credit_refusal' AND status='sent' AND sent_at > now()-interval '7 days'
             GROUP BY 1
        )
        SELECT COALESCE(r.dia, m.dia) dia, COALESCE(r.recusas,0) recusas_credito,
               COALESCE(r.enum5,0) com_enum5, COALESCE(m.emails,0) emails_enviados
          FROM rec r FULL OUTER JOIN mail m ON m.dia=r.dia
         ORDER BY 1 DESC`));

    t('3) o e-mail de recusa converte? (recebeu -> aprovou depois, 14d)');
    p(await q(`
        WITH env AS (
            SELECT email, min(sent_at) quando FROM email_dispatch_log
             WHERE category='credit_refusal' AND status='sent' AND sent_at > now()-interval '30 days'
             GROUP BY 1
        )
        SELECT count(*)::int receberam,
               count(*) FILTER (WHERE c.hit IS NOT NULL)::int aprovaram,
               round(100.0*count(*) FILTER (WHERE c.hit IS NOT NULL)/greatest(count(*),1),1) pct
          FROM env
          LEFT JOIN LATERAL (
              SELECT 1 hit FROM postback_logs pl
               WHERE lower(pl.body->'customer'->>'email')=env.email
                 AND pl.body->>'sale_status_enum_key'='approved'
                 AND pl.created_at > env.quando AND pl.created_at < env.quando + interval '14 days'
               LIMIT 1
          ) c ON true`));

    t('4) recusa de credito SEM e-mail em 24h (quem escapou, 14d)');
    p(await q(`
        WITH r AS (
            SELECT lower(body->'customer'->>'email') email, min(created_at) quando,
                   bool_or(body->>'sale_status_enum'='5') teve_enum5
              FROM postback_logs
             WHERE created_at > now()-interval '14 days' AND ${CRED}
               AND COALESCE(body->>'sale_status_enum_key','') <> 'approved'
               AND body->>'sale_status_detail' IS NOT NULL
               AND body->'customer'->>'email' IS NOT NULL
             GROUP BY 1
        )
        SELECT r.teve_enum5, count(*)::int pessoas,
               count(*) FILTER (WHERE e.hit IS NULL)::int sem_email
          FROM r LEFT JOIN LATERAL (
              SELECT 1 hit FROM email_dispatch_log d
               WHERE d.email=r.email AND d.category='credit_refusal'
                 AND d.sent_at BETWEEN r.quando - interval '1 hour' AND r.quando + interval '24 hours'
               LIMIT 1
          ) e ON true
         GROUP BY 1 ORDER BY 1`));

    await pool.end();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
