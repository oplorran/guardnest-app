'use strict';
// READ-ONLY. Mesma janela pros dois lados (7d): quanto cada segmento recebeu e
// quanto cada segmento vendeu. Quem converte melhor esta sendo alimentado?
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const q = async (s, p = []) => { try { return (await pool.query(s, p)).rows; } catch (e) { return [{ ERRO: e.message || e.code }]; } };
const t = (s) => console.log('\n' + '='.repeat(78) + '\n ' + s + '\n' + '='.repeat(78));
const p = (r) => { if (!r.length) return console.log('   (vazio)'); if (r[0].ERRO) return console.log('   ERRO: ' + r[0].ERRO);
    r.forEach(x => console.log('   ' + Object.entries(x).map(([k, v]) => k + '=' + (v instanceof Date ? v.toISOString().slice(0,10) : String(v ?? '-'))).join('  '))); };

(async () => {
    t('1) ENVIO x VENDA por segmento — MESMA janela de 7 dias');
    console.log('   Quem converte melhor esta recebendo o volume?\n');
    p(await q(`
        WITH env AS (
            SELECT CASE
                     WHEN category ILIKE '%clicker%'  THEN 'clicadores'
                     WHEN category ILIKE '%opener%'   THEN 'abridores'
                     WHEN category ILIKE '%recovery_v4%' THEN 'lista fria v4'
                     WHEN category ILIKE '%insta%'    THEN 'insta'
                     WHEN category ILIKE '%cross%'    THEN 'cross-sell'
                     WHEN category ILIKE '%abandon%'  THEN 'abandono'
                     WHEN category ILIKE '%cancel%' OR category ILIKE '%refusal%' THEN 'recusa/cancel'
                     ELSE 'outros' END seg,
                   count(*) enviados
              FROM email_dispatch_log
             WHERE status='sent' AND sent_at > now()-interval '7 days'
             GROUP BY 1
        ), vnd AS (
            SELECT CASE
                     WHEN funnel_source ILIKE '%clicker%' THEN 'clicadores'
                     WHEN funnel_source ILIKE '%opener%'  THEN 'abridores'
                     WHEN funnel_source ILIKE '%blast_v4%' THEN 'lista fria v4'
                     WHEN funnel_source ILIKE '%insta%'   THEN 'insta'
                     WHEN funnel_source ILIKE '%cross%'   THEN 'cross-sell'
                     ELSE 'outros' END seg,
                   count(*) vendas,
                   sum(coalesce(nullif(regexp_replace(value,'[^0-9.]','','g'),'')::numeric,0)) usd
              FROM transactions
             WHERE lower(status)='approved' AND created_at > now()-interval '7 days'
               AND (funnel_source ILIKE '%email%' OR funnel_source ILIKE '%blast%' OR funnel_source ILIKE '%nudge%')
             GROUP BY 1
        )
        SELECT COALESCE(env.seg, vnd.seg) segmento,
               COALESCE(env.enviados,0)::int enviados,
               COALESCE(vnd.vendas,0)::int vendas,
               round(1000.0*COALESCE(vnd.vendas,0)/greatest(COALESCE(env.enviados,0),1),2) vendas_por_mil,
               round(COALESCE(vnd.usd,0))::int usd,
               round(1000.0*COALESCE(vnd.usd,0)/greatest(COALESCE(env.enviados,0),1),2) usd_por_mil
          FROM env FULL OUTER JOIN vnd ON env.seg=vnd.seg
         ORDER BY 6 DESC NULLS LAST`));

    t('2) TAMANHO dos segmentos quentes (quanta fila existe?)');
    console.log('   Se clicador converte melhor e a fila e grande, ha dinheiro parado.\n');
    p(await q(`
        SELECT count(DISTINCT lower(email_to)) FILTER (WHERE event_type='email.clicked')::int clicadores_90d,
               count(DISTINCT lower(email_to)) FILTER (WHERE event_type='email.opened')::int abridores_90d
          FROM resend_events WHERE created_at > now()-interval '90 days'`));

    t('3) Desses quentes, quantos AINDA NAO receberam o e-mail de clicador?');
    p(await q(`
        WITH cli AS (
            SELECT DISTINCT lower(email_to) em FROM resend_events
             WHERE event_type='email.clicked' AND created_at > now()-interval '90 days'
        ), ja AS (
            SELECT DISTINCT lower(email) em FROM email_dispatch_log
             WHERE category ILIKE '%clicker%'
        )
        SELECT count(*)::int clicadores, count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM ja WHERE ja.em=cli.em))::int fila_parada
          FROM cli`));

    t('4) O motor do INSTA (ac_blast_insta) tinha audiencia sobrando?');
    console.log('   Se a lista acabou, religar nao adianta. Se sobrou, adianta.\n');
    p(await q(`
        SELECT count(*)::int leads_insta_total,
               count(*) FILTER (WHERE created_at > now()-interval '60 days')::int recentes_60d
          FROM insta_stalker_leads`));

    await pool.end();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
