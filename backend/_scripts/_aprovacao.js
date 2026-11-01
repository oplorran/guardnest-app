'use strict';
// READ-ONLY. A recusa e o maior vazamento do negocio. De onde ela vem?
// CUIDADO: postback_logs guarda VARIOS eventos por venda (mudanca de status).
// Contar linha por linha inflaria tudo. Aqui a unidade e a TENTATIVA:
// (e-mail + produto + valor), ficando com o melhor desfecho de cada uma.
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const q = async (s, p = []) => { try { return (await pool.query(s, p)).rows; } catch (e) { return [{ ERRO: e.message || e.code }]; } };
const t = (s) => console.log('\n' + '='.repeat(78) + '\n ' + s + '\n' + '='.repeat(78));
const p = (r) => r.forEach(x => console.log('  ' + Object.entries(x).map(([k, v]) => `${k}=${String(v).slice(0, 60)}`).join('  ')));

// Uma "tentativa" = pessoa + produto + valor. Fica com o melhor desfecho.
const TENT = `
    tent AS (
        SELECT lower(body->'customer'->>'email') em,
               COALESCE(body->'product'->>'name', body->>'productName','(sem nome)') produto,
               COALESCE(NULLIF(body->>'sale_amount','')::numeric,0) valor,
               bool_or(body->>'sale_status_enum_key'='approved') aprovou,
               min(created_at) quando,
               (array_agg(body->>'sale_status_detail' ORDER BY created_at DESC)
                FILTER (WHERE body->>'sale_status_enum_key' <> 'approved'))[1] motivo
          FROM postback_logs
         WHERE created_at > now()-interval '30 days'
           AND body->>'sale_status_enum' IS NOT NULL
           AND body->'customer'->>'email' IS NOT NULL
         GROUP BY 1,2,3
    )`;

(async () => {
    t('0) O DICIONARIO: o que cada status_enum significa de verdade (30d)');
    console.log('   Sem isso eu contaria reembolso como recusa de cartao.\n');
    p(await q(`
        SELECT body->>'sale_status_enum' enum,
               COALESCE(body->>'sale_status_enum_key','(sem key)') key,
               count(*)::int n,
               left(COALESCE(min(body->>'sale_status_detail'),'-'),46) exemplo_detalhe
          FROM postback_logs
         WHERE created_at > now()-interval '30 days' AND body->>'sale_status_enum' IS NOT NULL
         GROUP BY 1,2 ORDER BY 3 DESC`));

    t('1) APROVACAO POR TENTATIVA (30d) — a foto real, sem contar evento repetido');
    p(await q(`WITH ${TENT}
        SELECT count(*)::int tentativas,
               count(*) FILTER (WHERE aprovou)::int aprovadas,
               round(100.0*count(*) FILTER (WHERE aprovou)/greatest(count(*),1),1) pct_aprov,
               round(sum(valor) FILTER (WHERE aprovou),2) usd_aprovado,
               round(sum(valor) FILTER (WHERE NOT aprovou),2) usd_perdido
          FROM tent`));

    t('2) APROVACAO POR FAIXA DE PRECO — o preco derruba a aprovacao?');
    console.log('   Se cair muito acima de X, o preco esta empurrando recusa.\n');
    p(await q(`WITH ${TENT}
        SELECT CASE WHEN valor < 15 THEN '1. ate 15'
                    WHEN valor < 30 THEN '2. 15-30'
                    WHEN valor < 50 THEN '3. 30-50'
                    WHEN valor < 80 THEN '4. 50-80'
                    WHEN valor < 120 THEN '5. 80-120'
                    ELSE '6. 120+' END faixa,
               count(*)::int tentativas, count(*) FILTER (WHERE aprovou)::int aprov,
               round(100.0*count(*) FILTER (WHERE aprovou)/greatest(count(*),1),1) pct,
               round(sum(valor) FILTER (WHERE NOT aprovou),2) usd_perdido
          FROM tent WHERE valor > 0 GROUP BY 1 ORDER BY 1`));

    t('3) APROVACAO POR PRODUTO (30d) — onde a recusa se concentra');
    p(await q(`WITH ${TENT}
        SELECT left(produto,36) produto, count(*)::int tent,
               count(*) FILTER (WHERE aprovou)::int aprov,
               round(100.0*count(*) FILTER (WHERE aprovou)/greatest(count(*),1),1) pct,
               round(sum(valor) FILTER (WHERE NOT aprovou),2) usd_perdido
          FROM tent GROUP BY 1 HAVING count(*) >= 15 ORDER BY 5 DESC NULLS LAST LIMIT 15`));

    t('4) MOTIVO DA RECUSA — o que o gateway diz (30d)');
    p(await q(`WITH ${TENT}
        SELECT left(COALESCE(motivo,'(sem detalhe)'),50) motivo,
               count(*)::int n, round(sum(valor),2) usd
          FROM tent WHERE NOT aprovou GROUP BY 1 ORDER BY 2 DESC LIMIT 15`));

    t('5) QUEM E RECUSADO APROVA DEPOIS? (recusa final ou friccao?)');
    console.log('   Se muitos aprovam depois, a taxa real e melhor e o problema');
    console.log('   e friccao (2a tentativa), nao rejeicao do banco.\n');
    p(await q(`WITH ${TENT},
        r AS (SELECT em, min(quando) quando FROM tent WHERE NOT aprovou GROUP BY 1)
        SELECT count(*)::int pessoas_recusadas,
               count(*) FILTER (WHERE a.hit IS NOT NULL)::int aprovaram_depois,
               round(100.0*count(*) FILTER (WHERE a.hit IS NOT NULL)/greatest(count(*),1),1) pct
          FROM r LEFT JOIN LATERAL (
              SELECT 1 hit FROM postback_logs pl
               WHERE lower(pl.body->'customer'->>'email')=r.em
                 AND pl.body->>'sale_status_enum_key'='approved'
                 AND pl.created_at >= r.quando LIMIT 1
          ) a ON true`));

    t('6) FRONT x UPSELL x CREDITO — a recusa e igual em todo lugar?');
    p(await q(`WITH ${TENT}
        SELECT CASE WHEN produto ~* 'Spy App Credits|Gram Detect credits|Cr.ditos Gram|Console Boost' THEN '3. credito'
                    WHEN produto ~* 'upsell|up[0-9]|vault|premium|pro |vip' THEN '2. upsell'
                    ELSE '1. front' END grupo,
               count(*)::int tent, count(*) FILTER (WHERE aprovou)::int aprov,
               round(100.0*count(*) FILTER (WHERE aprovou)/greatest(count(*),1),1) pct,
               round(sum(valor) FILTER (WHERE NOT aprovou),2) usd_perdido
          FROM tent GROUP BY 1 ORDER BY 1`));

    await pool.end();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
