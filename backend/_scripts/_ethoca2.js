'use strict';
// READ-ONLY. Os 202 alertas Ethoca chegaram em segundos consecutivos. Lote
// historico (janela ja perdida) ou fluxo novo que da pra aproveitar?
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const q = async (s, p = []) => { try { return (await pool.query(s, p)).rows; } catch (e) { return [{ ERRO: e.message || e.code }]; } };
const t = (s) => console.log('\n' + '='.repeat(78) + '\n ' + s + '\n' + '='.repeat(78));
const p = (r) => r.forEach(x => console.log('  ' + Object.entries(x).map(([k, v]) => `${k}=${String(v).slice(0, 58)}`).join('  ')));

(async () => {
    t('1) QUANDO chegaram os alertas Ethoca? (lote unico ou pingando?)');
    p(await q(`
        SELECT date_trunc('hour', created_at)::timestamp(0) hora, count(*)::int n,
               min(created_at)::time(0) primeiro, max(created_at)::time(0) ultimo
          FROM postback_logs WHERE body->>'sale_status_detail'='charged_back - ethoca'
         GROUP BY 1 ORDER BY 1`));

    t('2) E os chargebacks PUROS, chegam quando?');
    p(await q(`
        SELECT date_trunc('hour', created_at)::timestamp(0) hora, count(*)::int n
          FROM postback_logs WHERE body->>'sale_status_detail'='charged_back'
         GROUP BY 1 ORDER BY 1`));

    t('3) refund_requests: qual e o schema de verdade?');
    const c = await q(`SELECT column_name, data_type FROM information_schema.columns
                        WHERE table_name='refund_requests' ORDER BY ordinal_position`);
    console.log('  ' + c.map(x => x.column_name).join(', '));

    t('4) A tabela transactions distingue ethoca? (6 meses de historico)');
    const c2 = await q(`SELECT column_name FROM information_schema.columns
                         WHERE table_name='transactions' ORDER BY ordinal_position`);
    console.log('  ' + c2.map(x => x.column_name).join(', '));

    t('5) CHARGEBACK por mes em transactions — com valor, pra dimensionar');
    p(await q(`
        SELECT date_trunc('month', created_at)::date mes,
               count(*) FILTER (WHERE status='approved')::int aprov,
               count(*) FILTER (WHERE status='chargeback')::int cb,
               round(100.0*count(*) FILTER (WHERE status='chargeback')
                     /greatest(count(*) FILTER (WHERE status='approved'),1),1) pct,
               round(sum(amount) FILTER (WHERE status='chargeback')::numeric,2) usd_cb
          FROM transactions GROUP BY 1 ORDER BY 1 DESC LIMIT 8`));

    t('6) O chargeback esta concentrado em qual funil/idioma?');
    p(await q(`
        SELECT COALESCE(NULLIF(funnel_language,''),'(nulo)') idioma,
               count(*) FILTER (WHERE status='approved')::int aprov,
               count(*) FILTER (WHERE status='chargeback')::int cb,
               round(100.0*count(*) FILTER (WHERE status='chargeback')
                     /greatest(count(*) FILTER (WHERE status='approved'),1),1) pct
          FROM transactions WHERE created_at > now()-interval '90 days'
         GROUP BY 1 HAVING count(*) FILTER (WHERE status='approved') > 50
         ORDER BY 4 DESC LIMIT 12`));

    await pool.end();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
