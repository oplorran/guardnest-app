'use strict';
// READ-ONLY. O balde "AC avulso" (utm_source=ActiveCampaign) fazia US$659/dia e
// zerou. Nao e v3, nem v4, nem insta. utm_source=ActiveCampaign e a assinatura do
// rastreio de link nativo do AC -> campanha feita DENTRO do AC. Qual?
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const q = async (s, p = []) => { try { return (await pool.query(s, p)).rows; } catch (e) { return [{ ERRO: e.message || e.code }]; } };
const t = (s) => console.log('\n' + '='.repeat(78) + '\n ' + s + '\n' + '='.repeat(78));
const p = (r) => { if (!r.length) return console.log('   (vazio)'); if (r[0].ERRO) return console.log('   ERRO: ' + r[0].ERRO);
    r.forEach(x => console.log('   ' + Object.entries(x).map(([k, v]) => k + '=' + (v instanceof Date ? v.toISOString().slice(0,10) : String(v ?? '-'))).join('  '))); };

(async () => {
    t('1) QUAL campanha? utm_campaign que acompanha utm_source=ActiveCampaign');
    p(await q(`
        SELECT COALESCE(nullif(body->'metadata'->>'utm_campaign',''),'(sem)') campanha,
               COALESCE(nullif(body->'metadata'->>'utm_medium',''),'(sem)')   medium,
               count(*)::int n, min(created_at)::date desde, max(created_at)::date ate
          FROM postback_logs
         WHERE body->'metadata'->>'utm_source' = 'ActiveCampaign'
         GROUP BY 1,2 ORDER BY 3 DESC LIMIT 20`));

    t('2) QUANDO parou? por dia');
    p(await q(`
        SELECT (created_at AT TIME ZONE 'America/Sao_Paulo')::date dia, count(*)::int postbacks,
               count(*) FILTER (WHERE body->>'sale_status_enum_key'='approved')::int aprovadas
          FROM postback_logs
         WHERE body->'metadata'->>'utm_source' = 'ActiveCampaign'
           AND created_at > now()-interval '18 days'
         GROUP BY 1 ORDER BY 1 DESC`));

    t('3) O mesmo, pelo lado da venda (transactions guarda historico maior)');
    p(await q(`
        SELECT (created_at AT TIME ZONE 'America/Sao_Paulo')::date dia, count(*)::int vendas,
               round(sum(coalesce(nullif(regexp_replace(value,'[^0-9.]','','g'),'')::numeric,0)))::int usd
          FROM transactions
         WHERE lower(status)='approved' AND funnel_source ILIKE '%activecamp%'
           AND created_at > now()-interval '25 days'
         GROUP BY 1 ORDER BY 1 DESC`));

    t('4) QUE PRODUTO essas vendas eram? (diz de que funil vinha)');
    p(await q(`
        SELECT product, count(*)::int vendas,
               round(sum(coalesce(nullif(regexp_replace(value,'[^0-9.]','','g'),'')::numeric,0)))::int usd
          FROM transactions
         WHERE lower(status)='approved' AND funnel_source ILIKE '%activecamp%'
           AND created_at > now()-interval '25 days'
         GROUP BY 1 ORDER BY 2 DESC LIMIT 15`));

    t('5) O dispatch_log guarda historico de antes da migracao?');
    p(await q(`
        SELECT min(sent_at) primeiro_registro, max(sent_at) ultimo, count(*)::int total
          FROM email_dispatch_log WHERE status='sent'`));

    await pool.end();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
