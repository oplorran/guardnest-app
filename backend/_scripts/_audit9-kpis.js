'use strict';
require('dotenv').config({ path: __dirname + '/../.env' });
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });

(async () => {
    // 1) decompõe o "sem resposta" (30d) por status/origem
    const semResp = await pool.query(`
        SELECT t.status, COALESCE(t.source,'console') source, count(*) n
        FROM zapspy_tickets t
        WHERE t.created_at > now() - interval '30 days'
          AND NOT EXISTS (SELECT 1 FROM zapspy_ticket_messages m WHERE m.ticket_id=t.id AND m.sender='staff')
        GROUP BY 1,2 ORDER BY n DESC`);
    console.log('SEM RESPOSTA (30d) por status/origem:');
    console.table(semResp.rows);

    // 2) IA: auto-replies por dia (últimos 7d)
    const ia = await pool.query(`
        SELECT date_trunc('day', created_at)::date dia, count(*) n
        FROM zapspy_ticket_messages
        WHERE sender='staff' AND author_email='agent:IA' AND created_at > now() - interval '7 days'
        GROUP BY 1 ORDER BY 1`);
    console.log('AUTO-REPLIES IA por dia (7d):');
    console.table(ia.rows);

    // 3) 1ª resposta: média 7d vs 30d
    const fr = await pool.query(`
        WITH fr AS (
            SELECT t.id, t.created_at,
                   (SELECT min(m.created_at) FROM zapspy_ticket_messages m WHERE m.ticket_id=t.id AND m.sender='staff') f
            FROM zapspy_tickets t WHERE t.created_at > now() - interval '30 days')
        SELECT
          round(avg(EXTRACT(EPOCH FROM (f-created_at))/3600) FILTER (WHERE created_at > now()-interval '7 days')::numeric,1) media_7d_h,
          round(avg(EXTRACT(EPOCH FROM (f-created_at))/3600)::numeric,1) media_30d_h
        FROM fr WHERE f IS NOT NULL`);
    console.log('1ª RESPOSTA média:', fr.rows[0]);

    // 4) ofertas de retenção: enviadas x aceitas (30d)
    const of = await pool.query(`
        SELECT
          (SELECT count(*) FROM support_events WHERE action='oferta_retencao' AND created_at > now()-interval '30 days') ofertas_agente,
          (SELECT count(*) FROM zapspy_tickets WHERE retention_accepted_at > now()-interval '30 days') aceites`);
    console.log('RETENÇÃO:', of.rows[0]);

    // 5) sugestões IA pedidas x mensagens enviadas por humanos (aproveitamento aproximado)
    const sg = await pool.query(`
        SELECT
          (SELECT count(*) FROM support_events WHERE action='sugestao_ia' AND created_at > now()-interval '30 days') sugestoes,
          (SELECT count(*) FROM zapspy_ticket_messages WHERE sender='staff' AND COALESCE(author_email,'')<>'agent:IA' AND created_at > now()-interval '30 days') respostas_humanas`);
    console.log('IA sugestões vs respostas humanas (30d):', sg.rows[0]);

    // 6) anexos de imagem em tickets recentes (a IA hoje não "vê" imagens)
    const att = await pool.query(`
        SELECT count(*) n, count(DISTINCT ticket_id) tickets
        FROM zapspy_ticket_attachments WHERE created_at > now()-interval '30 days'`);
    console.log('ANEXOS (30d):', att.rows[0]);

    await pool.end();
})().catch((e) => { console.error('ERRO:', e.message); process.exit(1); });
