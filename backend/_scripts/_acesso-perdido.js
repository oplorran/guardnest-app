'use strict';
// READ-ONLY. Comprador que PAGOU e cujo e-mail de acesso deu bounce: ele abriu
// ticket? pediu reembolso? Se sim, parte da fila de reembolso e auto-infligida.
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const q = async (s, p) => (await pool.query(s, p)).rows;
const t = (s) => console.log('\n' + '─'.repeat(76) + '\n' + s + '\n' + '─'.repeat(76));

(async () => {
    t('COMPRADORES cujo e-mail de acesso deu bounce (10 dias)');
    const b = await q(`
        WITH bo AS (
          SELECT DISTINCT lower(raw->'data'->'to'->>0) email, min(created_at) em
            FROM resend_events
           WHERE event_type='email.bounced' AND created_at > now()-interval '10 days'
             AND lower(raw->'data'->>'from') LIKE '%acesso@xaimonitor%'
           GROUP BY 1
        )
        SELECT count(*)::int total,
               count(*) FILTER (WHERE EXISTS (SELECT 1 FROM transactions x
                    WHERE lower(x.email)=bo.email AND lower(x.status)='approved'))::int pagaram,
               count(*) FILTER (WHERE EXISTS (SELECT 1 FROM zapspy_tickets k
                    WHERE lower(k.email)=bo.email))::int abriram_ticket,
               count(*) FILTER (WHERE EXISTS (SELECT 1 FROM zapspy_tickets k
                    WHERE lower(k.email)=bo.email AND k.category='refund'))::int pediram_reembolso,
               count(*) FILTER (WHERE EXISTS (SELECT 1 FROM zapspy_users u
                    WHERE lower(u.email)=bo.email))::int criaram_conta
          FROM bo`);
    const x = b[0];
    console.log('   endereços de acesso que bouncaram:   ' + x.total);
    console.log('   desses, tinham compra aprovada:      ' + x.pagaram);
    console.log('   criaram conta no console mesmo assim:' + x.criaram_conta);
    console.log('   abriram ticket de suporte:           ' + x.abriram_ticket);
    console.log('   pediram REEMBOLSO:                   ' + x.pediram_reembolso);

    t('esses e-mails parecem "bumpados" (a letra a mais) ou erro do comprador?');
    const s = await q(`
        SELECT lower(raw->'data'->'to'->>0) email
          FROM resend_events
         WHERE event_type='email.bounced' AND created_at > now()-interval '10 days'
           AND lower(raw->'data'->>'from') LIKE '%acesso@xaimonitor%'
         LIMIT 15`);
    for (const y of s) {
        const e = y.email || '';
        const dom = e.split('@')[1] || '';
        // heuristica: dominio conhecido escrito errado costuma ser typo do comprador
        const suspeito = /gmial|gmai\.|gnail|hotmial|hotmai\.|outlok|yaho|.con$|.cm$/.test(dom);
        console.log('   ' + e.padEnd(42) + (suspeito ? '<- parece erro de digitação' : ''));
    }

    t('QUANTO isso vale: receita das compras que nao receberam acesso')
    const v = await q(`
        WITH bo AS (
          SELECT DISTINCT lower(raw->'data'->'to'->>0) email FROM resend_events
           WHERE event_type='email.bounced' AND created_at > now()-interval '10 days'
             AND lower(raw->'data'->>'from') LIKE '%acesso@xaimonitor%'
        )
        SELECT count(*)::int compras, round(sum(x.value)::numeric,2) receita
          FROM transactions x JOIN bo ON lower(x.email)=bo.email
         WHERE lower(x.status)='approved' AND x.created_at > now()-interval '10 days'`);
    console.log('   ' + v[0].compras + ' compras aprovadas, ' + (v[0].receita || 0) + ' em receita, sem acesso entregue');
    await pool.end();
})().catch(e => { console.error('FATAL', e.message || e); process.exit(1); });
