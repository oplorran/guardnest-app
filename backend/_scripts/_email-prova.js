'use strict';
// READ-ONLY. Versao leve: em vez de LATERAL por pessoa (que travou), uso
// semi-join com conjuntos materializados. Pergunta: quem recebeu e-mail nosso
// comprou depois? Independe da atribuicao estar certa.
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const q = async (s, p = []) => { try { return (await pool.query(s, p)).rows; } catch (e) { return [{ ERRO: e.message || e.code }]; } };
const t = (s) => console.log('\n' + '='.repeat(78) + '\n ' + s + '\n' + '='.repeat(78));
const p = (r) => { if (!r.length) return console.log('   (vazio)'); if (r[0].ERRO) return console.log('   ERRO: ' + r[0].ERRO);
    r.forEach(x => console.log('   ' + Object.entries(x).map(([k, v]) => k + '=' + (v instanceof Date ? v.toISOString().slice(0,10) : String(v ?? '-'))).join('  '))); };

(async () => {
    t('1) O E-MAIL AINDA VENDE? (7d, sem depender de atribuicao)');
    console.log('   Quem recebeu e-mail e comprou DEPOIS do envio. Inclui crédito,');
    console.log('   que hoje nem entra em transactions.\n');
    p(await q(`
        WITH env AS (
            SELECT lower(email) em, min(sent_at) quando
              FROM email_dispatch_log
             WHERE status='sent' AND sent_at > now()-interval '7 days'
             GROUP BY 1
        ), compra_funil AS (
            SELECT DISTINCT lower(email) em, created_at
              FROM transactions
             WHERE lower(status)='approved' AND created_at > now()-interval '7 days'
        ), compra_cred AS (
            SELECT DISTINCT lower(body->'customer'->>'email') em, created_at
              FROM postback_logs
             WHERE body->>'sale_status_enum_key'='approved' AND created_at > now()-interval '7 days'
               AND body->'customer'->>'email' IS NOT NULL
        )
        SELECT count(*)::int receberam,
               count(*) FILTER (WHERE EXISTS (SELECT 1 FROM compra_funil c WHERE c.em=env.em AND c.created_at>=env.quando))::int comprou_funil,
               count(*) FILTER (WHERE EXISTS (SELECT 1 FROM compra_cred c WHERE c.em=env.em AND c.created_at>=env.quando))::int comprou_credito
          FROM env`));

    t('2) RECARGA veio de e-mail? (quem recarregou tinha recebido antes)');
    p(await q(`
        WITH rec AS (
            SELECT lower(email) em, min(created_at) quando
              FROM zapspy_recharges WHERE status='approved' AND created_at > now()-interval '7 days'
             GROUP BY 1
        ), env AS (
            SELECT DISTINCT lower(email) em FROM email_dispatch_log
             WHERE status='sent' AND sent_at > now()-interval '21 days'
        )
        SELECT count(*)::int recarregaram,
               count(*) FILTER (WHERE EXISTS (SELECT 1 FROM env e WHERE e.em=rec.em))::int tinham_recebido_email,
               round(100.0*count(*) FILTER (WHERE EXISTS (SELECT 1 FROM env e WHERE e.em=rec.em))/greatest(count(*),1),1) pct
          FROM rec`));

    t('3) VOLUME DE ENVIO mes a mes — a gente parou de mandar?');
    p(await q(`
        SELECT date_trunc('month', sent_at)::date mes, count(*)::int enviados,
               count(DISTINCT lower(email))::int pessoas
          FROM email_dispatch_log WHERE status='sent'
         GROUP BY 1 ORDER BY 1 DESC LIMIT 8`));

    t('4) VENDA POR E-MAIL por DIA (nao por mes) — o ritmo caiu mesmo?');
    console.log('   Agosto fez 895 vendas / 31 dias = 28,9 por dia. Comparar com isso.\n');
    p(await q(`
        SELECT (created_at AT TIME ZONE 'America/Sao_Paulo')::date dia,
               count(*)::int vendas_email,
               round(sum(coalesce(nullif(regexp_replace(value,'[^0-9.]','','g'),'')::numeric,0)))::int usd
          FROM transactions
         WHERE lower(status)='approved' AND created_at > now()-interval '12 days'
           AND (funnel_source ILIKE '%email%' OR funnel_source ILIKE '%blast%'
                OR funnel_source ILIKE '%activecamp%' OR funnel_source ILIKE '%nudge%')
         GROUP BY 1 ORDER BY 1 DESC`));

    t('5) A ATRIBUICAO quebrou? fontes por DIA nos ultimos 6 dias');
    p(await q(`
        SELECT (created_at AT TIME ZONE 'America/Sao_Paulo')::date dia,
               count(*)::int total,
               count(*) FILTER (WHERE funnel_source='perfectpay')::int generico,
               round(100.0*count(*) FILTER (WHERE funnel_source='perfectpay')/greatest(count(*),1),1) pct_generico,
               count(*) FILTER (WHERE funnel_source ILIKE '%email%' OR funnel_source ILIKE '%blast%')::int email,
               count(*) FILTER (WHERE funnel_source IN ('main','FB','fb','ig'))::int midia
          FROM transactions
         WHERE lower(status)='approved' AND created_at > now()-interval '6 days'
         GROUP BY 1 ORDER BY 1 DESC`));

    await pool.end();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
