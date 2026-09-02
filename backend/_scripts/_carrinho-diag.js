'use strict';
// READ-ONLY. Por que 162 linhas pendentes nunca receberam toque?
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const q = async (s, p = []) => (await pool.query(s, p)).rows;
const t = (s) => console.log('\n=== ' + s + ' ===');
const p = (r) => r.forEach(x => console.log('  ' + Object.entries(x).map(([k, v]) => `${k}=${v}`).join('  ')));

(async () => {
    // O filtro do cron exclui: >45d, quem aprovou depois, e <1h.
    // Aqui separo cada motivo pra saber o que é dinheiro real.
    t('nunca tocadas — por que ficaram de fora');
    p(await q(`
        SELECT CASE
                 WHEN EXISTS (SELECT 1 FROM zapspy_recharges a
                        WHERE lower(a.email)=lower(r.email) AND a.status='approved'
                          AND a.created_at >= r.created_at) THEN '1. comprou depois (correto excluir)'
                 WHEN r.created_at <= now() - interval '45 days' THEN '2. fora da janela de 45 dias'
                 WHEN r.created_at >= now() - interval '1 hour' THEN '3. recente demais (<1h)'
                 ELSE '4. DEVERIA ter recebido'
               END motivo,
               count(*)::int linhas,
               count(DISTINCT lower(r.email))::int emails,
               round(sum(r.amount_cents)/100.0,2) usd
          FROM zapspy_recharges r
         WHERE r.status='pending' AND r.recovery_emailed_at IS NULL
         GROUP BY 1 ORDER BY 1`));

    t('backlog pendente REAL (nunca comprou depois), por idade');
    p(await q(`
        SELECT CASE
                 WHEN r.created_at > now() - interval '45 days' THEN 'a. dentro da janela (o cron alcanca)'
                 WHEN r.created_at > now() - interval '90 days' THEN 'b. 45-90 dias (fora)'
                 ELSE 'c. mais de 90 dias (fora)'
               END faixa,
               count(*)::int linhas, count(DISTINCT lower(r.email))::int emails,
               round(sum(r.amount_cents)/100.0,2) usd,
               count(*) FILTER (WHERE r.recovery_emailed_at IS NOT NULL)::int ja_tocadas
          FROM zapspy_recharges r
         WHERE r.status='pending'
           AND NOT EXISTS (SELECT 1 FROM zapspy_recharges a
                 WHERE lower(a.email)=lower(r.email) AND a.status='approved'
                   AND a.created_at >= r.created_at)
         GROUP BY 1 ORDER BY 1`));

    t('sequencia: quem parou no meio (dentro da janela, <5 toques)');
    p(await q(`
        SELECT COALESCE(r.recovery_touches,0) toques, count(DISTINCT lower(r.email))::int emails,
               round(sum(r.amount_cents)/100.0,2) usd
          FROM zapspy_recharges r
         WHERE r.status='pending' AND r.created_at > now() - interval '45 days'
           AND NOT EXISTS (SELECT 1 FROM zapspy_recharges a
                 WHERE lower(a.email)=lower(r.email) AND a.status='approved'
                   AND a.created_at >= r.created_at)
         GROUP BY 1 ORDER BY 1`));

    // A conversão por toque diz se vale a pena esticar a sequência ou a janela.
    t('conversao por numero de toque (quem recebeu N toques e depois aprovou)');
    p(await q(`
        WITH toc AS (
            SELECT lower(email) email, max(COALESCE(recovery_touches,0)) toques,
                   min(recovery_emailed_at) primeiro
              FROM zapspy_recharges WHERE recovery_emailed_at IS NOT NULL
             GROUP BY 1
        )
        SELECT t.toques, count(*)::int pessoas,
               count(*) FILTER (WHERE c.hit IS NOT NULL)::int aprovaram,
               round(100.0*count(*) FILTER (WHERE c.hit IS NOT NULL)/greatest(count(*),1),1) pct,
               round(coalesce(sum(c.usd),0),2) usd
          FROM toc t
          LEFT JOIN LATERAL (
              SELECT 1 hit, r.amount_cents/100.0 usd FROM zapspy_recharges r
               WHERE lower(r.email)=t.email AND r.status='approved' AND r.approved_at > t.primeiro
               ORDER BY r.approved_at LIMIT 1
          ) c ON true
         GROUP BY 1 ORDER BY 1`));

    t('idade do backlog fora da janela (quao velho e?)');
    p(await q(`
        SELECT date_trunc('month', r.created_at)::date mes,
               count(DISTINCT lower(r.email))::int emails, round(sum(r.amount_cents)/100.0,2) usd
          FROM zapspy_recharges r
         WHERE r.status='pending' AND r.created_at <= now() - interval '45 days'
           AND NOT EXISTS (SELECT 1 FROM zapspy_recharges a
                 WHERE lower(a.email)=lower(r.email) AND a.status='approved'
                   AND a.created_at >= r.created_at)
         GROUP BY 1 ORDER BY 1 DESC`));

    await pool.end();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
