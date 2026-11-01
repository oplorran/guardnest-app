'use strict';
// READ-ONLY. Pos-deploy do CRM: status reais de recarga, atividade da IA em producao,
// e quantos tickets "esperando" a continuacao pegaria.
const { Pool } = require('pg');
const p = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false }, max: 1 });
(async () => {
    const c = await p.connect(); await c.query(`SET statement_timeout='60s'`);
    console.log('zapspy_recharges.status (30d)');
    console.table((await c.query(`SELECT status, count(*)::int n, round(sum(amount_cents)/100.0) usd FROM zapspy_recharges WHERE created_at>now()-interval '30 days' GROUP BY 1 ORDER BY 2 DESC`)).rows);
    console.log('eventos da IA desde o deploy (23:15 UTC)');
    console.table((await c.query(`SELECT action, agent, count(*)::int n, max(created_at) ultimo FROM support_events WHERE created_at > '2026-09-02 23:15+00' AND (agent='IA' OR action LIKE 'ia_%' OR action='oferta_retencao') GROUP BY 1,2 ORDER BY 3 DESC`)).rows);
    console.log('fila agora: last_sender=user por status e espera');
    console.table((await c.query(`SELECT status, count(*)::int n, round(min(EXTRACT(EPOCH FROM now()-updated_at)/60))::int min_espera_min, round(max(EXTRACT(EPOCH FROM now()-updated_at)/60))::int max_espera_min FROM zapspy_tickets WHERE last_sender='user' AND status IN ('open','pending') GROUP BY 1`)).rows);
    console.log('ultimas mensagens de cliente que fecham conversa (candidatas a loop inutil), 7d');
    console.table((await c.query(`
        WITH ult AS (SELECT DISTINCT ON (ticket_id) ticket_id, body, sender FROM zapspy_ticket_messages WHERE created_at>now()-interval '7 days' ORDER BY ticket_id, created_at DESC)
        SELECT count(*)::int total_ultimas_do_cliente,
               count(*) FILTER (WHERE body ~* '^\\s*(ok|okay|thanks?|thank you|gracias|obrigad[oa]|merci|grazie|perfect|great|got it|entendido|vale)[\\s!.]*$')::int so_agradecimento
          FROM ult WHERE sender='user'`)).rows);
    console.log('idiomas gravados apos deploy');
    console.table((await c.query(`SELECT COALESCE(language,'(nulo)') language, count(*)::int n FROM zapspy_tickets WHERE ai_summary_msgs IS NOT NULL GROUP BY 1 ORDER BY 2 DESC`)).rows);
    c.release(); await p.end();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
