'use strict';
// READ-ONLY. Contexto que falta antes de bater o martelo no chargeback:
//   - desde quando existe dado (o Railway levou o historico antigo)
//   - quanto e alerta Ethoca (pre-chargeback, ainda da pra reembolsar antes)
//   - o chargeback e de venda recente ou de venda velha (chargeback atrasa 30-90d)
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const q = async (s, p = []) => { try { return (await pool.query(s, p)).rows; } catch (e) { return [{ ERRO: e.message || e.code }]; } };
const t = (s) => console.log('\n' + '='.repeat(78) + '\n ' + s + '\n' + '='.repeat(78));
const p = (r) => r.forEach(x => console.log('  ' + Object.entries(x).map(([k, v]) => `${k}=${String(v).slice(0, 58)}`).join('  ')));

(async () => {
    t('1) JANELA DE DADO: desde quando temos postback?');
    p(await q(`SELECT min(created_at)::date desde, max(created_at)::date ate, count(*)::int n
                 FROM postback_logs`));

    t('2) ALERTA ETHOCA x CHARGEBACK CONSUMADO');
    console.log('   Ethoca e aviso de disputa: da pra reembolsar antes de virar');
    console.log('   chargeback e nao contar no indice da bandeira.\n');
    p(await q(`
        SELECT COALESCE(body->>'sale_status_detail','(sem detalhe)') detalhe, count(*)::int n
          FROM postback_logs
         WHERE body->>'sale_status_enum_key'='charged_back'
         GROUP BY 1 ORDER BY 2 DESC`));

    t('3) O CHARGEBACK E DE VENDA RECENTE OU VELHA? (data_created da venda)');
    p(await q(`
        SELECT CASE WHEN d IS NULL THEN 'sem data da venda'
                    WHEN d > now()-interval '30 days' THEN '1. venda de ate 30d'
                    WHEN d > now()-interval '60 days' THEN '2. venda de 30-60d'
                    WHEN d > now()-interval '120 days' THEN '3. venda de 60-120d'
                    ELSE '4. venda com mais de 120d' END idade, count(*)::int n
          FROM (SELECT NULLIF(body->>'date_created','')::timestamptz d
                  FROM postback_logs WHERE body->>'sale_status_enum_key'='charged_back') x
         GROUP BY 1 ORDER BY 1`));

    t('4) A TABELA transactions tem historico mais longo?');
    p(await q(`SELECT min(created_at)::date desde, max(created_at)::date ate, count(*)::int n
                 FROM transactions`));

    t('5) transactions: status disponiveis (outra fonte pro mesmo indice)');
    p(await q(`SELECT status, count(*)::int n, min(created_at)::date desde
                 FROM transactions GROUP BY 1 ORDER BY 2 DESC LIMIT 12`));

    t('6) INDICE MENSAL pela transactions (se houver historico)');
    p(await q(`
        SELECT date_trunc('month', created_at)::date mes,
               count(*) FILTER (WHERE status='approved')::int aprov,
               count(*) FILTER (WHERE status='chargeback')::int cb,
               round(100.0*count(*) FILTER (WHERE status='chargeback')
                     /greatest(count(*) FILTER (WHERE status='approved'),1),1) pct
          FROM transactions GROUP BY 1 ORDER BY 1 DESC LIMIT 8`));

    await pool.end();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
