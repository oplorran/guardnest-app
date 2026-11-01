'use strict';
// READ-ONLY. Raio-x do CRM de suporte: quem responde (humano/IA/drip), esteira
// de reembolso por estagio, retencao, entrega dos e-mails e amostra de respostas
// da IA pra julgar se ela entende a reclamacao.
const { Pool } = require('pg');
const p = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false }, max: 1 });
const t = (s) => console.log('\n=== ' + s + ' ===');
const tab = (r) => console.table(r);
(async () => {
    const c = await p.connect();
    await c.query(`SET statement_timeout='60s'`);
    const q = async (s, a = []) => { try { return (await c.query(s, a)).rows; } catch (e) { return [{ ERRO: e.message.slice(0, 120) }]; } };

    t('1) Tickets por origem, categoria e status (30d)');
    tab(await q(`SELECT source, category, status, count(*)::int n FROM zapspy_tickets
                 WHERE created_at > now()-interval '30 days' GROUP BY 1,2,3 ORDER BY 4 DESC LIMIT 20`));

    t('2) Quem esta respondendo (mensagens staff, 7d) — humano x IA x drip');
    tab(await q(`SELECT sender, COALESCE(author_email,'(nulo)') autor, count(*)::int msgs, count(DISTINCT ticket_id)::int tickets,
                        min(created_at)::date de, max(created_at)::date ate
                   FROM zapspy_ticket_messages WHERE created_at > now()-interval '7 days'
                  GROUP BY 1,2 ORDER BY 3 DESC`));

    t('3) Mensagens por dia (7d): cliente x staff-humano x IA x drip');
    tab(await q(`SELECT (created_at AT TIME ZONE 'America/Sao_Paulo')::date dia,
                        count(*) FILTER (WHERE sender='user')::int cliente,
                        count(*) FILTER (WHERE sender='staff' AND author_email NOT ILIKE 'agent:%')::int humano,
                        count(*) FILTER (WHERE author_email='agent:IA')::int ia,
                        count(*) FILTER (WHERE author_email='agent:Drip')::int drip
                   FROM zapspy_ticket_messages WHERE created_at > now()-interval '7 days' GROUP BY 1 ORDER BY 1`));

    t('4) Esteira de reembolso: estagio do drip (tickets de reembolso abertos)');
    tab(await q(`SELECT COALESCE(drip_stage,'(sem drip)') estagio, status, count(*)::int n,
                        count(*) FILTER (WHERE retention_offer_credits IS NOT NULL)::int com_oferta,
                        count(*) FILTER (WHERE retention_accepted_at IS NOT NULL)::int aceitou,
                        count(*) FILTER (WHERE retention_declined_at IS NOT NULL)::int recusou,
                        count(*) FILTER (WHERE drip_fails>0)::int falhas
                   FROM zapspy_tickets WHERE category='refund' GROUP BY 1,2 ORDER BY 3 DESC`));

    t('5) Tickets de reembolso criados por dia (14d) e quantos entraram no drip');
    tab(await q(`SELECT (created_at AT TIME ZONE 'America/Sao_Paulo')::date dia, count(*)::int abertos,
                        count(*) FILTER (WHERE drip_stage IS NOT NULL)::int no_drip,
                        count(*) FILTER (WHERE source='refund_page')::int pagina, count(*) FILTER (WHERE source<>'refund_page' OR source IS NULL)::int console
                   FROM zapspy_tickets WHERE category='refund' AND created_at > now()-interval '14 days' GROUP BY 1 ORDER BY 1`));

    t('6) O reembolso pedido virou reembolso/chargeback mesmo assim? (tickets refund desde 25/ago x transactions)');
    tab(await q(`WITH tk AS (SELECT lower(email) em, min(created_at) aberto FROM zapspy_tickets WHERE category='refund' AND created_at > '2026-08-25' GROUP BY 1)
                 SELECT count(*)::int pediram,
                        count(*) FILTER (WHERE EXISTS (SELECT 1 FROM transactions tr WHERE lower(tr.email)=tk.em AND lower(tr.status) IN ('refunded','refund') AND tr.updated_at >= tk.aberto))::int reembolsados,
                        count(*) FILTER (WHERE EXISTS (SELECT 1 FROM transactions tr WHERE lower(tr.email)=tk.em AND lower(tr.status) LIKE 'charge%' AND tr.updated_at >= tk.aberto))::int chargeback,
                        count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM transactions tr WHERE lower(tr.email)=tk.em AND (lower(tr.status) IN ('refunded','refund') OR lower(tr.status) LIKE 'charge%') AND tr.updated_at >= tk.aberto))::int segurados_ate_agora
                   FROM tk`));

    t('7) Entrega dos e-mails de suporte (resend_events por tipo, 7d, from de suporte)');
    tab(await q(`SELECT event_type, count(*)::int n FROM resend_events
                  WHERE created_at > now()-interval '7 days' AND (payload::text ILIKE '%suporte@%' OR payload::text ILIKE '%support@%')
                  GROUP BY 1 ORDER BY 2 DESC`));

    t('8) Sentimento e resumo da IA (30d)');
    tab(await q(`SELECT COALESCE(ai_sentiment,'(sem)') sentimento, count(*)::int n FROM zapspy_tickets WHERE created_at > now()-interval '30 days' GROUP BY 1 ORDER BY 2 DESC`));

    t('9) AMOSTRA: ultima msg do cliente -> resposta da IA (agent:IA), 6 casos recentes');
    const am = await q(`SELECT m.ticket_id, m.body ia, m.created_at,
                          (SELECT body FROM zapspy_ticket_messages u WHERE u.ticket_id=m.ticket_id AND u.sender='user' AND u.created_at<m.created_at ORDER BY created_at DESC LIMIT 1) cliente,
                          tk.category, tk.subject
                     FROM zapspy_ticket_messages m JOIN zapspy_tickets tk ON tk.id=m.ticket_id
                    WHERE m.author_email='agent:IA' ORDER BY m.created_at DESC LIMIT 6`);
    for (const r of am) {
        console.log(`\n--- ticket ${r.ticket_id} [${r.category}] ${String(r.subject || '').slice(0, 60)}  (${r.created_at.toISOString().slice(0, 16)})`);
        console.log('CLIENTE: ' + String(r.cliente || '(nada)').replace(/\s+/g, ' ').slice(0, 400));
        console.log('IA     : ' + String(r.ia || '').replace(/\s+/g, ' ').slice(0, 700));
    }

    t('10) Tickets abertos com ultima msg do cliente ha mais de 15 min e sem resposta (a IA deveria ter pego)');
    tab(await q(`SELECT tk.id, tk.protocol, tk.category, tk.status, tk.last_sender, tk.ai_reply_fails, tk.ai_reply_claimed_at,
                        round(extract(epoch FROM now()-tk.updated_at)/60)::int min_parado
                   FROM zapspy_tickets tk WHERE tk.status IN ('open','pending') AND tk.last_sender='user' AND tk.updated_at < now()-interval '15 minutes'
                  ORDER BY tk.updated_at LIMIT 10`));

    c.release(); await p.end();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
