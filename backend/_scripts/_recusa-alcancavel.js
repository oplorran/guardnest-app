'use strict';
// READ-ONLY. Dos recusados no front/upsell, pra quantos conseguimos o e-mail
// REAL? O que a PerfectPay tem e' de proposito uma caixa que o comprador nao
// monitora (look-alike anti-reembolso) — mandar pra la nao adianta.
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const q = async (s, p = []) => { try { return (await pool.query(s, p)).rows; } catch (e) { return [{ ERRO: e.message }]; } };
const t = (s) => console.log('\n' + '='.repeat(74) + '\n ' + s + '\n' + '='.repeat(74));
const p = (r) => r.forEach(x => console.log('  ' + Object.entries(x).map(([k, v]) => `${k}=${String(v).slice(0, 80)}`).join('  ')));

const CRED = `(COALESCE(body->'product'->>'name', body->>'productName','') ~* 'Spy App Credits|Gram Detect credits|Cr.ditos Gram|Console Boost')`;
const RECUSA = `body->>'sale_status_enum' IN ('5','6') AND body->>'sale_status_detail' IS NOT NULL
                AND COALESCE(body->>'sale_status_enum_key','') <> 'approved'`;

(async () => {
    t('alcancabilidade dos recusados no front/upsell (30d)');
    p(await q(`
        WITH r AS (
            SELECT DISTINCT lower(body->'customer'->>'email') em,
                   sum(COALESCE(NULLIF(body->>'sale_amount','')::numeric,0)) OVER (PARTITION BY lower(body->'customer'->>'email')) usd
              FROM postback_logs
             WHERE created_at > now()-interval '30 days' AND ${RECUSA} AND NOT ${CRED}
               AND body->'customer'->>'email' IS NOT NULL
        )
        SELECT CASE
                 WHEN EXISTS (SELECT 1 FROM checkout_email_pairs c WHERE lower(c.email_checkout)=r.em)
                   THEN '1. mapeado em checkout_email_pairs'
                 WHEN EXISTS (SELECT 1 FROM leads l WHERE lower(l.email_checkout)=r.em)
                   THEN '2. mapeado em leads.email_checkout'
                 WHEN EXISTS (SELECT 1 FROM insta_stalker_leads i WHERE lower(i.email_checkout)=r.em)
                   THEN '3. mapeado em insta_stalker_leads'
                 WHEN EXISTS (SELECT 1 FROM leads l WHERE lower(l.email)=r.em)
                   THEN '4. ja e o e-mail real (sem bump)'
                 WHEN EXISTS (SELECT 1 FROM insta_stalker_leads i WHERE lower(i.email)=r.em)
                   THEN '4. ja e o e-mail real (sem bump)'
                 ELSE '5. NAO alcancavel (sem mapeamento)'
               END situacao,
               count(*)::int pessoas, round(sum(r.usd),2) usd
          FROM r GROUP BY 1 ORDER BY 1`));

    await pool.end();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
