'use strict';
// READ-ONLY. Itens 2 e 3: os 51 carrinhos nunca tocados e a tal "taxa de
// aprovação de 25%" das recargas — que pode não ser recusa de pagamento.
const { Pool } = require('pg');
const TZ = 'America/Sao_Paulo';
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
async function q(sql, p = []) { try { return (await pool.query(sql, p)).rows; } catch (e) { return [{ ERRO: e.message.slice(0, 200) }]; } }
function show(t, rows) {
    console.log('\n=== ' + t + ' ===');
    if (!rows.length) return console.log('  (vazio)');
    if (rows[0].ERRO) return console.log('  ERRO: ' + rows[0].ERRO);
    for (const r of rows) console.log('  ' + Object.entries(r).map(([k, v]) => {
        if (v instanceof Date) v = v.toISOString().slice(0, 16).replace('T', ' ');
        return `${k}=${v}`;
    }).join('  '));
}
(async () => {
    show('recargas: o que é cada status (7d) — recusa ou abandono?', await q(`
        SELECT status, count(*)::int n,
               round(coalesce(sum(amount_cents),0)/100.0,0) usd
          FROM zapspy_recharges WHERE created_at > now()-interval '7 days'
         GROUP BY 1 ORDER BY 2 DESC`));

    show('os pendentes nunca tocados: que idade têm?', await q(`
        SELECT CASE WHEN created_at > now()-interval '2 hours' THEN 'a) < 2h (ainda no prazo)'
                    WHEN created_at > now()-interval '24 hours' THEN 'b) 2-24h'
                    WHEN created_at > now()-interval '7 days' THEN 'c) 1-7 dias'
                    ELSE 'd) > 7 dias' END faixa,
               count(*)::int linhas, count(distinct lower(email))::int emails,
               round(coalesce(sum(amount_cents),0)/100.0,0) usd
          FROM zapspy_recharges
         WHERE status='pending' AND recovery_emailed_at IS NULL
         GROUP BY 1 ORDER BY 1`));

    show('esses e-mails estão suprimidos (bounce/descadastro)?', await q(`
        SELECT count(*)::int nunca_tocadas,
               count(*) FILTER (WHERE EXISTS (
                 SELECT 1 FROM resend_suppressions s
                  WHERE lower(s.email)=lower(r.email)))::int suprimidos,
               count(*) FILTER (WHERE email IS NULL OR email NOT LIKE '%@%')::int email_invalido
          FROM zapspy_recharges r
         WHERE status='pending' AND recovery_emailed_at IS NULL`));

    show('já recarregaram depois, mesmo sem receber e-mail?', await q(`
        SELECT count(*)::int nunca_tocadas,
               count(*) FILTER (WHERE EXISTS (
                 SELECT 1 FROM zapspy_recharges a
                  WHERE lower(a.email)=lower(r.email) AND a.status='approved'
                    AND a.created_at > r.created_at))::int compraram_assim_mesmo
          FROM zapspy_recharges r
         WHERE status='pending' AND recovery_emailed_at IS NULL`));

    show('nudge de ativação: quanto tempo cada um teve pra converter?', await q(`
        SELECT CASE WHEN activation_emailed_at > now()-interval '24 hours' THEN 'a) < 24h'
                    WHEN activation_emailed_at > now()-interval '48 hours' THEN 'b) 24-48h'
                    WHEN activation_emailed_at > now()-interval '72 hours' THEN 'c) 48-72h'
                    ELSE 'd) > 72h' END faixa,
               count(*)::int enviados,
               count(*) FILTER (WHERE EXISTS (
                 SELECT 1 FROM zapspy_analyses a
                  WHERE lower(a.email)=lower(u.email)
                    AND a.created_at > u.activation_emailed_at))::int ativaram
          FROM zapspy_users u WHERE activation_emailed_at IS NOT NULL
         GROUP BY 1 ORDER BY 1`));

    show('o nudge chegou? (entrega/abertura/clique da categoria)', await q(`
        SELECT category, status, count(*)::int n
          FROM email_dispatch_log
         WHERE category ILIKE '%activation%' OR category ILIKE '%ativa%'
         GROUP BY 1,2 ORDER BY 3 DESC LIMIT 10`));

    await pool.end();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
