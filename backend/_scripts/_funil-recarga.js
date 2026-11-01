'use strict';
// READ-ONLY. O funil da recarga, degrau a degrau: bate no paywall -> abre a
// tela de recarga -> cria a tentativa -> paga. Onde a gente perde?
// Janela curta: zapspy_recharges e postback_logs so tem dado desde 28/ago.
const { Pool } = require('pg');
const TZ = 'America/Sao_Paulo';
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const q = async (s, p = []) => { try { return (await pool.query(s, p)).rows; } catch (e) { return [{ ERRO: e.message || e.code }]; } };
const t = (s) => console.log('\n' + '='.repeat(76) + '\n ' + s + '\n' + '='.repeat(76));
const p = (r) => { if (!r.length) return console.log('   (vazio)'); if (r[0].ERRO) return console.log('   ERRO: ' + r[0].ERRO);
    r.forEach(x => console.log('   ' + Object.entries(x).map(([k, v]) => k + '=' + (v instanceof Date ? v.toISOString().slice(0,10) : String(v ?? '-'))).join('  '))); };

(async () => {
    t('1) O FUNIL DA RECARGA, degrau a degrau (7d, por PESSOA)');
    console.log('   Cada degrau e um subconjunto do anterior.\n');
    p(await q(`
        WITH pw AS (
            SELECT DISTINCT lower(email) em FROM zapspy_feature_usage
             WHERE feature='paywall_shown' AND created_at > now()-interval '7 days'
        ), ab AS (
            SELECT DISTINCT lower(email) em FROM zapspy_feature_usage
             WHERE feature='recharge_open' AND created_at > now()-interval '7 days'
        ), tent AS (
            SELECT DISTINCT lower(email) em FROM zapspy_recharges
             WHERE created_at > now()-interval '7 days'
        ), pago AS (
            SELECT DISTINCT lower(email) em FROM zapspy_recharges
             WHERE created_at > now()-interval '7 days' AND status='approved'
        )
        SELECT (SELECT count(*) FROM pw)::int "1_bateu_no_paywall",
               (SELECT count(*) FROM ab)::int "2_abriu_recarga",
               (SELECT count(*) FROM tent)::int "3_criou_tentativa",
               (SELECT count(*) FROM pago)::int "4_pagou"`));

    t('2) AS PERDAS entre os degraus');
    p(await q(`
        WITH ab AS (
            SELECT DISTINCT lower(email) em FROM zapspy_feature_usage
             WHERE feature='recharge_open' AND created_at > now()-interval '7 days'
        )
        SELECT count(*)::int abriu_recarga,
               count(*) FILTER (WHERE t.em IS NOT NULL)::int criou_tentativa,
               count(*) FILTER (WHERE t.em IS NULL)::int desistiu_antes_de_tentar,
               round(100.0*count(*) FILTER (WHERE t.em IS NULL)/greatest(count(*),1),1) pct_desistiu
          FROM ab LEFT JOIN LATERAL (
              SELECT 1 em FROM zapspy_recharges r
               WHERE lower(r.email)=ab.em AND r.created_at > now()-interval '7 days' LIMIT 1
          ) t ON true`));

    t('3) DAS TENTATIVAS que nao pagaram: chegaram ao cartao ou nem isso?');
    console.log('   sale_code preenchido = a PerfectPay chegou a criar a cobranca.');
    console.log('   Sem sale_code = a pessoa fechou antes de tentar pagar.\n');
    p(await q(`
        SELECT CASE WHEN status='approved' THEN '0. pagou'
                    WHEN sale_code IS NOT NULL AND sale_code <> '' THEN '1. chegou no cartao e NAO passou'
                    ELSE '2. nem chegou no cartao (largou antes)' END etapa,
               count(*)::int pessoas, round(sum(amount_cents)/100.0,0) usd
          FROM zapspy_recharges WHERE created_at > now()-interval '7 days'
         GROUP BY 1 ORDER BY 1`));

    t('4) O PACOTE escolhido muda a conversao? (preco importa?)');
    p(await q(`
        SELECT package_id pacote, round(avg(amount_cents)/100.0,2) preco_medio,
               count(*)::int tentativas,
               count(*) FILTER (WHERE status='approved')::int pagou,
               round(100.0*count(*) FILTER (WHERE status='approved')/greatest(count(*),1),1) pct
          FROM zapspy_recharges WHERE created_at > now()-interval '7 days'
         GROUP BY 1 ORDER BY 3 DESC LIMIT 10`));

    t('5) QUEM tem saldo parado — e ainda aparece?');
    console.log('   Saldo parado em quem sumiu = valor nao entregue, risco de disputa.\n');
    p(await q(`
        SELECT CASE WHEN last_seen_at IS NULL THEN 'nunca voltou'
                    WHEN last_seen_at > now()-interval '3 days' THEN '1. ativo (3d)'
                    WHEN last_seen_at > now()-interval '7 days' THEN '2. sumiu ha 3-7d'
                    ELSE '3. sumiu ha mais de 7d' END situacao,
               count(*)::int contas, sum(credits)::int creditos_parados
          FROM zapspy_users WHERE credits > 0 GROUP BY 1 ORDER BY 1`));

    t('6) O PAYWALL aparece demais? (bloqueios por pessoa, 7d)');
    p(await q(`
        SELECT CASE WHEN n = 1 THEN '1. viu 1 vez'
                    WHEN n <= 5 THEN '2. viu 2-5'
                    WHEN n <= 20 THEN '3. viu 6-20'
                    WHEN n <= 50 THEN '4. viu 21-50'
                    ELSE '5. viu mais de 50' END faixa,
               count(*)::int pessoas, sum(n)::int total_bloqueios
          FROM (SELECT lower(email) em, count(*) n FROM zapspy_feature_usage
                 WHERE feature='paywall_shown' AND created_at > now()-interval '7 days'
                 GROUP BY 1) x
         GROUP BY 1 ORDER BY 1`));

    t('7) BATEU no paywall e comprou? (a pressao esta convertendo?)');
    p(await q(`
        WITH pw AS (
            SELECT lower(email) em, count(*) n FROM zapspy_feature_usage
             WHERE feature='paywall_shown' AND created_at > now()-interval '7 days' GROUP BY 1
        )
        SELECT CASE WHEN pw.n <= 5 THEN '1. ate 5 bloqueios'
                    WHEN pw.n <= 20 THEN '2. 6-20'
                    WHEN pw.n <= 50 THEN '3. 21-50'
                    ELSE '4. mais de 50' END faixa,
               count(*)::int pessoas,
               count(*) FILTER (WHERE g.em IS NOT NULL)::int compraram,
               round(100.0*count(*) FILTER (WHERE g.em IS NOT NULL)/greatest(count(*),1),1) pct
          FROM pw LEFT JOIN LATERAL (
              SELECT 1 em FROM zapspy_recharges r
               WHERE lower(r.email)=pw.em AND r.status='approved'
                 AND r.created_at > now()-interval '7 days' LIMIT 1
          ) g ON true
         GROUP BY 1 ORDER BY 1`));

    await pool.end();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
