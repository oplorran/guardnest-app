'use strict';
// READ-ONLY. sale_amount tem valores de 999.999,99 num produto de US$47.
// Se o campo mistura moedas, TODO valor em dolar que eu reportei ate agora
// (US$52k de recusa, US$73k perdidos) esta errado. Checar antes de repetir.
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const q = async (s, p = []) => { try { return (await pool.query(s, p)).rows; } catch (e) { return [{ ERRO: e.message || e.code }]; } };
const t = (s) => console.log('\n' + '='.repeat(78) + '\n ' + s + '\n' + '='.repeat(78));
const p = (r) => r.forEach(x => console.log('  ' + Object.entries(x).map(([k, v]) => `${k}=${String(v).slice(0, 58)}`).join('  ')));

(async () => {
    t('1) O CAMPO DE MOEDA existe? Que moedas aparecem?');
    p(await q(`
        SELECT COALESCE(body->>'currency_enum_key','(nulo)') moeda,
               COALESCE(body->>'currency_enum','-') enum,
               count(*)::int n,
               round(min(NULLIF(body->>'sale_amount','')::numeric),2) menor,
               round(percentile_cont(0.5) WITHIN GROUP (ORDER BY NULLIF(body->>'sale_amount','')::numeric)::numeric,2) mediana,
               round(max(NULLIF(body->>'sale_amount','')::numeric),2) maior
          FROM postback_logs
         WHERE created_at > now()-interval '30 days' AND body->>'sale_status_enum' IS NOT NULL
         GROUP BY 1,2 ORDER BY 3 DESC`));

    t('2) DISTRIBUICAO do sale_amount — onde estao os absurdos');
    p(await q(`
        SELECT CASE WHEN v < 200 THEN '1. abaixo de 200 (plausivel em USD)'
                    WHEN v < 1000 THEN '2. 200-1k'
                    WHEN v < 10000 THEN '3. 1k-10k'
                    ELSE '4. acima de 10k (impossivel em USD)' END faixa,
               count(*)::int n, round(sum(v),2) soma
          FROM (SELECT COALESCE(NULLIF(body->>'sale_amount','')::numeric,0) v
                  FROM postback_logs WHERE created_at > now()-interval '30 days'
                   AND body->>'sale_status_enum' IS NOT NULL) x
         GROUP BY 1 ORDER BY 1`));

    t('3) Os absurdos sao de que moeda / produto?');
    p(await q(`
        SELECT COALESCE(body->>'currency_enum_key','(nulo)') moeda,
               left(COALESCE(body->'product'->>'name', body->>'productName','-'),30) produto,
               count(*)::int n, round(min(NULLIF(body->>'sale_amount','')::numeric),2) menor,
               round(max(NULLIF(body->>'sale_amount','')::numeric),2) maior
          FROM postback_logs
         WHERE created_at > now()-interval '30 days' AND body->>'sale_status_enum' IS NOT NULL
           AND COALESCE(NULLIF(body->>'sale_amount','')::numeric,0) >= 1000
         GROUP BY 1,2 ORDER BY 3 DESC LIMIT 15`));

    t('4) sale_amount x sale_amount_paid x currency_paid — qual e confiavel?');
    p(await q(`
        SELECT COALESCE(body->>'currency_enum_key','(nulo)') moeda,
               COALESCE(body->>'currency_paid','(nulo)') moeda_paga,
               count(*)::int n,
               round(percentile_cont(0.5) WITHIN GROUP (ORDER BY NULLIF(body->>'sale_amount','')::numeric)::numeric,2) med_amount,
               round(percentile_cont(0.5) WITHIN GROUP (ORDER BY NULLIF(body->>'sale_amount_paid','')::numeric)::numeric,2) med_paid
          FROM postback_logs
         WHERE created_at > now()-interval '30 days' AND body->>'sale_status_enum' IS NOT NULL
         GROUP BY 1,2 ORDER BY 3 DESC LIMIT 12`));

    t('5) SE eu contar so o que e plausivel em USD (<200), quanto muda?');
    p(await q(`
        WITH v AS (
            SELECT lower(body->'customer'->>'email') em,
                   COALESCE(body->'product'->>'name', body->>'productName','-') prod,
                   COALESCE(NULLIF(body->>'sale_amount','')::numeric,0) valor,
                   bool_or(body->>'sale_status_enum_key'='approved') aprovou
              FROM postback_logs
             WHERE created_at > now()-interval '30 days' AND body->>'sale_status_enum' IS NOT NULL
               AND body->'customer'->>'email' IS NOT NULL
             GROUP BY 1,2,3
        )
        SELECT CASE WHEN valor < 200 THEN 'so plausivel (<200)' ELSE 'restante' END corte,
               count(*)::int tentativas,
               round(sum(valor) FILTER (WHERE aprovou),2) usd_aprovado,
               round(sum(valor) FILTER (WHERE NOT aprovou),2) usd_perdido
          FROM v GROUP BY 1 ORDER BY 1`));

    await pool.end();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
