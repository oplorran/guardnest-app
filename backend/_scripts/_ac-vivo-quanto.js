'use strict';
// READ-ONLY. Descoberta: as campanhas do AC (Funnel Abandon / Sale Cancelled /
// Checkout Abandon) CONTINUAM vendendo — 9 aprovadas em 2/set — mas pararam de
// ser etiquetadas em transactions depois de 28/ago. Era o bug do filtro.
// Quanto elas valem HOJE, em dolar de verdade?
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const q = async (s, p = []) => { try { return (await pool.query(s, p)).rows; } catch (e) { return [{ ERRO: e.message || e.code }]; } };
const t = (s) => console.log('\n' + '='.repeat(78) + '\n ' + s + '\n' + '='.repeat(78));
const p = (r) => { if (!r.length) return console.log('   (vazio)'); if (r[0].ERRO) return console.log('   ERRO: ' + r[0].ERRO);
    r.forEach(x => console.log('   ' + Object.entries(x).map(([k, v]) => k + '=' + (v instanceof Date ? v.toISOString().slice(0,10) : String(v ?? '-'))).join('  '))); };
// So USD, pra nao repetir o erro de somar moeda local (ver PENDENCIAS).
const USD = `(body->>'currency_enum_key'='USD')`;
const VAL = `coalesce((body->>'sale_amount')::numeric,0)`;

(async () => {
    t('1) O QUE as campanhas do AC faturam HOJE (so USD, por dia)');
    p(await q(`
        SELECT (created_at AT TIME ZONE 'America/Sao_Paulo')::date dia,
               count(*)::int vendas, round(sum(${VAL}))::int usd
          FROM postback_logs
         WHERE body->'metadata'->>'utm_source'='ActiveCampaign'
           AND body->>'sale_status_enum_key'='approved' AND ${USD}
         GROUP BY 1 ORDER BY 1 DESC`));

    t('2) TODO o e-mail proprio, medido pelo postback (fonte que nao depende do bug)');
    console.log('   Assim eu enxergo AC + blasts juntos, sem passar por transactions.\n');
    p(await q(`
        SELECT (created_at AT TIME ZONE 'America/Sao_Paulo')::date dia,
               count(*)::int vendas, round(sum(${VAL}))::int usd
          FROM postback_logs
         WHERE body->>'sale_status_enum_key'='approved' AND ${USD}
           AND (body->'metadata'->>'utm_source' ILIKE '%email%'
                OR body->'metadata'->>'utm_source' ILIKE '%blast%'
                OR body->'metadata'->>'utm_source' = 'ActiveCampaign')
         GROUP BY 1 ORDER BY 1 DESC`));

    t('3) Quebra por origem, ultimos 5 dias (quem ainda vende)');
    p(await q(`
        SELECT COALESCE(body->'metadata'->>'utm_source','(sem)') origem,
               count(*)::int vendas, round(sum(${VAL}))::int usd
          FROM postback_logs
         WHERE body->>'sale_status_enum_key'='approved' AND ${USD}
           AND created_at > now()-interval '5 days'
           AND (body->'metadata'->>'utm_source' ILIKE '%email%'
                OR body->'metadata'->>'utm_source' ILIKE '%blast%'
                OR body->'metadata'->>'utm_source' = 'ActiveCampaign')
         GROUP BY 1 ORDER BY 3 DESC`));

    t('4) Quanto do e-mail some hoje por causa do bug do filtro?');
    p(await q(`
        SELECT count(*)::int vendas_ac, round(sum(${VAL}))::int usd_invisivel
          FROM postback_logs
         WHERE body->'metadata'->>'utm_source'='ActiveCampaign'
           AND body->>'sale_status_enum_key'='approved' AND ${USD}
           AND created_at > now()-interval '5 days'`));

    await pool.end();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
