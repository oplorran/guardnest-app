'use strict';
// READ-ONLY. "Quase nao sai venda de email." Caiu de verdade, ou a gente perdeu
// a atribuicao? Duas suspeitas:
//   A) 28,4% do painel esta em N/A — atribuicao furada.
//   B) desde 30/ago a venda de CREDITO nao entra em transactions. Se o e-mail
//      empurra recarga, essa venda sumiu do relatorio junto.
const { Pool } = require('pg');
const TZ = 'America/Sao_Paulo';
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const q = async (s, p = []) => { try { return (await pool.query(s, p)).rows; } catch (e) { return [{ ERRO: e.message || e.code }]; } };
const t = (s) => console.log('\n' + '='.repeat(78) + '\n ' + s + '\n' + '='.repeat(78));
const p = (r) => { if (!r.length) return console.log('   (vazio)'); if (r[0].ERRO) return console.log('   ERRO: ' + r[0].ERRO);
    r.forEach(x => console.log('   ' + Object.entries(x).map(([k, v]) => k + '=' + (v instanceof Date ? v.toISOString().slice(0,10) : String(v ?? '-'))).join('  '))); };
const OK = `lower(status)='approved'`;
const VAL = `coalesce(nullif(regexp_replace(value,'[^0-9.]','','g'),'')::numeric,0)`;

(async () => {
    t('1) HISTORICO REAL: venda por e-mail, mes a mes (6 meses)');
    console.log('   Se ja foi grande e caiu, aparece aqui.\n');
    p(await q(`
        SELECT date_trunc('month', created_at)::date mes,
               count(*)::int vendas_total,
               count(*) FILTER (WHERE funnel_source ILIKE '%email%' OR funnel_source ILIKE '%blast%'
                                   OR funnel_source ILIKE '%activecamp%' OR funnel_source ILIKE '%nudge%')::int por_email,
               round(sum(${VAL}) FILTER (WHERE funnel_source ILIKE '%email%' OR funnel_source ILIKE '%blast%'
                                   OR funnel_source ILIKE '%activecamp%' OR funnel_source ILIKE '%nudge%'))::int usd_email,
               round(100.0*count(*) FILTER (WHERE funnel_source ILIKE '%email%' OR funnel_source ILIKE '%blast%'
                                   OR funnel_source ILIKE '%activecamp%' OR funnel_source ILIKE '%nudge%')
                     /greatest(count(*),1),1) pct
          FROM transactions WHERE ${OK} GROUP BY 1 ORDER BY 1 DESC`));

    t('2) TODAS as fontes, mes a mes — quem cresceu e quem sumiu');
    p(await q(`
        SELECT COALESCE(NULLIF(funnel_source,''),'(N/A)') fonte,
               count(*) FILTER (WHERE created_at >= date_trunc('month', now()))::int set,
               count(*) FILTER (WHERE created_at >= date_trunc('month', now()-interval '1 month')
                                  AND created_at < date_trunc('month', now()))::int ago,
               count(*) FILTER (WHERE created_at >= date_trunc('month', now()-interval '2 month')
                                  AND created_at < date_trunc('month', now()-interval '1 month'))::int jul,
               count(*) FILTER (WHERE created_at >= date_trunc('month', now()-interval '3 month')
                                  AND created_at < date_trunc('month', now()-interval '2 month'))::int jun
          FROM transactions WHERE ${OK} AND created_at > now()-interval '4 months'
         GROUP BY 1 ORDER BY 3 DESC LIMIT 20`));

    t('3) O BURACO "N/A" — quanto da venda esta sem fonte, ao longo do tempo?');
    p(await q(`
        SELECT date_trunc('month', created_at)::date mes, count(*)::int vendas,
               count(*) FILTER (WHERE funnel_source IS NULL OR funnel_source='')::int sem_fonte,
               round(100.0*count(*) FILTER (WHERE funnel_source IS NULL OR funnel_source='')
                     /greatest(count(*),1),1) pct_sem_fonte
          FROM transactions WHERE ${OK} GROUP BY 1 ORDER BY 1 DESC`));

    t('4) A PROVA DIRETA: quem recebeu e-mail nosso comprou depois? (7d)');
    console.log('   Independe de atribuicao — cruza envio com compra, por e-mail.');
    console.log('   Inclui compra de CREDITO (que hoje nao entra em transactions).\n');
    p(await q(`
        WITH env AS (
            SELECT DISTINCT lower(email) em, min(sent_at) quando
              FROM email_dispatch_log
             WHERE status='sent' AND sent_at > now()-interval '7 days'
             GROUP BY 1
        )
        SELECT count(*)::int receberam_email,
               count(*) FILTER (WHERE t.hit IS NOT NULL)::int compraram_no_funil,
               count(*) FILTER (WHERE c.hit IS NOT NULL)::int compraram_credito,
               count(*) FILTER (WHERE t.hit IS NOT NULL OR c.hit IS NOT NULL)::int compraram_qualquer
          FROM env
          LEFT JOIN LATERAL (SELECT 1 hit FROM transactions x
                              WHERE lower(x.email)=env.em AND ${'lower(x.status)=\'approved\''}
                                AND x.created_at >= env.quando LIMIT 1) t ON true
          LEFT JOIN LATERAL (SELECT 1 hit FROM postback_logs x
                              WHERE lower(x.body->'customer'->>'email')=env.em
                                AND x.body->>'sale_status_enum_key'='approved'
                                AND x.created_at >= env.quando LIMIT 1) c ON true`));

    t('5) O E-MAIL EMPURRA RECARGA? (comprador de credito que recebeu e-mail)');
    p(await q(`
        WITH rec AS (
            SELECT DISTINCT lower(email) em, min(created_at) quando
              FROM zapspy_recharges WHERE status='approved' AND created_at > now()-interval '7 days'
             GROUP BY 1
        )
        SELECT count(*)::int recarregaram,
               count(*) FILTER (WHERE e.hit IS NOT NULL)::int tinham_recebido_email,
               round(100.0*count(*) FILTER (WHERE e.hit IS NOT NULL)/greatest(count(*),1),1) pct
          FROM rec LEFT JOIN LATERAL (
              SELECT 1 hit FROM email_dispatch_log d
               WHERE lower(d.email)=rec.em AND d.status='sent'
                 AND d.sent_at < rec.quando AND d.sent_at > rec.quando - interval '14 days' LIMIT 1
          ) e ON true`));

    t('6) VOLUME DE ENVIO mes a mes — a gente parou de mandar?');
    p(await q(`
        SELECT date_trunc('month', sent_at)::date mes, count(*)::int enviados,
               count(DISTINCT lower(email))::int pessoas
          FROM email_dispatch_log WHERE status='sent'
         GROUP BY 1 ORDER BY 1 DESC LIMIT 8`));

    await pool.end();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
