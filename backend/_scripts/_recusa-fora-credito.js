'use strict';
// READ-ONLY. O e-mail de recusa so roda dentro do if(creditRecharge).
// Quanto vale a recusa de front/upsell, que hoje nao recebe nada?
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const q = async (s, p = []) => { try { return (await pool.query(s, p)).rows; } catch (e) { return [{ ERRO: e.message }]; } };
const t = (s) => console.log('\n' + '='.repeat(74) + '\n ' + s + '\n' + '='.repeat(74));
const p = (r) => r.forEach(x => console.log('  ' + Object.entries(x).map(([k, v]) => `${k}=${String(v).slice(0, 80)}`).join('  ')));

const CRED = `(COALESCE(body->'product'->>'name', body->>'productName','') ~* 'Spy App Credits|Gram Detect credits|Cr.ditos Gram|Console Boost')`;
const RECUSA = `body->>'sale_status_enum' IN ('5','6') AND body->>'sale_status_detail' IS NOT NULL
                AND COALESCE(body->>'sale_status_enum_key','') <> 'approved'`;

(async () => {
    t('1) TAMANHO DO PREMIO: recusa fora de credito (30d)');
    p(await q(`
        SELECT CASE WHEN ${CRED} THEN 'credito (JA tem e-mail)' ELSE 'front/upsell (SEM e-mail)' END grupo,
               count(*)::int recusas,
               count(DISTINCT lower(body->'customer'->>'email'))::int pessoas,
               round(sum(COALESCE(NULLIF(body->>'sale_amount','')::numeric,0)),2) usd_recusado
          FROM postback_logs
         WHERE created_at > now()-interval '30 days' AND ${RECUSA}
         GROUP BY 1 ORDER BY 1`));

    t('2) Quem foi recusado no front/upsell volta sozinho? (14d)');
    p(await q(`
        WITH r AS (
            SELECT lower(body->'customer'->>'email') email, min(created_at) quando,
                   sum(COALESCE(NULLIF(body->>'sale_amount','')::numeric,0)) usd
              FROM postback_logs
             WHERE created_at > now()-interval '60 days' AND ${RECUSA} AND NOT ${CRED}
               AND body->'customer'->>'email' IS NOT NULL
             GROUP BY 1
        )
        SELECT count(*)::int recusados, round(sum(r.usd),2) usd_recusado,
               count(*) FILTER (WHERE v.hit IS NOT NULL)::int voltaram_sozinhos,
               round(100.0*count(*) FILTER (WHERE v.hit IS NOT NULL)/greatest(count(*),1),1) pct
          FROM r LEFT JOIN LATERAL (
              SELECT 1 hit FROM postback_logs pl
               WHERE lower(pl.body->'customer'->>'email')=r.email
                 AND pl.body->>'sale_status_enum_key'='approved'
                 AND pl.created_at > r.quando AND pl.created_at < r.quando + interval '14 days'
               LIMIT 1
          ) v ON true`));

    t('3) Onde estao essas recusas (produto, 30d)');
    p(await q(`
        SELECT left(COALESCE(body->'product'->>'name', body->>'productName','(sem nome)'), 42) produto,
               count(*)::int recusas,
               round(sum(COALESCE(NULLIF(body->>'sale_amount','')::numeric,0)),2) usd
          FROM postback_logs
         WHERE created_at > now()-interval '30 days' AND ${RECUSA} AND NOT ${CRED}
         GROUP BY 1 ORDER BY 2 DESC LIMIT 12`));

    t('4) Enum 6 tambem e recusa de cartao? (o gatilho hoje so pega o 5)');
    p(await q(`
        SELECT body->>'sale_status_enum' enum, count(*)::int n,
               left(min(body->>'sale_status_detail'),58) exemplo
          FROM postback_logs
         WHERE created_at > now()-interval '30 days' AND ${CRED}
           AND body->>'sale_status_enum' IN ('5','6')
         GROUP BY 1 ORDER BY 1`));

    await pool.end();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
