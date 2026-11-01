'use strict';
// READ-ONLY. So consultas leves (agregacao numa tabela por vez, sem cruzamento).
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const q = async (s, p = []) => { try { return (await pool.query(s, p)).rows; } catch (e) { return [{ ERRO: e.message || e.code }]; } };
const t = (s) => console.log('\n' + '='.repeat(78) + '\n ' + s + '\n' + '='.repeat(78));
const p = (r) => { if (!r.length) return console.log('   (vazio)'); if (r[0].ERRO) return console.log('   ERRO: ' + r[0].ERRO);
    r.forEach(x => console.log('   ' + Object.entries(x).map(([k, v]) => k + '=' + (v instanceof Date ? v.toISOString().slice(0,10) : String(v ?? '-'))).join('  '))); };
const EMAIL = `(funnel_source ILIKE '%email%' OR funnel_source ILIKE '%blast%' OR funnel_source ILIKE '%activecamp%' OR funnel_source ILIKE '%nudge%')`;

(async () => {
    t('1) RITMO DIARIO da venda por e-mail (14 dias)');
    console.log('   Referencia: agosto fez 895/31 = 28,9 vendas por dia.\n');
    p(await q(`
        SELECT (created_at AT TIME ZONE 'America/Sao_Paulo')::date dia,
               count(*)::int vendas_email,
               round(sum(coalesce(nullif(regexp_replace(value,'[^0-9.]','','g'),'')::numeric,0)))::int usd
          FROM transactions
         WHERE lower(status)='approved' AND created_at > now()-interval '14 days' AND ${EMAIL}
         GROUP BY 1 ORDER BY 1 DESC`));

    t('2) A ATRIBUICAO QUEBROU? fontes por dia (8 dias)');
    p(await q(`
        SELECT (created_at AT TIME ZONE 'America/Sao_Paulo')::date dia,
               count(*)::int total,
               count(*) FILTER (WHERE funnel_source='perfectpay')::int generico,
               round(100.0*count(*) FILTER (WHERE funnel_source='perfectpay')/greatest(count(*),1),1) pct_gen,
               count(*) FILTER (WHERE ${EMAIL})::int email,
               count(*) FILTER (WHERE funnel_source IN ('main','FB','fb','ig'))::int midia,
               count(*) FILTER (WHERE funnel_source LIKE 'PPA%' OR funnel_source='affiliate')::int afiliado
          FROM transactions
         WHERE lower(status)='approved' AND created_at > now()-interval '8 days'
         GROUP BY 1 ORDER BY 1 DESC`));

    t('3) VOLUME DE ENVIO por dia (14 dias) — parou de mandar?');
    p(await q(`
        SELECT (sent_at AT TIME ZONE 'America/Sao_Paulo')::date dia,
               count(*)::int enviados, count(DISTINCT lower(email))::int pessoas
          FROM email_dispatch_log WHERE status='sent' AND sent_at > now()-interval '14 days'
         GROUP BY 1 ORDER BY 1 DESC`));

    t('4) ENVIO mes a mes — o motor esfriou?');
    p(await q(`
        SELECT date_trunc('month', sent_at)::date mes, count(*)::int enviados
          FROM email_dispatch_log WHERE status='sent' GROUP BY 1 ORDER BY 1 DESC LIMIT 8`));

    t('5) QUE CATEGORIA de e-mail estamos mandando (7d)?');
    console.log('   Blast frio nao converte igual recuperacao. A mistura mudou?\n');
    p(await q(`
        SELECT COALESCE(category,'(sem)') categoria,
               count(*) FILTER (WHERE sent_at > now()-interval '7 days')::int ult_7d,
               count(*) FILTER (WHERE sent_at > now()-interval '37 days' AND sent_at <= now()-interval '30 days')::int mesmo_periodo_mes_passado
          FROM email_dispatch_log WHERE status='sent' AND sent_at > now()-interval '40 days'
         GROUP BY 1 ORDER BY 2 DESC LIMIT 15`));

    await pool.end();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
