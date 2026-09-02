'use strict';
/**
 * READ-ONLY. Onde some quem clica em "recarregar"?
 *
 * Duas perdas MUITO diferentes se escondem no mesmo número:
 *   (a) desistiu antes de digitar o cartão  -> problema de atrito/copy/preço
 *   (b) digitou o cartão e o banco recusou  -> problema de pagamento (retry,
 *       método alternativo, parcelamento), que copy nenhuma resolve
 *
 * O elo entre o console e a PerfectPay é o e-mail. Atenção: o funil manda o
 * e-mail "bumpado" (uma letra a mais) pra PerfectPay, por isso o casamento
 * tenta email_checkout ANTES do email real.
 */
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const q = async (s, p = []) => { try { return (await pool.query(s, p)).rows; } catch (e) { return [{ ERRO: e.message }]; } };
const t = (s) => console.log('\n' + '='.repeat(76) + '\n ' + s + '\n' + '='.repeat(76));
const p = (r) => r.forEach(x => console.log('  ' + Object.entries(x).map(([k, v]) => `${k}=${String(v).slice(0, 95)}`).join('  ')));

const RECARGA = `(COALESCE(body->'product'->>'name', body->>'productName','') ILIKE '%Spy App Credits%'
               OR COALESCE(body->'product'->>'name', body->>'productName','') ILIKE '%Gram Detect credits%'
               OR COALESCE(body->'product'->>'name', body->>'productName','') ILIKE '%Cr_ditos Gram%')`;

(async () => {
    t('1) RECARGA na PerfectPay: aprovado x recusado (30d)');
    p(await q(`
        SELECT CASE
                 WHEN body->>'sale_status_enum_key' = 'approved' THEN 'aprovado'
                 WHEN body->>'sale_status_detail' IS NULL THEN '(sem detalhe)'
                 ELSE 'recusado' END resultado,
               count(*)::int n
          FROM postback_logs
         WHERE created_at > now()-interval '30 days' AND ${RECARGA}
         GROUP BY 1 ORDER BY 2 DESC`));

    t('2) MOTIVO da recusa na recarga (30d)');
    p(await q(`
        SELECT left(COALESCE(body->>'sale_status_detail','(sem)'), 70) motivo, count(*)::int n
          FROM postback_logs
         WHERE created_at > now()-interval '30 days' AND ${RECARGA}
           AND COALESCE(body->>'sale_status_enum_key','') <> 'approved'
           AND body->>'sale_status_detail' IS NOT NULL
         GROUP BY 1 ORDER BY 2 DESC LIMIT 15`));

    t('3) A PERGUNTA CENTRAL: quem abriu o checkout e nao pagou, chegou a tentar?');
    p(await q(`
        WITH pp AS (
            SELECT lower(body->'customer'->>'email') email,
                   bool_or(body->>'sale_status_enum_key'='approved') aprovou,
                   bool_or(body->>'sale_status_enum_key'<>'approved'
                           AND body->>'sale_status_detail' IS NOT NULL) recusou
              FROM postback_logs
             WHERE created_at > now()-interval '60 days' AND ${RECARGA}
               AND body->'customer'->>'email' IS NOT NULL
             GROUP BY 1
        )
        SELECT CASE
                 WHEN pp.recusou THEN '2. tentou pagar e o cartao RECUSOU'
                 WHEN pp.aprovou THEN '3. acabou pagando (nao e perda)'
                 ELSE '1. NUNCA chegou na PerfectPay (desistiu antes)'
               END onde_sumiu,
               count(*)::int pessoas,
               round(sum(r.usd),2) usd
          FROM (
            SELECT lower(email) em, lower(COALESCE(email_checkout,email)) emc,
                   max(amount_cents)/100.0 usd
              FROM zapspy_recharges
             WHERE status='pending' AND created_at > now()-interval '45 days'
             GROUP BY 1,2
          ) r
          LEFT JOIN pp ON pp.email = r.emc OR pp.email = r.em
         GROUP BY 1 ORDER BY 1`));

    t('4) Taxa de recusa da recarga x do resto do negocio (30d)');
    p(await q(`
        SELECT CASE WHEN ${RECARGA} THEN 'recarga de creditos' ELSE 'resto (front/upsell)' END tipo,
               count(*) FILTER (WHERE body->>'sale_status_enum_key'='approved')::int aprovados,
               count(*) FILTER (WHERE COALESCE(body->>'sale_status_enum_key','')<>'approved'
                                  AND body->>'sale_status_detail' IS NOT NULL)::int recusados,
               round(100.0*count(*) FILTER (WHERE COALESCE(body->>'sale_status_enum_key','')<>'approved'
                                  AND body->>'sale_status_detail' IS NOT NULL)
                     / greatest(count(*) FILTER (WHERE body->>'sale_status_enum_key'='approved'
                                  OR (COALESCE(body->>'sale_status_enum_key','')<>'approved'
                                      AND body->>'sale_status_detail' IS NOT NULL)),1),1) pct_recusa
          FROM postback_logs WHERE created_at > now()-interval '30 days'
         GROUP BY 1 ORDER BY 1`));

    t('5) Recusado na recarga: alguem volta e aprova depois? (janela de 14d)');
    p(await q(`
        WITH rec AS (
            SELECT lower(body->'customer'->>'email') email, min(created_at) quando
              FROM postback_logs
             WHERE created_at > now()-interval '60 days' AND ${RECARGA}
               AND COALESCE(body->>'sale_status_enum_key','')<>'approved'
               AND body->>'sale_status_detail' IS NOT NULL
               AND body->'customer'->>'email' IS NOT NULL
             GROUP BY 1
        )
        SELECT count(*)::int recusados,
               count(*) FILTER (WHERE v.hit IS NOT NULL)::int voltaram,
               round(100.0*count(*) FILTER (WHERE v.hit IS NOT NULL)/greatest(count(*),1),1) pct
          FROM rec
          LEFT JOIN LATERAL (
              SELECT 1 hit FROM postback_logs pl
               WHERE lower(pl.body->'customer'->>'email')=rec.email
                 AND pl.body->>'sale_status_enum_key'='approved'
                 AND pl.created_at > rec.quando AND pl.created_at < rec.quando + interval '14 days'
               LIMIT 1
          ) v ON true`));

    await pool.end();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
