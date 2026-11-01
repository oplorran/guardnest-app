'use strict';
// READ-ONLY. As perguntas de hoje: os follow-ups viraram venda? o agenciagram
// saiu do piso? quanto de envio saiu?
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const q = async (s, p) => (await pool.query(s, p)).rows;
const t = (s) => console.log('\n' + '─'.repeat(76) + '\n' + s + '\n' + '─'.repeat(76));
const TZ = 'America/Sao_Paulo';
const OK = `lower(status) IN ('approved','paid','completed')`;
const VAL = `coalesce(nullif(regexp_replace(value,'[^0-9.]','','g'),'')::numeric,0)`;

(async () => {
    t('1) VENDAS por dia (todas as fontes)');
    for (const r of await q(`
        SELECT (created_at AT TIME ZONE $1)::date dia, count(*)::int vendas,
               round(sum(${VAL}))::int receita
          FROM transactions WHERE ${OK} AND created_at > now() - interval '9 days'
         GROUP BY 1 ORDER BY 1 DESC`, [TZ]))
        console.log('   ' + r.dia.toISOString().slice(0, 10) + '   vendas=' + String(r.vendas).padStart(4) +
            '   receita=US$ ' + String(r.receita).padStart(7));

    t('2) VENDAS atribuídas a e-mail (funnel_source)');
    for (const r of await q(`
        SELECT (created_at AT TIME ZONE $1)::date dia,
               coalesce(nullif(funnel_source,''),'(sem origem)') origem,
               count(*)::int n, round(sum(${VAL}))::int receita
          FROM transactions WHERE ${OK} AND created_at > now() - interval '4 days'
           AND funnel_source ILIKE '%email%'
         GROUP BY 1,2 ORDER BY 1 DESC, 3 DESC`, [TZ]))
        console.log('   ' + r.dia.toISOString().slice(0, 10) + '   ' + r.origem.padEnd(26) +
            String(r.n).padStart(4) + '   US$ ' + r.receita);

    t('3) QUEM RECEBEU o e-mail #2 e comprou depois (a pergunta de ontem)');
    for (const r of await q(`
        SELECT d.email_num num, count(DISTINCT d.email)::int receberam,
               count(DISTINCT t.email) FILTER (WHERE t.email IS NOT NULL)::int compraram,
               round(coalesce(sum(coalesce(nullif(regexp_replace(t.value,'[^0-9.]','','g'),'')::numeric,0))
                     FILTER (WHERE t.email IS NOT NULL),0))::int receita
          FROM email_dispatch_log d
          LEFT JOIN transactions t ON lower(t.email) = d.email
               AND lower(t.status) IN ('approved','paid','completed')
               AND t.created_at BETWEEN d.sent_at AND d.sent_at + interval '3 days'
         WHERE d.category LIKE 'blast_recovery_v4%' AND d.status='sent'
           AND d.sent_at > now() - interval '3 days'
         GROUP BY 1 ORDER BY 1`)) {
        const pct = r.receberam ? (100 * r.compraram / r.receberam).toFixed(2) : '0';
        console.log('   e-mail #' + r.num + '   receberam=' + String(r.receberam).padStart(6) +
            '   compraram=' + String(r.compraram).padStart(4) + '  (' + pct + '%)   US$ ' + r.receita);
    }

    t('4) ENVIOS por dia e por número');
    for (const r of await q(`
        SELECT (sent_at AT TIME ZONE $1)::date dia, coalesce(email_num,0) num, count(*)::int n
          FROM email_dispatch_log WHERE status='sent' AND sent_at > now() - interval '3 days'
           AND category LIKE 'blast%' GROUP BY 1,2 ORDER BY 1 DESC, 2`, [TZ]))
        console.log('   ' + r.dia.toISOString().slice(0, 10) + '   #' + r.num + '   ' + String(r.n).padStart(6));

    t('5) DOMÍNIOS do Resend: o agenciagram saiu do piso?');
    for (const d of await q(`SELECT from_email, warmup_day, active, last_note
                               FROM resend_blast_domains ORDER BY added_at`)) {
        console.log('   ' + d.from_email.padEnd(24) + 'dia=' + String(d.warmup_day).padStart(2) + '  ativo=' + d.active);
        console.log('      ' + (d.last_note || '(sem avaliação)').slice(0, 170));
    }
    await pool.end();
})().catch(e => { console.error('FATAL', e.message || e); process.exit(1); });
