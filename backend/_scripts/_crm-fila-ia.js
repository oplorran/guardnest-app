'use strict';
// READ-ONLY. Roda a consulta de selecao da auto-resposta (1a resposta + continuacao)
// pra validar o SQL e ver quantos tickets a IA pegaria agora.
const { Pool } = require('pg');
const p = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false }, max: 1 });
(async () => {
    const c = await p.connect(); await c.query(`SET statement_timeout='60s'`);
    const r = await c.query(`
        WITH t AS (
            SELECT t.*,
                   EXISTS (SELECT 1 FROM zapspy_ticket_messages m
                            WHERE m.ticket_id = t.id AND m.sender = 'staff'
                              AND COALESCE(m.author_email,'') <> 'agent:Drip') AS ja_respondido,
                   (SELECT count(*) FROM zapspy_ticket_messages m
                     WHERE m.ticket_id = t.id AND m.author_email = 'agent:IA') AS ia_n
              FROM zapspy_tickets t
             WHERE t.status IN ('open','pending')
               AND t.last_sender = 'user'
               AND t.created_at > now() - interval '30 days'
               AND t.email LIKE '%@%')
        SELECT protocol, category, source, language, ai_sentiment, ja_respondido, ia_n,
               round(EXTRACT(EPOCH FROM (now()-updated_at))/3600,1) espera_h FROM t
         WHERE (NOT ja_respondido AND created_at < now() - interval '15 minutes')
            OR (ja_respondido AND $1::int > 0 AND updated_at < now() - ($1::int || ' minutes')::interval AND ia_n < $2::int)
         ORDER BY ja_respondido ASC, updated_at ASC LIMIT 20`, [120, 4]);
    console.table(r.rows);
    c.release(); await p.end();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
