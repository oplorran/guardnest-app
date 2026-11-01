'use strict';
// READ-ONLY. Duas perguntas do Pablo:
//   1) quem teve venda recusada ja recebe os disparos normais?
//   2) por que a base inteira nao recebe disparo?
// Nada aqui escreve, envia ou altera configuracao.
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const q = async (s, p = []) => { try { return (await pool.query(s, p)).rows; } catch (e) { return [{ ERRO: e.message }]; } };
const t = (s) => console.log('\n' + '='.repeat(74) + '\n ' + s + '\n' + '='.repeat(74));
const p = (r) => r.forEach(x => console.log('  ' + Object.entries(x).map(([k, v]) => `${k}=${String(v).slice(0, 70)}`).join('  ')));

const CRED = `(COALESCE(body->'product'->>'name', body->>'productName','') ~* 'Spy App Credits|Gram Detect credits|Cr.ditos Gram|Console Boost')`;
const RECUSA = `body->>'sale_status_enum' IN ('5','6') AND body->>'sale_status_detail' IS NOT NULL
                AND COALESCE(body->>'sale_status_enum_key','') <> 'approved'`;

// Resolve o e-mail do checkout (com bump) de volta pro e-mail real do lead.
const REAL = `
    WITH r AS (
        SELECT DISTINCT lower(body->'customer'->>'email') em
          FROM postback_logs
         WHERE created_at > now()-interval '30 days' AND ${RECUSA} AND NOT ${CRED}
           AND body->'customer'->>'email' IS NOT NULL
    ), rr AS (
        SELECT r.em, COALESCE(
            (SELECT lower(c.email_original) FROM checkout_email_pairs c WHERE lower(c.email_checkout)=r.em LIMIT 1),
            (SELECT lower(l.email) FROM leads l WHERE lower(l.email_checkout)=r.em LIMIT 1),
            (SELECT lower(i.email) FROM insta_stalker_leads i WHERE lower(i.email_checkout)=r.em LIMIT 1),
            (SELECT lower(l.email) FROM leads l WHERE lower(l.email)=r.em LIMIT 1),
            (SELECT lower(i.email) FROM insta_stalker_leads i WHERE lower(i.email)=r.em LIMIT 1)
        ) AS email FROM r
    )`;

(async () => {
    t('1) O RECUSADO JA RECEBE NOSSOS DISPAROS? (877 pessoas, 30d)');
    console.log('   O disparo vai pro e-mail REAL; a PerfectPay guarda o e-mail com bump.');
    console.log('   Por isso resolvo o real antes de cruzar com o log de envio.\n');
    p(await q(`${REAL}
        SELECT CASE WHEN rr.email IS NULL THEN 'z. nao consegui resolver o e-mail real'
                    WHEN d.email IS NOT NULL THEN 'a. JA recebe disparo (algum e-mail em 30d)'
                    ELSE 'b. NAO recebeu nada em 30d' END situacao,
               count(*)::int pessoas
          FROM rr LEFT JOIN LATERAL (
              SELECT 1 email FROM email_dispatch_log e
               WHERE lower(e.email)=rr.email AND e.status='sent'
                 AND e.sent_at > now()-interval '30 days' LIMIT 1
          ) d ON true
         GROUP BY 1 ORDER BY 1`));

    t('2) QUEM NAO RECEBE, POR QUE NAO RECEBE?');
    console.log('   Motivos em ordem de precedencia (o primeiro que bate manda).\n');
    p(await q(`${REAL}
        , n AS (
            SELECT rr.email FROM rr
             WHERE rr.email IS NOT NULL
               AND NOT EXISTS (SELECT 1 FROM email_dispatch_log e WHERE lower(e.email)=rr.email
                                AND e.status='sent' AND e.sent_at > now()-interval '30 days')
        )
        SELECT CASE
          WHEN EXISTS (SELECT 1 FROM transactions x WHERE lower(x.email)=n.email AND x.status='approved')
            THEN '1. ja comprou depois (excluido de proposito)'
          WHEN EXISTS (SELECT 1 FROM global_blocks g WHERE g.active AND lower(g.email)=n.email)
            THEN '2. bloqueio global (descadastro/reclamacao)'
          WHEN EXISTS (SELECT 1 FROM resend_suppressions s WHERE s.email=n.email)
            THEN '3. supressao do Resend (bounce/spam)'
          WHEN EXISTS (SELECT 1 FROM email_validation v WHERE v.email=n.email AND v.sendable=false)
            THEN '4. MillionVerifier reprovou'
          WHEN NOT EXISTS (SELECT 1 FROM leads l WHERE lower(l.email)=n.email)
           AND NOT EXISTS (SELECT 1 FROM insta_stalker_leads i WHERE lower(i.email)=n.email)
            THEN '5. NAO esta na base de leads (so existe na PerfectPay)'
          WHEN NOT EXISTS (SELECT 1 FROM leads l WHERE lower(l.email)=n.email
                            AND l.funnel_language IS NOT NULL AND l.funnel_language <> '')
           AND NOT EXISTS (SELECT 1 FROM insta_stalker_leads i WHERE lower(i.email)=n.email)
            THEN '6. na base mas SEM idioma de funil (fica fora da fila)'
          ELSE '7. elegivel — so nao chegou a vez dele na fila'
        END motivo, count(*)::int pessoas
          FROM n GROUP BY 1 ORDER BY 1`));

    t('3) A BASE INTEIRA: quantos recebem e quantos nunca recebem');
    console.log('   Toda a base de leads (ZapSpy + InstaSpy), sem recorte de recusa.\n');
    p(await q(`
        WITH base AS (
            SELECT DISTINCT lower(email) email FROM leads WHERE email IS NOT NULL AND email <> ''
            UNION
            SELECT DISTINCT lower(email) FROM insta_stalker_leads WHERE email IS NOT NULL AND email <> ''
        )
        SELECT count(*)::int base_total,
               count(*) FILTER (WHERE d.email IS NOT NULL)::int recebeu_30d,
               count(*) FILTER (WHERE d.email IS NULL)::int nunca_em_30d,
               round(100.0*count(*) FILTER (WHERE d.email IS NOT NULL)/greatest(count(*),1),1) pct_coberto
          FROM base b LEFT JOIN LATERAL (
              SELECT 1 email FROM email_dispatch_log e
               WHERE lower(e.email)=b.email AND e.status='sent'
                 AND e.sent_at > now()-interval '30 days' LIMIT 1
          ) d ON true`));

    t('4) DOS QUE NUNCA RECEBERAM EM 30d — por que? (amostra da base toda)');
    p(await q(`
        WITH base AS (
            SELECT DISTINCT lower(email) email FROM leads WHERE email IS NOT NULL AND email <> ''
            UNION
            SELECT DISTINCT lower(email) FROM insta_stalker_leads WHERE email IS NOT NULL AND email <> ''
        ), n AS (
            SELECT b.email FROM base b
             WHERE NOT EXISTS (SELECT 1 FROM email_dispatch_log e WHERE lower(e.email)=b.email
                                AND e.status='sent' AND e.sent_at > now()-interval '30 days')
        )
        SELECT CASE
          WHEN EXISTS (SELECT 1 FROM transactions x WHERE lower(x.email)=n.email AND x.status='approved')
            THEN '1. comprador (excluido de proposito)'
          WHEN EXISTS (SELECT 1 FROM global_blocks g WHERE g.active AND lower(g.email)=n.email)
            THEN '2. bloqueio global'
          WHEN EXISTS (SELECT 1 FROM resend_suppressions s WHERE s.email=n.email)
            THEN '3. supressao do Resend'
          WHEN EXISTS (SELECT 1 FROM email_validation v WHERE v.email=n.email AND v.sendable=false)
            THEN '4. MillionVerifier reprovou'
          WHEN NOT EXISTS (SELECT 1 FROM email_validation v WHERE v.email=n.email)
            THEN '5. NUNCA validado no MillionVerifier'
          ELSE '6. elegivel — fila nao alcancou'
        END motivo, count(*)::int pessoas
          FROM n GROUP BY 1 ORDER BY 1`));

    await pool.end();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
