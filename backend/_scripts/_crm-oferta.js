'use strict';
// READ-ONLY. A oferta de retencao chega em quem? Por origem do ticket.
const { Pool } = require('pg');
const p = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false }, max: 1 });
(async () => {
    const c = await p.connect(); await c.query(`SET statement_timeout='60s'`);
    const r = await c.query(`
        SELECT source, count(*)::int tickets,
               count(*) FILTER (WHERE retention_offer_credits > 0)::int com_oferta,
               count(*) FILTER (WHERE retention_accepted_at IS NOT NULL)::int aceitou,
               count(*) FILTER (WHERE retention_declined_at IS NOT NULL)::int recusou,
               count(*) FILTER (WHERE user_id IS NOT NULL)::int tem_conta,
               round(avg(customer_usd)::numeric,0) gasto_medio
          FROM zapspy_tickets WHERE category='refund' GROUP BY 1 ORDER BY 2 DESC`);
    console.table(r.rows);
    const f = await c.query(`
        SELECT count(*)::int total,
               count(*) FILTER (WHERE m.n_user > 1)::int cliente_respondeu_de_novo,
               count(*) FILTER (WHERE m.n_user > 1 AND t.last_sender='user')::int esperando_agora
          FROM zapspy_tickets t JOIN LATERAL (SELECT count(*) FILTER (WHERE sender='user') n_user FROM zapspy_ticket_messages WHERE ticket_id=t.id) m ON true
         WHERE t.created_at > now()-interval '7 days'`);
    console.table(f.rows);
    c.release(); await p.end();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
