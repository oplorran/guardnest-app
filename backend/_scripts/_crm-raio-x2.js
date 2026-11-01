'use strict';
// READ-ONLY. Complemento do raio-x do CRM: estagios do drip, entrega dos e-mails
// de suporte, idioma da resposta x idioma do cliente, retencao.
const { Pool } = require('pg');
const p = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false }, max: 1 });
const t = (s) => console.log('\n=== ' + s + ' ===');
const tab = (r) => console.table(r);
(async () => {
    const c = await p.connect();
    await c.query(`SET statement_timeout='60s'`);
    const q = async (s, a = []) => { try { return (await c.query(s, a)).rows; } catch (e) { return [{ ERRO: e.message.slice(0, 160) }]; } };

    t('4) Esteira de reembolso por estagio do drip (todos os tickets refund)');
    tab(await q(`SELECT COALESCE(drip_stage::text,'(sem drip)') estagio, status, count(*)::int n,
                        count(*) FILTER (WHERE retention_offer_credits IS NOT NULL)::int com_oferta,
                        count(*) FILTER (WHERE retention_accepted_at IS NOT NULL)::int aceitou,
                        count(*) FILTER (WHERE retention_declined_at IS NOT NULL)::int recusou,
                        count(*) FILTER (WHERE drip_fails>0)::int falhas,
                        round(avg(extract(epoch FROM now()-created_at)/86400)::numeric,1) idade_dias
                   FROM zapspy_tickets WHERE category='refund' GROUP BY 1,2 ORDER BY 1,2`));

    t('4b) E-mails do drip por dia (agent:Drip) e do D0 automatico');
    tab(await q(`SELECT (created_at AT TIME ZONE 'America/Sao_Paulo')::date dia, author_email, count(*)::int n
                   FROM zapspy_ticket_messages WHERE author_email IN ('agent:Drip','agent:IA') OR author_email IS NULL
                    AND sender='staff' GROUP BY 1,2 ORDER BY 1,2`));

    t('7) Entrega dos e-mails de suporte no Resend (7d) — por from');
    tab(await q(`SELECT raw->'data'->>'from' remetente, event_type, count(*)::int n
                   FROM resend_events WHERE created_at > now()-interval '7 days'
                    AND (raw->'data'->>'from' ILIKE '%suporte%' OR raw->'data'->>'from' ILIKE '%support%' OR raw->'data'->>'subject' ILIKE '%REF-%' OR raw->'data'->>'subject' ILIKE '%TK-%')
                  GROUP BY 1,2 ORDER BY 1,3 DESC`));

    t('7b) Assuntos de suporte no Resend (7d): enviados x entregues x abertos');
    tab(await q(`WITH m AS (SELECT raw->'data'->>'email_id' id, left(raw->'data'->>'subject',40) assunto,
                                   bool_or(event_type='email.delivered') entregue, bool_or(event_type='email.opened') abriu,
                                   bool_or(event_type='email.bounced') bounce, bool_or(event_type='email.complained') spam
                              FROM resend_events WHERE created_at > now()-interval '7 days'
                               AND (raw->'data'->>'subject' ILIKE '%REF-%' OR raw->'data'->>'subject' ILIKE '%TK-%' OR raw->'data'->>'subject' ILIKE '%refund%' OR raw->'data'->>'subject' ILIKE '%reembolso%')
                             GROUP BY 1,2)
                 SELECT assunto, count(*)::int enviados, count(*) FILTER (WHERE entregue)::int entregues, count(*) FILTER (WHERE abriu)::int abertos,
                        count(*) FILTER (WHERE bounce)::int bounce, count(*) FILTER (WHERE spam)::int spam
                   FROM m GROUP BY 1 ORDER BY 2 DESC LIMIT 15`));

    t('11) Idioma gravado no ticket x idioma que parece na msg do cliente (amostra refund_page 7d)');
    tab(await q(`SELECT language, count(*)::int n FROM zapspy_tickets WHERE created_at > now()-interval '7 days' GROUP BY 1 ORDER BY 2 DESC`));

    t('12) Retencao: ofertas feitas, aceitas, recusadas (30d)');
    tab(await q(`SELECT count(*) FILTER (WHERE retention_offer_credits IS NOT NULL)::int ofertas,
                        count(*) FILTER (WHERE retention_accepted_at IS NOT NULL)::int aceitas,
                        count(*) FILTER (WHERE retention_declined_at IS NOT NULL)::int recusadas,
                        round(avg(retention_offer_credits)::numeric,0) media_creditos
                   FROM zapspy_tickets WHERE category='refund' AND created_at > now()-interval '30 days'`));

    t('13) Compradores com ticket (30d): quantos NUNCA compraram credito (alvo pra IA vender credito)');
    tab(await q(`WITH tk AS (SELECT DISTINCT lower(email) em FROM zapspy_tickets WHERE created_at > now()-interval '30 days' AND category<>'refund')
                 SELECT count(*)::int com_ticket,
                        count(*) FILTER (WHERE EXISTS (SELECT 1 FROM zapspy_recharges r WHERE lower(r.email)=tk.em AND r.status='paid'))::int ja_recarregou,
                        count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM zapspy_recharges r WHERE lower(r.email)=tk.em AND r.status='paid'))::int nunca_recarregou
                   FROM tk`));

    t('14) Tempo ate a 1a resposta (humano ou IA), tickets 7d');
    tab(await q(`WITH f AS (SELECT tk.id, tk.created_at,
                                  (SELECT min(created_at) FROM zapspy_ticket_messages m WHERE m.ticket_id=tk.id AND m.sender='staff' AND m.author_email<>'agent:Drip') primeira
                             FROM zapspy_tickets tk WHERE tk.created_at > now()-interval '7 days')
                 SELECT count(*)::int tickets, count(primeira)::int respondidos,
                        round(percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM primeira-created_at)/60)::numeric,0) mediana_min,
                        round(percentile_cont(0.9) WITHIN GROUP (ORDER BY extract(epoch FROM primeira-created_at)/60)::numeric,0) p90_min
                   FROM f`));

    c.release(); await p.end();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
