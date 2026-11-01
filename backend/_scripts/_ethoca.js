'use strict';
// READ-ONLY. O alerta Ethoca e aviso PRE-disputa: reembolsando dentro da janela,
// o caso nao vira chargeback e nao conta no indice da bandeira. Hoje o codigo
// trata o alerta como chargeback consumado (a palavra "ethoca" nao existe no
// backend). Antes de propor mudanca, preciso saber:
//   1) o alerta chega ANTES ou DEPOIS do chargeback de verdade?
//   2) a PerfectPay ja reembolsa sozinha nesses casos?
//   3) quanto tempo passa entre a venda e o alerta (tamanho da janela)?
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const q = async (s, p = []) => { try { return (await pool.query(s, p)).rows; } catch (e) { return [{ ERRO: e.message || e.code }]; } };
const t = (s) => console.log('\n' + '='.repeat(78) + '\n ' + s + '\n' + '='.repeat(78));
const p = (r) => r.forEach(x => console.log('  ' + Object.entries(x).map(([k, v]) => `${k}=${String(v).slice(0, 58)}`).join('  ')));

// Chave da venda na PerfectPay.
const COD = `COALESCE(body->>'code', body->>'transactionCode', body->>'original_code')`;

(async () => {
    t('1) QUAL CAMPO identifica a venda? (preciso de chave estavel)');
    p(await q(`
        SELECT count(*)::int n,
               count(body->>'code')::int tem_code,
               count(body->>'transactionCode')::int tem_transactionCode,
               count(body->>'original_code')::int tem_original_code
          FROM postback_logs WHERE created_at > now()-interval '7 days'`));

    t('2) A LINHA DO TEMPO de uma venda que levou alerta Ethoca');
    console.log('   Cada linha e um postback da MESMA venda, em ordem.\n');
    const ex = await q(`
        SELECT ${COD} cod FROM postback_logs
         WHERE body->>'sale_status_detail'='charged_back - ethoca' AND ${COD} IS NOT NULL
         GROUP BY 1 ORDER BY count(*) DESC LIMIT 3`);
    for (const e of ex) {
        if (e.ERRO) { p([e]); break; }
        console.log('   --- venda ' + e.cod + ' ---');
        p(await q(`
            SELECT created_at::timestamp(0) quando,
                   body->>'sale_status_enum' enum,
                   COALESCE(body->>'sale_status_enum_key','-') key,
                   left(COALESCE(body->>'sale_status_detail','-'),34) detalhe,
                   COALESCE(body->>'sale_amount','-') valor
              FROM postback_logs WHERE ${COD}=$1 ORDER BY created_at`, [e.cod]));
    }

    t('3) DESFECHO das vendas com alerta Ethoca');
    console.log('   Se muitas viram charged_back "puro" depois, o alerta estava');
    console.log('   avisando com antecedencia e nos perdemos a janela.\n');
    p(await q(`
        WITH eth AS (
            SELECT ${COD} cod, min(created_at) alerta
              FROM postback_logs
             WHERE body->>'sale_status_detail'='charged_back - ethoca' AND ${COD} IS NOT NULL
             GROUP BY 1
        )
        SELECT CASE
            WHEN EXISTS (SELECT 1 FROM postback_logs x WHERE ${COD.replace(/body/g, 'x.body')}=e.cod
                          AND x.body->>'sale_status_enum_key'='refunded' AND x.created_at > e.alerta)
              THEN '1. reembolsada DEPOIS do alerta (alguem agiu)'
            WHEN EXISTS (SELECT 1 FROM postback_logs x WHERE ${COD.replace(/body/g, 'x.body')}=e.cod
                          AND x.body->>'sale_status_detail'='charged_back' AND x.created_at > e.alerta)
              THEN '2. virou chargeback DEPOIS do alerta (janela perdida)'
            ELSE '3. so o alerta, sem desfecho registrado ainda' END desfecho,
               count(*)::int vendas FROM eth e GROUP BY 1 ORDER BY 1`));

    t('4) JANELA: quanto tempo entre a VENDA e o alerta Ethoca?');
    console.log('   E o prazo que teriamos pra reembolsar antes de virar disputa.\n');
    p(await q(`
        SELECT CASE WHEN h IS NULL THEN 'sem data da venda'
                    WHEN h < 24 THEN '1. menos de 1 dia'
                    WHEN h < 72 THEN '2. 1-3 dias'
                    WHEN h < 168 THEN '3. 3-7 dias'
                    WHEN h < 720 THEN '4. 7-30 dias'
                    ELSE '5. mais de 30 dias' END janela, count(*)::int n
          FROM (
            SELECT extract(epoch FROM (created_at - NULLIF(body->>'date_created','')::timestamptz))/3600 h
              FROM postback_logs WHERE body->>'sale_status_detail'='charged_back - ethoca'
          ) x GROUP BY 1 ORDER BY 1`));

    t('5) ETHOCA x CHARGEBACK PURO — mesma venda aparece nos dois?');
    p(await q(`
        WITH v AS (
            SELECT ${COD} cod,
                   bool_or(body->>'sale_status_detail'='charged_back - ethoca') eth,
                   bool_or(body->>'sale_status_detail'='charged_back') puro
              FROM postback_logs WHERE ${COD} IS NOT NULL
               AND body->>'sale_status_enum_key'='charged_back'
             GROUP BY 1
        )
        SELECT CASE WHEN eth AND puro THEN 'aparece nos DOIS (alerta virou disputa)'
                    WHEN eth THEN 'so alerta Ethoca'
                    ELSE 'so chargeback puro' END tipo, count(*)::int vendas
          FROM v GROUP BY 1 ORDER BY 2 DESC`));

    t('6) COMO o alerta esta sendo gravado hoje em refund_requests');
    p(await q(`
        SELECT request_type tipo, status, count(*)::int n, min(created_at)::date desde
          FROM refund_requests WHERE created_at > now()-interval '10 days'
         GROUP BY 1,2 ORDER BY 3 DESC LIMIT 10`));

    await pool.end();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
