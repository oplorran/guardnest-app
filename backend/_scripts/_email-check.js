'use strict';
// READ-ONLY. Duas incoerencias pra fechar antes de concluir:
//  (a) so 833 abridores em 90d, mas a checagem diaria mediu 11,7% de abertura
//      sobre 27k enviados. Um dos dois esta errado.
//  (b) abandono/recusa apareceram com 0 venda. Suspeito do MEU filtro, nao do motor.
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const q = async (s, p = []) => { try { return (await pool.query(s, p)).rows; } catch (e) { return [{ ERRO: e.message || e.code }]; } };
const t = (s) => console.log('\n' + '='.repeat(78) + '\n ' + s + '\n' + '='.repeat(78));
const p = (r) => { if (!r.length) return console.log('   (vazio)'); if (r[0].ERRO) return console.log('   ERRO: ' + r[0].ERRO);
    r.forEach(x => console.log('   ' + Object.entries(x).map(([k, v]) => k + '=' + (v instanceof Date ? v.toISOString().slice(0,10) : String(v ?? '-'))).join('  '))); };

(async () => {
    t('(a) resend_events por dia — estamos capturando os eventos mesmo?');
    p(await q(`
        SELECT (created_at AT TIME ZONE 'America/Sao_Paulo')::date dia,
               count(*) FILTER (WHERE event_type='email.sent')::int enviado,
               count(*) FILTER (WHERE event_type='email.delivered')::int entregue,
               count(*) FILTER (WHERE event_type='email.opened')::int aberto,
               count(*) FILTER (WHERE event_type='email.clicked')::int clique
          FROM resend_events WHERE created_at > now()-interval '10 days'
         GROUP BY 1 ORDER BY 1 DESC`));

    t('(a2) que tipos de evento existem no total');
    p(await q(`SELECT event_type, count(*)::int n, max(created_at) ultimo
                 FROM resend_events GROUP BY 1 ORDER BY 2 DESC`));

    t('(b) TODAS as fontes de venda dos ultimos 7 dias (sem filtro meu)');
    console.log('   Procurando de onde vem a venda do abandono/recusa.\n');
    p(await q(`
        SELECT COALESCE(NULLIF(funnel_source,''),'(vazio)') fonte, count(*)::int vendas,
               round(sum(coalesce(nullif(regexp_replace(value,'[^0-9.]','','g'),'')::numeric,0)))::int usd
          FROM transactions
         WHERE lower(status)='approved' AND created_at > now()-interval '7 days'
         GROUP BY 1 ORDER BY 2 DESC LIMIT 30`));

    t('(c) O e-mail de abandono leva link rastreado? (amostra de utm_content)');
    p(await q(`
        SELECT COALESCE(utm_source,'(nulo)') utm_source, count(*)::int n
          FROM transactions WHERE created_at > now()-interval '7 days' AND lower(status)='approved'
         GROUP BY 1 ORDER BY 2 DESC LIMIT 15`));

    await pool.end();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
