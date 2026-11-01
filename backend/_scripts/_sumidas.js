'use strict';
// READ-ONLY. O webhook aprova mais do que a tabela transactions registra.
// Quais vendas somem, de que produto/afiliado, e esses compradores chegaram a
// existir no console? Se não chegaram, tem gente pagando e sem acesso.
const { Pool } = require('pg');
const TZ = 'America/Sao_Paulo';
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
async function q(sql, p = []) { try { return (await pool.query(sql, p)).rows; } catch (e) { return [{ ERRO: e.message.slice(0, 200) }]; } }
function show(t, rows) {
    console.log('\n=== ' + t + ' ===');
    if (!rows.length) return console.log('  (vazio)');
    if (rows[0].ERRO) return console.log('  ERRO: ' + rows[0].ERRO);
    for (const r of rows) console.log('  ' + Object.entries(r).map(([k, v]) => {
        if (v instanceof Date) v = v.toISOString().slice(0, 10);
        return `${k}=${v}`;
    }).join('  '));
}

const APROV = `body::jsonb->>'sale_status_enum' IN ('2','8','10')`;

(async () => {
    show('como o webhook casa com transactions (amostra)', await q(`
        SELECT body::jsonb->>'code' sale_code,
               body::jsonb->'customer'->>'email' email,
               EXISTS (SELECT 1 FROM transactions t
                        WHERE t.transaction_id = body::jsonb->>'code') achou_por_code
          FROM postback_logs
         WHERE content_type='perfectpay_webhook' AND ${APROV}
           AND created_at > now()-interval '2 days'
         LIMIT 5`));

    // As sumidas: aprovadas no webhook, sem linha em transactions.
    show('VENDAS SUMIDAS por produto (7d)', await q(`
        WITH w AS (
          SELECT DISTINCT ON (body::jsonb->>'code')
                 body::jsonb->>'code' sale,
                 coalesce(body::jsonb->'product'->>'name','(sem nome)') produto,
                 upper(coalesce(body::jsonb->'product'->>'code','')) pcode,
                 body::jsonb->'customer'->>'email' email
            FROM postback_logs
           WHERE content_type='perfectpay_webhook' AND ${APROV}
             AND created_at > now()-interval '7 days'
           ORDER BY body::jsonb->>'code', created_at
        )
        SELECT produto, pcode,
               count(*)::int total,
               count(*) FILTER (WHERE NOT EXISTS (
                   SELECT 1 FROM transactions t WHERE t.transaction_id = w.sale))::int sumidas
          FROM w GROUP BY 1,2 ORDER BY 4 DESC LIMIT 25`));

    show('VENDAS SUMIDAS por afiliado (7d)', await q(`
        WITH w AS (
          SELECT DISTINCT ON (body::jsonb->>'code')
                 body::jsonb->>'code' sale,
                 coalesce(body::jsonb->'affiliate'->>'code','(sem afiliado)') af
            FROM postback_logs
           WHERE content_type='perfectpay_webhook' AND ${APROV}
             AND created_at > now()-interval '7 days'
           ORDER BY body::jsonb->>'code', created_at
        )
        SELECT af afiliado, count(*)::int total,
               count(*) FILTER (WHERE NOT EXISTS (
                   SELECT 1 FROM transactions t WHERE t.transaction_id = w.sale))::int sumidas
          FROM w GROUP BY 1 ORDER BY 3 DESC LIMIT 20`));

    show('as sumidas viraram conta no console?', await q(`
        WITH w AS (
          SELECT DISTINCT ON (body::jsonb->>'code')
                 body::jsonb->>'code' sale,
                 lower(body::jsonb->'customer'->>'email') email
            FROM postback_logs
           WHERE content_type='perfectpay_webhook' AND ${APROV}
             AND created_at > now()-interval '7 days'
           ORDER BY body::jsonb->>'code', created_at
        ), s AS (
          SELECT * FROM w WHERE NOT EXISTS (
            SELECT 1 FROM transactions t WHERE t.transaction_id = w.sale)
        )
        SELECT count(*)::int sumidas,
               count(*) FILTER (WHERE EXISTS (
                   SELECT 1 FROM zapspy_users u WHERE lower(u.email)=s.email))::int tem_conta,
               count(*) FILTER (WHERE NOT EXISTS (
                   SELECT 1 FROM zapspy_users u WHERE lower(u.email)=s.email))::int sem_conta
          FROM s`));

    show('comparação: as REGISTRADAS viraram conta?', await q(`
        WITH w AS (
          SELECT DISTINCT ON (body::jsonb->>'code')
                 body::jsonb->>'code' sale,
                 lower(body::jsonb->'customer'->>'email') email
            FROM postback_logs
           WHERE content_type='perfectpay_webhook' AND ${APROV}
             AND created_at > now()-interval '7 days'
           ORDER BY body::jsonb->>'code', created_at
        ), s AS (
          SELECT * FROM w WHERE EXISTS (
            SELECT 1 FROM transactions t WHERE t.transaction_id = w.sale)
        )
        SELECT count(*)::int registradas,
               count(*) FILTER (WHERE EXISTS (
                   SELECT 1 FROM zapspy_users u WHERE lower(u.email)=s.email))::int tem_conta
          FROM s`));

    await pool.end();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
