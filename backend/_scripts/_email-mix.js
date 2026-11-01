'use strict';
// READ-ONLY. Mandamos 3x mais e-mail e vendemos 4x menos. Onde a mistura mudou?
// Converte por CATEGORIA: quem abre/clica converte muito mais que lista fria.
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const q = async (s, p = []) => { try { return (await pool.query(s, p)).rows; } catch (e) { return [{ ERRO: e.message || e.code }]; } };
const t = (s) => console.log('\n' + '='.repeat(78) + '\n ' + s + '\n' + '='.repeat(78));
const p = (r) => { if (!r.length) return console.log('   (vazio)'); if (r[0].ERRO) return console.log('   ERRO: ' + r[0].ERRO);
    r.forEach(x => console.log('   ' + Object.entries(x).map(([k, v]) => k + '=' + (v instanceof Date ? v.toISOString().slice(0,10) : String(v ?? '-'))).join('  '))); };

(async () => {
    t('1) ABERTURA/CLIQUE por categoria (7d) — quem esta engajando?');
    console.log('   Fonte: resend_events (lado do provedor, confiavel).\n');
    p(await q(`
        SELECT d.category,
               count(*)::int enviados,
               count(*) FILTER (WHERE e.aberto)::int abriram,
               round(100.0*count(*) FILTER (WHERE e.aberto)/greatest(count(*),1),1) pct_abre,
               count(*) FILTER (WHERE e.clicou)::int clicaram,
               round(100.0*count(*) FILTER (WHERE e.clicou)/greatest(count(*),1),2) pct_clique
          FROM email_dispatch_log d
          LEFT JOIN LATERAL (
              SELECT bool_or(type='email.opened') aberto, bool_or(type='email.clicked') clicou
                FROM resend_events r
               WHERE lower(r.email)=lower(d.email) AND r.created_at >= d.sent_at
                 AND r.created_at < d.sent_at + interval '48 hours'
          ) e ON true
         WHERE d.status='sent' AND d.sent_at > now()-interval '7 days'
         GROUP BY 1 ORDER BY 2 DESC LIMIT 15`));

    t('2) QUANTA GENTE existe em cada segmento quente?');
    console.log('   Se clicador converte muito e so recebe 763 disparos, ha fila parada.\n');
    p(await q(`
        SELECT count(DISTINCT lower(email)) FILTER (WHERE type='email.clicked')::int clicadores_90d,
               count(DISTINCT lower(email)) FILTER (WHERE type='email.opened')::int abridores_90d
          FROM resend_events WHERE created_at > now()-interval '90 days'`));

    t('3) O PICO de 20-23/ago: o que estava sendo mandado naqueles dias?');
    console.log('   O dispatch_log so comeca em ~27/ago, entao olho o email_tracking.\n');
    p(await q(`
        SELECT (created_at AT TIME ZONE 'America/Sao_Paulo')::date dia,
               count(*)::int registros, count(DISTINCT category)::int categorias,
               string_agg(DISTINCT category, ', ' ORDER BY category) quais
          FROM email_tracking
         WHERE created_at BETWEEN '2026-08-18' AND '2026-08-25'
         GROUP BY 1 ORDER BY 1`));

    t('4) VENDA por e-mail: qual FONTE exata vendeu no pico vs agora?');
    p(await q(`
        SELECT funnel_source,
               count(*) FILTER (WHERE created_at BETWEEN '2026-08-20' AND '2026-08-24')::int pico_20a23ago,
               count(*) FILTER (WHERE created_at > now()-interval '4 days')::int ultimos_4d
          FROM transactions
         WHERE lower(status)='approved'
           AND (funnel_source ILIKE '%email%' OR funnel_source ILIKE '%blast%'
                OR funnel_source ILIKE '%activecamp%' OR funnel_source ILIKE '%nudge%')
         GROUP BY 1 ORDER BY 2 DESC`));

    t('5) O QUE mudou no motor entre 27 e 29/ago? (supressoes)');
    p(await q(`
        SELECT (created_at AT TIME ZONE 'America/Sao_Paulo')::date dia, count(*)::int novas_supressoes
          FROM resend_suppressions WHERE created_at > now()-interval '16 days'
         GROUP BY 1 ORDER BY 1 DESC`));

    await pool.end();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
