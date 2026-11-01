'use strict';
// READ-ONLY. transactions parou de receber venda de credito em 30/ago, mas os
// postbacks continuam chegando e o console continua creditando. Onde esta o
// dado certo? Isso decide qual fonte usar pra medir credito daqui pra frente.
const { Pool } = require('pg');
const TZ = 'America/Sao_Paulo';
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const q = async (s, p = []) => { try { return (await pool.query(s, p)).rows; } catch (e) { return [{ ERRO: e.message || e.code }]; } };
const t = (s) => console.log('\n' + '='.repeat(78) + '\n ' + s + '\n' + '='.repeat(78));
const p = (r) => { if (!r.length) return console.log('   (vazio)'); if (r[0].ERRO) return console.log('   ERRO: ' + r[0].ERRO);
    r.forEach(x => console.log('   ' + Object.entries(x).map(([k, v]) => k + '=' + (v instanceof Date ? v.toISOString().slice(0,10) : String(v ?? '-'))).join('  '))); };
const D = (c) => `(${c} AT TIME ZONE '${TZ}')::date`;
const CRED = `product ~* 'Spy App Credits|Gram Detect credits|Cr.ditos Gram|Console Boost|^CU[0-9]'`;

(async () => {
    t('1) Ultimo dia em que transactions registrou venda de CREDITO');
    p(await q(`
        SELECT ${D('created_at')} dia, count(*)::int n, count(*) FILTER (WHERE lower(status)='approved')::int aprov
          FROM transactions WHERE ${CRED} AND created_at > now()-interval '20 days'
         GROUP BY 1 ORDER BY 1 DESC LIMIT 20`));

    t('2) E a venda NAO-credito, continua entrando? (pra saber se e so o credito)');
    p(await q(`
        SELECT ${D('created_at')} dia, count(*)::int n
          FROM transactions WHERE NOT (${CRED}) AND created_at > now()-interval '9 days'
         GROUP BY 1 ORDER BY 1 DESC`));

    t('3) O POSTBACK de credito continua chegando? (fonte crua)');
    p(await q(`
        SELECT ${D('created_at')} dia,
               count(*)::int postbacks,
               count(*) FILTER (WHERE body->>'sale_status_enum_key'='approved')::int aprovados
          FROM postback_logs
         WHERE created_at > now()-interval '9 days'
           AND COALESCE(body->'product'->>'name', body->>'productName','') ~* 'Spy App Credits|Gram Detect credits|Console Boost|^CU[0-9]'
         GROUP BY 1 ORDER BY 1 DESC`));

    t('4) zapspy_recharges — a fonte do console, por dia');
    p(await q(`
        SELECT ${D('created_at')} dia, count(*)::int total,
               count(*) FILTER (WHERE status='approved')::int aprovadas,
               round(sum(amount_cents) FILTER (WHERE status='approved')/100.0,0) usd
          FROM zapspy_recharges WHERE created_at > now()-interval '9 days'
         GROUP BY 1 ORDER BY 1 DESC`));

    t('5) CREDITO DADO no ledger, por motivo (quem esta creditando)');
    p(await q(`
        SELECT reason motivo, count(*)::int n, sum(delta)::int creditos,
               max(${D('created_at')}) ultimo
          FROM zapspy_credit_ledger
         WHERE delta > 0 AND created_at > now()-interval '9 days'
         GROUP BY 1 ORDER BY 2 DESC LIMIT 12`));

    t('6) A ESTEIRA DO CREDITO pela fonte crua (postback, 5d de dado)');
    console.log('   front de credito -> CU1. Com cloaking, quase todos deveriam tentar.\n');
    p(await q(`
        WITH ev AS (
            SELECT lower(body->'customer'->>'email') em,
                   COALESCE(body->'product'->>'name', body->>'productName','') prod,
                   body->>'sale_status_enum_key' key, created_at
              FROM postback_logs
             WHERE created_at > now()-interval '9 days' AND body->'customer'->>'email' IS NOT NULL
        ), f AS (
            SELECT DISTINCT em, min(created_at) quando FROM ev
             WHERE prod ~* 'Spy App Credits|Gram Detect credits' AND key='approved'
             GROUP BY 1
        )
        SELECT count(*)::int comprou_front_credito,
               count(*) FILTER (WHERE c.tentou)::int tentou_cu,
               count(*) FILTER (WHERE c.aprovou)::int aprovou_cu,
               round(100.0*count(*) FILTER (WHERE c.tentou)/greatest(count(*),1),1) pct_tentou
          FROM f LEFT JOIN LATERAL (
              SELECT bool_or(true) tentou, bool_or(key='approved') aprovou
                FROM ev x WHERE x.em=f.em AND x.prod ~* 'Console Boost|^CU[0-9]' AND x.created_at >= f.quando
          ) c ON true`));

    await pool.end();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
