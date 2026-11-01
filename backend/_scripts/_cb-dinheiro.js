'use strict';
// READ-ONLY. Quanto custa o chargeback, em dinheiro, nos 6 meses que sobraram.
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const q = async (s, p = []) => { try { return (await pool.query(s, p)).rows; } catch (e) { return [{ ERRO: e.message || e.code }]; } };
const t = (s) => console.log('\n' + '='.repeat(78) + '\n ' + s + '\n' + '='.repeat(78));
const p = (r) => r.forEach(x => console.log('  ' + Object.entries(x).map(([k, v]) => `${k}=${String(v).slice(0, 58)}`).join('  ')));

(async () => {
    t('1) CHARGEBACK por mes, com dinheiro');
    p(await q(`
        SELECT date_trunc('month', created_at)::date mes,
               count(*) FILTER (WHERE status='approved')::int aprov,
               count(*) FILTER (WHERE status='chargeback')::int cb,
               round(100.0*count(*) FILTER (WHERE status='chargeback')
                     /greatest(count(*) FILTER (WHERE status='approved'),1),1) pct,
               round(sum(NULLIF(value,'')::numeric) FILTER (WHERE status='chargeback'),2) usd_cb,
               round(sum(NULLIF(value,'')::numeric) FILTER (WHERE status='approved'),2) usd_aprov
          FROM transactions
         WHERE value ~ '^[0-9.]+$'
         GROUP BY 1 ORDER BY 1 DESC LIMIT 8`));

    t('2) TOTAL de 6 meses');
    p(await q(`
        SELECT count(*) FILTER (WHERE status='chargeback')::int chargebacks,
               round(sum(NULLIF(value,'')::numeric) FILTER (WHERE status='chargeback'),2) usd_perdido,
               count(*) FILTER (WHERE status='refunded')::int reembolsos,
               round(sum(NULLIF(value,'')::numeric) FILTER (WHERE status='refunded'),2) usd_reembolso
          FROM transactions WHERE value ~ '^[0-9.]+$'`));

    t('3) REEMBOLSO x CHARGEBACK — a proporcao conta a historia');
    console.log('   Num negocio saudavel o reembolso e MUITO maior que o chargeback:');
    console.log('   quem quer dinheiro de volta pede pra loja. Se o chargeback domina,');
    console.log('   e sinal de que o cliente nao acha (ou nao confia) o caminho da loja.\n');
    p(await q(`
        SELECT date_trunc('month', created_at)::date mes,
               count(*) FILTER (WHERE status='refunded')::int reembolso,
               count(*) FILTER (WHERE status='chargeback')::int chargeback,
               round(1.0*count(*) FILTER (WHERE status='chargeback')
                     /greatest(count(*) FILTER (WHERE status='refunded'),1),1) razao_cb_por_reemb
          FROM transactions GROUP BY 1 ORDER BY 1 DESC LIMIT 8`));

    t('4) Chargeback por produto (90d) — confirma a concentracao no upsell?');
    p(await q(`
        SELECT left(COALESCE(product,'(sem nome)'),36) produto,
               count(*) FILTER (WHERE status='approved')::int aprov,
               count(*) FILTER (WHERE status='chargeback')::int cb,
               round(100.0*count(*) FILTER (WHERE status='chargeback')
                     /greatest(count(*) FILTER (WHERE status='approved'),1),1) pct
          FROM transactions WHERE created_at > now()-interval '90 days'
         GROUP BY 1 HAVING count(*) FILTER (WHERE status='approved') > 40
         ORDER BY 4 DESC LIMIT 14`));

    await pool.end();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
