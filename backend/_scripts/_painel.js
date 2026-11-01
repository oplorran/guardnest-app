'use strict';
// READ-ONLY. Painel consolidado: vendas, contas, créditos, upsell, e-mail e
// recuperação. Compara os últimos 7 dias com os 7 anteriores. Fuso de Brasília.
//   DATABASE_URL=... node _scripts/_painel.js
const { Pool } = require('pg');
const TZ = 'America/Sao_Paulo';
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const NUM = `NULLIF(regexp_replace(replace(COALESCE(value,''),',','.'),'[^0-9.]','','g'),'')::numeric`;

async function q(sql, p = []) {
    try { return (await pool.query(sql, p)).rows; } catch (e) { return [{ ERRO: e.message.slice(0, 160) }]; }
}
const t = (s) => console.log('\n' + '─'.repeat(74) + '\n' + s + '\n' + '─'.repeat(74));

function delta(a, b) {
    a = Number(a) || 0; b = Number(b) || 0;
    if (!b) return a ? '  (novo)' : '';
    const p = Math.round(((a - b) / b) * 100);
    const seta = p > 2 ? 'subiu' : p < -2 ? 'CAIU' : 'estável';
    return `  ${seta} ${p > 0 ? '+' : ''}${p}%`;
}
function linha(rot, a, b, suf = '') {
    console.log('  ' + String(rot).padEnd(34) + String(a).padStart(9) + suf +
        '   antes: ' + String(b) + suf + delta(a, b));
}
function tabela(rows) {
    if (!rows.length) { console.log('  (vazio)'); return; }
    if (rows[0].ERRO) { console.log('  ERRO: ' + rows[0].ERRO); return; }
    for (const r of rows) {
        console.log('  ' + Object.entries(r).map(([k, v]) => {
            if (v instanceof Date) v = v.toISOString().slice(0, 10);
            return `${k}=${v}`;
        }).join('  '));
    }
}

(async () => {
    const agora = new Date().toLocaleString('pt-BR', { timeZone: TZ });
    console.log('PAINEL — gerado em ' + agora + ' (Brasília)');

    // ─────────────────────────── VENDAS ───────────────────────────
    t('VENDAS APROVADAS (tabela transactions, R$)');
    const v = (await q(`
        WITH x AS (SELECT created_at, ${NUM} v FROM transactions WHERE lower(status)='approved')
        SELECT count(*) FILTER (WHERE created_at > now()-interval '7 days')::int n7,
               round(coalesce(sum(v) FILTER (WHERE created_at > now()-interval '7 days'),0),0) r7,
               count(*) FILTER (WHERE created_at <= now()-interval '7 days'
                                  AND created_at > now()-interval '14 days')::int n14,
               round(coalesce(sum(v) FILTER (WHERE created_at <= now()-interval '7 days'
                                  AND created_at > now()-interval '14 days'),0),0) r14,
               count(*) FILTER (WHERE created_at > now()-interval '30 days')::int n30,
               round(coalesce(sum(v) FILTER (WHERE created_at > now()-interval '30 days'),0),0) r30
          FROM x`))[0] || {};
    linha('vendas (qtd)', v.n7, v.n14);
    linha('receita', 'R$' + v.r7, 'R$' + v.r14);
    console.log('  30 dias: ' + v.n30 + ' vendas · R$' + v.r30);
    console.log('\n  por dia (10d):');
    tabela(await q(`
        SELECT (created_at AT TIME ZONE '${TZ}')::date dia, count(*)::int qtd,
               round(coalesce(sum(${NUM}),0),0) rs
          FROM transactions WHERE lower(status)='approved'
           AND created_at > now()-interval '10 days'
         GROUP BY 1 ORDER BY 1 DESC`));

    // ────────────────────── CONTAS NO CONSOLE ──────────────────────
    t('CONTAS CRIADAS NO CONSOLE (zapspy_users)');
    const c = (await q(`
        SELECT count(*) FILTER (WHERE created_at > now()-interval '7 days')::int a7,
               count(*) FILTER (WHERE created_at <= now()-interval '7 days'
                                  AND created_at > now()-interval '14 days')::int a14,
               count(*) FILTER (WHERE created_at > now()-interval '7 days'
                                  AND pp_sale_code IS NOT NULL)::int b7,
               count(*) FILTER (WHERE created_at <= now()-interval '7 days'
                                  AND created_at > now()-interval '14 days'
                                  AND pp_sale_code IS NOT NULL)::int b14
          FROM zapspy_users`))[0] || {};
    linha('contas novas', c.a7, c.a14);
    linha('   dessas, compradores', c.b7, c.b14);

    // ───────────────────────── CRÉDITOS ─────────────────────────
    t('COMPRA DE CRÉDITOS (zapspy_recharges)');
    const r = (await q(`
        SELECT count(*) FILTER (WHERE status='approved' AND created_at > now()-interval '7 days')::int ap7,
               count(*) FILTER (WHERE status='approved' AND created_at <= now()-interval '7 days'
                                  AND created_at > now()-interval '14 days')::int ap14,
               round(coalesce(sum(amount_cents) FILTER (WHERE status='approved'
                     AND created_at > now()-interval '7 days'),0)/100.0,0) u7,
               round(coalesce(sum(amount_cents) FILTER (WHERE status='approved'
                     AND created_at <= now()-interval '7 days'
                     AND created_at > now()-interval '14 days'),0)/100.0,0) u14,
               count(*) FILTER (WHERE created_at > now()-interval '7 days')::int t7,
               count(*) FILTER (WHERE created_at <= now()-interval '7 days'
                                  AND created_at > now()-interval '14 days')::int t14
          FROM zapspy_recharges`))[0] || {};
    linha('recargas aprovadas', r.ap7, r.ap14);
    linha('receita de créditos', 'US$' + r.u7, 'US$' + r.u14);
    linha('tentativas (todas)', r.t7, r.t14);
    const tx7 = Number(r.t7) ? Math.round(100 * Number(r.ap7) / Number(r.t7)) : 0;
    const tx14 = Number(r.t14) ? Math.round(100 * Number(r.ap14) / Number(r.t14)) : 0;
    linha('taxa de aprovação', tx7 + '%', tx14 + '%');
    console.log('\n  carrinho parado agora (status pending):');
    tabela(await q(`
        SELECT count(*)::int linhas, count(distinct lower(email))::int emails,
               round(coalesce(sum(amount_cents),0)/100.0,0) usd_parado
          FROM zapspy_recharges WHERE status='pending'`));

    // ───────────────────────── UPSELL ─────────────────────────
    t('UPSELL DE CRÉDITOS (cu1..cu7 na PerfectPay)');
    tabela(await q(`
        WITH e AS (
          SELECT created_at, body::jsonb->>'code' sale, body::jsonb->>'sale_status_enum' en
            FROM postback_logs
           WHERE content_type='perfectpay_webhook' AND created_at > now()-interval '14 days'
             AND upper(coalesce(body::jsonb->'product'->>'code','')) IN
                 ('PPPBFB5D','PPPBFB5E','PPPBFB5F','PPPBFB5G','PPPBFB5H','PPPBFB5I','PPPBFB5J')
        ), d AS (
          SELECT sale, min(created_at) qd,
                 max(CASE WHEN en IN ('2','8','10') THEN 2 WHEN en='5' THEN 1 ELSE 0 END) st
            FROM e GROUP BY sale
        )
        SELECT count(*) FILTER (WHERE st=2 AND qd > now()-interval '7 days')::int aprov_7d,
               count(*) FILTER (WHERE st=1 AND qd > now()-interval '7 days')::int recus_7d,
               count(*) FILTER (WHERE st=2 AND qd <= now()-interval '7 days')::int aprov_ant,
               count(*) FILTER (WHERE st=1 AND qd <= now()-interval '7 days')::int recus_ant
          FROM d`));

    // ───────────────────────── E-MAIL ─────────────────────────
    t('ENVIO DE E-MAIL E ENGAJAMENTO (resend_events)');
    const m = (await q(`
        SELECT count(*) FILTER (WHERE event_type='email.delivered' AND created_at > now()-interval '7 days')::int e7,
               count(*) FILTER (WHERE event_type='email.delivered' AND created_at <= now()-interval '7 days'
                                  AND created_at > now()-interval '14 days')::int e14,
               count(*) FILTER (WHERE event_type='email.opened' AND created_at > now()-interval '7 days')::int a7,
               count(*) FILTER (WHERE event_type='email.opened' AND created_at <= now()-interval '7 days'
                                  AND created_at > now()-interval '14 days')::int a14,
               count(*) FILTER (WHERE event_type='email.clicked' AND created_at > now()-interval '7 days')::int c7,
               count(*) FILTER (WHERE event_type='email.clicked' AND created_at <= now()-interval '7 days'
                                  AND created_at > now()-interval '14 days')::int c14,
               count(*) FILTER (WHERE event_type='email.bounced' AND created_at > now()-interval '7 days')::int b7,
               count(*) FILTER (WHERE event_type='email.bounced' AND created_at <= now()-interval '7 days'
                                  AND created_at > now()-interval '14 days')::int b14
          FROM resend_events`))[0] || {};
    linha('entregues', m.e7, m.e14);
    linha('aberturas', m.a7, m.a14);
    linha('cliques', m.c7, m.c14);
    linha('bounces', m.b7, m.b14);
    const pct = (x, y) => (Number(y) ? Math.round(100 * Number(x) / Number(y)) + '%' : '—');
    linha('taxa de abertura', pct(m.a7, m.e7), pct(m.a14, m.e14));
    linha('taxa de clique', pct(m.c7, m.e7), pct(m.c14, m.e14));
    console.log('\n  disparos por categoria (7d):');
    tabela(await q(`
        SELECT category, count(*)::int total,
               count(*) FILTER (WHERE status='sent')::int enviados,
               count(*) FILTER (WHERE status='failed')::int falhou
          FROM email_dispatch_log
         WHERE coalesce(sent_at,created_at) > now()-interval '7 days'
         GROUP BY 1 ORDER BY 2 DESC`));

    // ───────────────── RECUPERAÇÃO POR E-MAIL ─────────────────
    t('RECUPERAÇÃO DE VENDA POR E-MAIL');
    console.log('  A) nudge de ativação (comprou, criou conta, nunca rodou análise):');
    tabela(await q(`
        SELECT count(*) FILTER (WHERE activation_emailed_at > now()-interval '7 days')::int enviados_7d,
               count(*) FILTER (WHERE activation_emailed_at IS NOT NULL)::int enviados_total,
               count(*) FILTER (WHERE activation_emailed_at IS NOT NULL AND EXISTS (
                   SELECT 1 FROM zapspy_analyses a
                    WHERE lower(a.email)=lower(u.email) AND a.created_at > u.activation_emailed_at))::int ativaram,
               count(*) FILTER (WHERE activation_emailed_at IS NOT NULL AND EXISTS (
                   SELECT 1 FROM zapspy_recharges c
                    WHERE lower(c.email)=lower(u.email) AND c.status='approved'
                      AND c.created_at > u.activation_emailed_at))::int recarregaram
          FROM zapspy_users u`));
    console.log('\n  backlog ainda sem nudge:');
    tabela(await q(`
        SELECT count(*)::int backlog FROM zapspy_users u
         WHERE u.activation_emailed_at IS NULL
           AND u.created_at < now()-interval '20 hours'
           AND u.created_at > now()-interval '21 days'
           AND NOT EXISTS (SELECT 1 FROM zapspy_analyses a WHERE lower(a.email)=lower(u.email))`));

    console.log('\n  B) carrinho de crédito abandonado:');
    tabela(await q(`
        WITH tocados AS (
          SELECT lower(email) email, min(recovery_emailed_at) ft
            FROM zapspy_recharges WHERE recovery_emailed_at IS NOT NULL GROUP BY 1
        )
        SELECT count(*)::int emails_tocados,
               count(*) FILTER (WHERE c.hit IS NOT NULL)::int converteram,
               round(100.0*count(*) FILTER (WHERE c.hit IS NOT NULL)/greatest(count(*),1),1) pct,
               round(coalesce(sum(c.usd),0),0) usd_recuperado
          FROM tocados t
          LEFT JOIN LATERAL (
            SELECT 1 hit, (r.amount_cents/100.0) usd FROM zapspy_recharges r
             WHERE lower(r.email)=t.email AND r.status='approved' AND r.approved_at > t.ft
             ORDER BY r.approved_at LIMIT 1) c ON true`));
    console.log('\n  pendentes nunca tocados (dinheiro parado sem ninguém chamar):');
    tabela(await q(`
        SELECT count(*)::int nunca_tocadas,
               round(coalesce(sum(amount_cents),0)/100.0,0) usd
          FROM zapspy_recharges WHERE status='pending' AND recovery_emailed_at IS NULL`));

    // ───────────────── CONSUMO NO CONSOLE ─────────────────
    t('CONSUMO NO CONSOLE (análises rodadas)');
    const an = (await q(`
        SELECT count(*) FILTER (WHERE created_at > now()-interval '7 days')::int n7,
               count(*) FILTER (WHERE created_at <= now()-interval '7 days'
                                  AND created_at > now()-interval '14 days')::int n14,
               count(distinct lower(email)) FILTER (WHERE created_at > now()-interval '7 days')::int u7,
               count(distinct lower(email)) FILTER (WHERE created_at <= now()-interval '7 days'
                                  AND created_at > now()-interval '14 days')::int u14
          FROM zapspy_analyses`))[0] || {};
    linha('análises rodadas', an.n7, an.n14);
    linha('usuários que rodaram', an.u7, an.u14);

    await pool.end();
})().catch((e) => { console.error('FATAL', e.message); process.exit(1); });
