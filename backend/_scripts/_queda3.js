'use strict';
// READ-ONLY. Pergunta central: a queda é real ou estamos registrando menos?
// O histórico antigo veio de reimportação da PerfectPay (sem fbc/fbp); o novo é
// capturado ao vivo. Se o webhook aprovar mais do que a tabela transactions
// registra, a "queda" é medição, não mercado.
const { Pool } = require('pg');
const TZ = 'America/Sao_Paulo';
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const CORTE = `'2026-08-28 22:00'::timestamptz`;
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
(async () => {
    // A prova: webhook aprovado (fonte da PerfectPay) x linha na transactions.
    show('WEBHOOK aprovado x TRANSACTIONS aprovada, por dia', await q(`
        WITH w AS (
          SELECT DISTINCT body::jsonb->>'code' sale,
                 (min(created_at) OVER (PARTITION BY body::jsonb->>'code') AT TIME ZONE '${TZ}')::date dia
            FROM postback_logs
           WHERE content_type='perfectpay_webhook'
             AND body::jsonb->>'sale_status_enum' IN ('2','8','10')
             AND created_at > now()-interval '10 days'
        ), t AS (
          SELECT (created_at AT TIME ZONE '${TZ}')::date dia, count(*)::int n
            FROM transactions WHERE lower(status)='approved'
             AND created_at > now()-interval '10 days' GROUP BY 1
        )
        SELECT coalesce(w.dia, t.dia) dia,
               count(w.sale)::int webhook_aprovado,
               max(t.n) transactions_aprovada
          FROM w FULL JOIN t ON t.dia = w.dia
         GROUP BY 1 ORDER BY 1 DESC`));

    show('APROVADAS por idioma — 5d antes vs 5d depois do corte', await q(`
        SELECT coalesce(funnel_language,'(vazio)') idioma,
               count(*) FILTER (WHERE created_at < ${CORTE})::int antes,
               count(*) FILTER (WHERE created_at >= ${CORTE})::int depois
          FROM transactions WHERE lower(status)='approved'
           AND created_at >= ${CORTE} - interval '5 days'
         GROUP BY 1 ORDER BY 2 DESC`));

    show('APROVADAS por origem — 5d antes vs 5d depois', await q(`
        SELECT coalesce(funnel_source,'(vazio)') origem,
               count(*) FILTER (WHERE created_at < ${CORTE})::int antes,
               count(*) FILTER (WHERE created_at >= ${CORTE})::int depois
          FROM transactions WHERE lower(status)='approved'
           AND created_at >= ${CORTE} - interval '5 days'
         GROUP BY 1 ORDER BY 2 DESC LIMIT 20`));

    show('APROVADAS por produto — 5d antes vs 5d depois', await q(`
        SELECT coalesce(product,'(vazio)') produto,
               count(*) FILTER (WHERE created_at < ${CORTE})::int antes,
               count(*) FILTER (WHERE created_at >= ${CORTE})::int depois
          FROM transactions WHERE lower(status)='approved'
           AND created_at >= ${CORTE} - interval '5 days'
         GROUP BY 1 ORDER BY 2 DESC LIMIT 20`));

    await pool.end();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
