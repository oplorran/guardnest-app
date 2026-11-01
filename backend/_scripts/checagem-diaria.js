'use strict';
/**
 * CHECAGEM DIÁRIA — roda todas as medições pendentes de uma vez.
 *
 *   cd backend && node _scripts/checagem-diaria.js
 *
 * Somente leitura. Cada bloco responde uma pergunta da lista de pendências
 * (ver PENDENCIAS-EMAIL.md na raiz do repo). Os limiares de decisão estão
 * escritos junto de cada bloco pra não depender de memória.
 */
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const q = async (s, p) => (await pool.query(s, p)).rows;
const t = (s) => console.log('\n' + '═'.repeat(78) + '\n ' + s + '\n' + '═'.repeat(78));
const TZ = 'America/Sao_Paulo';
const OK = `lower(status) IN ('approved','paid','completed')`;
const VAL = `coalesce(nullif(regexp_replace(value,'[^0-9.]','','g'),'')::numeric,0)`;
// As automações nativas do AC gravam funnel_source='ActiveCampaign' e os
// motores do AC gravam 'ac_*' — nenhum dos dois casa com '%email%'.
const EMAIL_SRC = `(funnel_source ILIKE '%email%' OR funnel_source ILIKE '%activecampaign%' OR funnel_source ILIKE 'ac\\_%')`;

(async () => {
    t('1) VENDAS — o número que manda');
    console.log('   A coluna `transactions` NÃO tem venda de crédito desde 30/ago: o');
    console.log('   postbacks.js encerra a recarga antes de gravar, de propósito (crédito');
    console.log('   não é aquisição e não pode otimizar campanha). Isso escondia ~25% do');
    console.log('   faturamento. A coluna `credito` abaixo repõe, lida do postback cru.');
    console.log('   Só USD — moeda local fica de fora porque sale_amount mistura moedas.\n');
    for (const r of await q(`
        WITH v AS (
            SELECT (created_at AT TIME ZONE $1)::date dia, count(*)::int vendas,
                   round(sum(${VAL}))::int receita
              FROM transactions WHERE ${OK} AND created_at > now() - interval '8 days'
             GROUP BY 1
        ), c AS (
            SELECT (created_at AT TIME ZONE $1)::date dia,
                   count(DISTINCT COALESCE(body->>'code', body->>'transactionCode'))::int vendas,
                   round(sum(NULLIF(body->>'sale_amount','')::numeric))::int receita
              FROM postback_logs
             WHERE body->>'sale_status_enum_key'='approved'
               AND COALESCE(body->'product'->>'name', body->>'productName','')
                   ~* 'Spy App Credits|Gram Detect credits|Cr.ditos Gram|Console Boost|^CU[0-9]'
               AND COALESCE(body->>'currency_enum_key','USD')='USD'
               AND created_at > now() - interval '8 days'
             GROUP BY 1
        )
        SELECT COALESCE(v.dia,c.dia) dia,
               COALESCE(v.vendas,0) vendas, COALESCE(v.receita,0) receita,
               COALESCE(c.vendas,0) cred_vendas, COALESCE(c.receita,0) cred_receita
          FROM v FULL JOIN c ON c.dia=v.dia ORDER BY 1 DESC`, [TZ])) {
        const total = r.receita + r.cred_receita;
        console.log('   ' + r.dia.toISOString().slice(0, 10) + '   vendas=' + String(r.vendas).padStart(4) +
            '   receita=US$ ' + String(r.receita).padStart(6) +
            '   + credito=US$ ' + String(r.cred_receita).padStart(5) + ' (' + String(r.cred_vendas).padStart(3) + ')' +
            '   TOTAL=US$ ' + String(total).padStart(6));
    }
    console.log('\n   Ressalva: postback_logs só existe desde 28/ago, e em 28-29/ago o');
    console.log('   crédito ainda entrava nas DUAS fontes — nesses dois dias o TOTAL');
    console.log('   conta em dobro. De 30/ago em diante o número está limpo.');

    t('2) VENDAS POR E-MAIL — o efeito das mudanças');
    console.log('   Inclui os nossos motores (email_blast*) E as automações nativas do');
    console.log('   AC (ActiveCampaign, ac_*), que só passaram a ser etiquetadas em 2/set.');
    for (const r of await q(`
        SELECT (created_at AT TIME ZONE $1)::date dia, count(*)::int vendas,
               round(sum(${VAL}))::int receita
          FROM transactions WHERE ${OK} AND ${EMAIL_SRC}
           AND created_at > now() - interval '8 days'
         GROUP BY 1 ORDER BY 1 DESC`, [TZ]))
        console.log('   ' + r.dia.toISOString().slice(0, 10) + '   vendas=' + String(r.vendas).padStart(3) +
            '   receita=US$ ' + String(r.receita).padStart(5));

    t('3) ABERTURA — O PONTO DE VIGILÂNCIA. Caiu de ~20% pra ~3% em 1º/set.');
    console.log('   Se seguir abaixo de 5% com volume alto, recuar o teto diário.');
    console.log('   (o teto vive em app_settings.blast_daily_max)');
    console.log('   Fonte: webhook do Resend (relato do provedor), agrupado por COORTE —');
    console.log('   o dia é o do ENVIO e a abertura conta em qualquer momento depois.');
    console.log('   NÃO usar email_tracking aqui: ele cobre 13% dos envios e reporta 92%');
    console.log('   de abertura no blast frio, o que é impossível — é amostra enviesada.');
    console.log('   Limitação: só enxerga o que sai pelo Resend. O que sai pelo AC não\n   aparece nesta tabela.\n');
    for (const r of await q(`
        WITH msg AS (
            SELECT raw->'data'->>'email_id' AS id,
                   min(created_at) FILTER (WHERE event_type IN ('email.sent','email.delivered')) AS enviado,
                   bool_or(event_type='email.opened') AS abriu
              FROM resend_events
             WHERE created_at > now() - interval '9 days' AND raw->'data'->>'email_id' IS NOT NULL
             GROUP BY 1
        )
        SELECT (enviado AT TIME ZONE $1)::date dia, count(*)::int enviados,
               count(*) FILTER (WHERE abriu)::int abriram
          FROM msg WHERE enviado IS NOT NULL
         GROUP BY 1 ORDER BY 1 DESC LIMIT 8`, [TZ])) {
        const pct = r.enviados ? (100 * r.abriram / r.enviados).toFixed(1) : '0';
        const hoje = new Date().toLocaleDateString('en-CA', { timeZone: TZ });
        const parcial = r.dia.toISOString().slice(0, 10) === hoje ? '  (dia em curso — ainda sobe)' : '';
        const alerta = r.enviados > 3000 && (r.abriram / r.enviados) < 0.05 ? '  <-- ABAIXO DE 5%' : '';
        console.log('   ' + r.dia.toISOString().slice(0, 10) + '   enviados=' + String(r.enviados).padStart(6) +
            '   abriram=' + String(r.abriram).padStart(5) + '   (' + pct + '%)' + alerta + parcial);
    }

    t('4) FILA — a cota está indo pro lead bom?');
    for (const r of await q(`
        SELECT (d.sent_at AT TIME ZONE $1)::date dia, coalesce(d.email_num,0) num,
               count(*) FILTER (WHERE dv.email IS NOT NULL)::int devolvidos,
               count(*)::int total
          FROM email_dispatch_log d
          LEFT JOIN resend_suppressions_devolvidos dv ON dv.email = d.email
         WHERE d.status='sent' AND d.category LIKE 'blast%' AND d.sent_at > now() - interval '3 days'
         GROUP BY 1,2 ORDER BY 1 DESC, 2`, [TZ])) {
        const pct = r.total ? (100 * r.devolvidos / r.total).toFixed(0) : '0';
        console.log('   ' + r.dia.toISOString().slice(0, 10) + '   e-mail #' + r.num +
            '   total=' + String(r.total).padStart(6) + '   devolvidos=' + String(r.devolvidos).padStart(6) +
            ' (' + pct + '%)');
    }

    t('5) CONVERSÃO por número de e-mail (o follow-up virou venda?)');
    for (const r of await q(`
        SELECT d.email_num num, count(DISTINCT d.email)::int receberam,
               count(DISTINCT x.email)::int compraram
          FROM email_dispatch_log d
          LEFT JOIN transactions x ON lower(x.email)=d.email AND lower(x.status) IN ('approved','paid','completed')
               AND x.created_at BETWEEN d.sent_at AND d.sent_at + interval '3 days'
         WHERE d.category LIKE 'blast_recovery_v4%' AND d.status='sent'
           AND d.sent_at > now() - interval '3 days'
         GROUP BY 1 ORDER BY 1`)) {
        const pct = r.receberam ? (100 * r.compraram / r.receberam).toFixed(3) : '0';
        console.log('   e-mail #' + r.num + '   receberam=' + String(r.receberam).padStart(6) +
            '   compraram=' + String(r.compraram).padStart(4) + '   (' + pct + '%)');
    }

    t('5b) FILA DO FOLLOW-UP — tem abridor esperando o #2?');
    console.log('   Se "prontos" for grande e o #2 do bloco 4 sair quase zerado, o piloto');
    console.log('   automático continua escolhendo o #1 quase sempre: subir FOLLOWUP_PCT.\n');
    const f = await q(`
        WITH prev AS (
            SELECT lower(email) email, max(sent_at) sent_at FROM email_dispatch_log
             WHERE category LIKE 'blast_recovery_v4%' AND email_num=1 AND status='sent' GROUP BY 1
        ), opens AS (
            SELECT DISTINCT lower(tr.email) email FROM email_tracking_events e
              JOIN email_tracking tr ON tr.track_id=e.track_id
             WHERE e.event_type='open' AND e.created_at > now() - interval '30 days'
        ), ja2 AS (
            SELECT DISTINCT lower(email) email FROM email_dispatch_log
             WHERE category LIKE 'blast_recovery_v4%' AND email_num=2
        )
        SELECT count(*)::int abridores,
               count(*) FILTER (WHERE j.email IS NULL AND pv.sent_at <= now() - interval '24 hours')::int prontos
          FROM prev pv JOIN opens o ON o.email=pv.email LEFT JOIN ja2 j ON j.email=pv.email`);
    console.log('   abridores do #1 (30d)=' + f[0].abridores + '   prontos pro #2 agora=' + f[0].prontos);

    t('6) DOMÍNIOS DO RESEND — o agenciagram saiu do piso de 50/dia?');
    for (const d of await q(`SELECT from_email, warmup_day, active, last_note
                               FROM resend_blast_domains ORDER BY added_at`)) {
        console.log('   ' + d.from_email.padEnd(24) + 'dia=' + String(d.warmup_day).padStart(2) + '  ativo=' + d.active);
        console.log('      ' + (d.last_note || '(sem avaliação)').slice(0, 165));
    }

    t('7) QUEIMA DE LEAD — o conserto continua segurando?');
    const s = await q(`
        SELECT count(*)::int marcados,
               count(*) FILTER (WHERE EXISTS (SELECT 1 FROM resend_suppressions r
                    WHERE r.email = m.email AND r.reason='ac_unsubscribe'
                      AND r.created_at > now() - interval '24 hours'))::int vazaram
          FROM ac_self_release m WHERE m.at > now() - interval '24 hours'`).catch(() => null);
    if (s) console.log('   desligamentos nossos em 24h: ' + s[0].marcados + '   viraram bloqueio: ' + s[0].vazaram +
        '   (antes do conserto era ~9.000/dia)');

    t('8) VALIDAÇÃO — cobertura da base');
    const v = await q(`
        SELECT count(*)::int base,
               count(*) FILTER (WHERE EXISTS (SELECT 1 FROM email_validation e WHERE e.email=b.email))::int validados,
               count(*) FILTER (WHERE EXISTS (SELECT 1 FROM email_validation e
                    WHERE e.email=b.email AND e.status='valid'))::int confirmados
          FROM (SELECT DISTINCT lower(l.email) email FROM leads l
                 WHERE coalesce(l.status,'') <> 'converted' AND l.email IS NOT NULL AND l.email <> ''
                   AND NOT EXISTS (SELECT 1 FROM resend_suppressions s WHERE s.email=lower(l.email))) b`);
    console.log('   base=' + v[0].base + '   validados=' + v[0].validados +
        '   confirmados=' + v[0].confirmados);
    await pool.end();
})().catch(e => { console.error('FATAL', e.message || e); process.exit(1); });
