'use strict';
// READ-ONLY. Duas suspeitas serias do _aprovacao.js, antes de reportar:
//   A) 282 chargebacks contra 1.882 aprovacoes = ~15%? Acima de 1% a bandeira
//      derruba a conta. Se for real, e o problema mais urgente do negocio.
//   B) faixa "120+" com 15,8% de aprovacao mas so US$3,4k perdidos — nao fecha.
//      Cheiro de moeda misturada (BRL) ou valor em centavos.
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const q = async (s, p = []) => { try { return (await pool.query(s, p)).rows; } catch (e) { return [{ ERRO: e.message || e.code }]; } };
const t = (s) => console.log('\n' + '='.repeat(78) + '\n ' + s + '\n' + '='.repeat(78));
const p = (r) => r.forEach(x => console.log('  ' + Object.entries(x).map(([k, v]) => `${k}=${String(v).slice(0, 58)}`).join('  ')));

(async () => {
    t('0) CAMPOS disponiveis no postback (pra achar moeda / meio de pagamento)');
    const k = await q(`SELECT DISTINCT jsonb_object_keys(body) c FROM postback_logs
                        WHERE created_at > now()-interval '7 days' ORDER BY 1`);
    console.log('  ' + k.map(x => x.c).join(', '));

    t('B) A FAIXA 120+ E MOEDA MISTURADA? (produto x valor x moeda)');
    p(await q(`
        SELECT left(COALESCE(body->'product'->>'name', body->>'productName','(sem nome)'),34) produto,
               COALESCE(body->>'currency', body->>'sale_currency','(sem campo)') moeda,
               count(*)::int n,
               round(min(NULLIF(body->>'sale_amount','')::numeric),2) menor,
               round(max(NULLIF(body->>'sale_amount','')::numeric),2) maior
          FROM postback_logs
         WHERE created_at > now()-interval '30 days'
           AND COALESCE(NULLIF(body->>'sale_amount','')::numeric,0) >= 120
         GROUP BY 1,2 ORDER BY 3 DESC LIMIT 15`));

    t('B2) Existe valor NEGATIVO? (estorno entrando como venda derrubaria a soma)');
    p(await q(`
        SELECT CASE WHEN v < 0 THEN 'negativo' WHEN v = 0 THEN 'zero' ELSE 'positivo' END sinal,
               count(*)::int n, round(sum(v),2) soma
          FROM (SELECT COALESCE(NULLIF(body->>'sale_amount','')::numeric,0) v
                  FROM postback_logs WHERE created_at > now()-interval '30 days'
                   AND body->>'sale_status_enum' IS NOT NULL) x
         GROUP BY 1 ORDER BY 1`));

    t('A) CHARGEBACK: a taxa real (por VENDA unica, nao por evento)');
    console.log('   Denominador = vendas aprovadas no periodo. Acima de 1% ja e zona');
    console.log('   de monitoramento das bandeiras; acima de 2%, risco de bloqueio.\n');
    p(await q(`
        WITH v AS (
            SELECT lower(body->'customer'->>'email') em,
                   COALESCE(body->'product'->>'name', body->>'productName','(sem nome)') prod,
                   COALESCE(NULLIF(body->>'sale_amount','')::numeric,0) valor,
                   bool_or(body->>'sale_status_enum_key'='approved') aprovou,
                   bool_or(body->>'sale_status_enum_key'='charged_back') cb,
                   bool_or(body->>'sale_status_enum_key'='refunded') rf
              FROM postback_logs
             WHERE created_at > now()-interval '30 days' AND body->>'sale_status_enum' IS NOT NULL
               AND body->'customer'->>'email' IS NOT NULL
             GROUP BY 1,2,3
        )
        SELECT count(*) FILTER (WHERE aprovou)::int vendas_aprovadas,
               count(*) FILTER (WHERE cb)::int chargebacks,
               round(100.0*count(*) FILTER (WHERE cb)/greatest(count(*) FILTER (WHERE aprovou),1),2) pct_cb,
               count(*) FILTER (WHERE rf)::int reembolsos,
               round(100.0*count(*) FILTER (WHERE rf)/greatest(count(*) FILTER (WHERE aprovou),1),2) pct_rf,
               round(sum(valor) FILTER (WHERE cb),2) usd_cb
          FROM v`));

    t('A2) CHARGEBACK por produto — esta concentrado em algum lugar?');
    p(await q(`
        WITH v AS (
            SELECT lower(body->'customer'->>'email') em,
                   COALESCE(body->'product'->>'name', body->>'productName','(sem nome)') prod,
                   COALESCE(NULLIF(body->>'sale_amount','')::numeric,0) valor,
                   bool_or(body->>'sale_status_enum_key'='approved') aprovou,
                   bool_or(body->>'sale_status_enum_key'='charged_back') cb
              FROM postback_logs
             WHERE created_at > now()-interval '30 days' AND body->>'sale_status_enum' IS NOT NULL
               AND body->'customer'->>'email' IS NOT NULL
             GROUP BY 1,2,3
        )
        SELECT left(prod,34) produto,
               count(*) FILTER (WHERE aprovou)::int aprovadas,
               count(*) FILTER (WHERE cb)::int cb,
               round(100.0*count(*) FILTER (WHERE cb)/greatest(count(*) FILTER (WHERE aprovou),1),1) pct,
               round(sum(valor) FILTER (WHERE cb),2) usd
          FROM v GROUP BY 1 HAVING count(*) FILTER (WHERE cb) > 0
         ORDER BY 3 DESC LIMIT 12`));

    t('A3) CHARGEBACK ao longo do tempo — piorando ou estavel?');
    p(await q(`
        SELECT date_trunc('week', created_at)::date semana,
               count(*) FILTER (WHERE body->>'sale_status_enum_key'='approved')::int aprov,
               count(*) FILTER (WHERE body->>'sale_status_enum_key'='charged_back')::int cb,
               round(100.0*count(*) FILTER (WHERE body->>'sale_status_enum_key'='charged_back')
                     /greatest(count(*) FILTER (WHERE body->>'sale_status_enum_key'='approved'),1),1) pct
          FROM postback_logs
         WHERE created_at > now()-interval '10 weeks' AND body->>'sale_status_enum' IS NOT NULL
         GROUP BY 1 ORDER BY 1 DESC`));

    await pool.end();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
