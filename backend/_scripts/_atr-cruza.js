'use strict';
// READ-ONLY. Cruza o que CHEGOU no postback com o que FICOU em transactions.
// transaction_id = 'PP_' || code do postback.
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const q = async (s, p = []) => { try { return (await pool.query(s, p)).rows; } catch (e) { return [{ ERRO: e.message || e.code }]; } };
const t = (s) => console.log('\n' + '='.repeat(78) + '\n ' + s + '\n' + '='.repeat(78));
const p = (r) => { if (!r.length) return console.log('   (vazio)'); if (r[0].ERRO) return console.log('   ERRO: ' + r[0].ERRO);
    r.forEach(x => console.log('   ' + Object.entries(x).map(([k, v]) => k + '=' + (v instanceof Date ? v.toISOString().slice(0,10) : String(v ?? '-'))).join('  '))); };

(async () => {
    t('0) achar o campo do codigo da venda no postback');
    p(await q(`
        SELECT body->>'code' code, body->>'sale_status_enum_key' st
          FROM postback_logs WHERE created_at > now()-interval '1 day' LIMIT 3`));

    t('1) CRUZAMENTO: utm_source que chegou  x  funnel_source que ficou');
    console.log('   So vendas DEPOIS do deploy da restauracao (30/ago 18:18).\n');
    p(await q(`
        WITH pb AS (
            SELECT DISTINCT ON (body->>'code')
                   'PP_' || (body->>'code') tid,
                   nullif(body->'metadata'->>'utm_source','') utm,
                   nullif(body->'metadata'->>'src','')       src
              FROM postback_logs
             WHERE body->>'sale_status_enum_key'='approved'
               AND created_at > '2026-08-30 21:18:00+00'
             ORDER BY body->>'code', created_at DESC
        )
        SELECT COALESCE(pb.utm,'(sem utm)') utm_chegou,
               CASE WHEN pb.src ~* '^PPA' THEN 'sim' ELSE 'nao' END eh_afiliado,
               COALESCE(t.funnel_source,'(sem tx)') fonte_gravada,
               count(*)::int n
          FROM pb LEFT JOIN transactions t ON t.transaction_id = pb.tid
         GROUP BY 1,2,3 HAVING count(*) > 2 ORDER BY 4 DESC LIMIT 25`));

    t('2) RESUMO: das vendas com utm proprio, quantas perderam a fonte?');
    p(await q(`
        WITH pb AS (
            SELECT DISTINCT ON (body->>'code')
                   'PP_' || (body->>'code') tid,
                   nullif(body->'metadata'->>'utm_source','') utm,
                   nullif(body->'metadata'->>'src','')       src
              FROM postback_logs
             WHERE body->>'sale_status_enum_key'='approved'
               AND created_at > '2026-08-30 21:18:00+00'
             ORDER BY body->>'code', created_at DESC
        )
        SELECT CASE WHEN pb.src ~* '^PPA' THEN 'venda de afiliado' ELSE 'trafego proprio' END tipo,
               count(*)::int total,
               count(*) FILTER (WHERE t.funnel_source='perfectpay')::int virou_generico,
               count(*) FILTER (WHERE t.transaction_id IS NULL)::int sem_transacao,
               round(100.0*count(*) FILTER (WHERE t.funnel_source='perfectpay')/greatest(count(*),1),1) pct_generico
          FROM pb LEFT JOIN transactions t ON t.transaction_id = pb.tid
         GROUP BY 1`));

    await pool.end();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
