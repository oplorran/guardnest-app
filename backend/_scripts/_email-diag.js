'use strict';
// READ-ONLY. Diagnóstico de e-mail: por que metade não sai, qual a reputação
// real (bounce/spam), e o tamanho do estrago das supressões.
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const q = async (s, p) => (await pool.query(s, p)).rows;
const t = (s) => console.log('\n' + '─'.repeat(74) + '\n' + s + '\n' + '─'.repeat(74));
const tab = (rows) => { if (!rows.length) return console.log('   (vazio)');
    for (const r of rows) console.log('   ' + Object.entries(r).map(([k, v]) => k + '=' + v).join('  ')); };

(async () => {
    t('1. POR QUE METADE NÃO SAI — status no email_dispatch_log (7d)');
    tab(await q(`
        SELECT status, count(*)::int n,
               round(100.0*count(*)/sum(count(*)) OVER (),1) pct
          FROM email_dispatch_log
         WHERE coalesce(sent_at,created_at) > now()-interval '7 days'
         GROUP BY 1 ORDER BY 2 DESC`));

    console.log('\n   por categoria, só o que NÃO saiu:');
    tab(await q(`
        SELECT category, status, count(*)::int n
          FROM email_dispatch_log
         WHERE coalesce(sent_at,created_at) > now()-interval '7 days'
           AND status <> 'sent'
         GROUP BY 1,2 ORDER BY 3 DESC LIMIT 15`));

    t('2. REPUTAÇÃO — eventos reais do Resend (14 dias)');
    tab(await q(`
        SELECT event_type, count(*)::int n,
               count(*) FILTER (WHERE created_at > now()-interval '7 days')::int ult7
          FROM resend_events WHERE created_at > now()-interval '14 days'
         GROUP BY 1 ORDER BY 2 DESC`));

    const r = (await q(`
        SELECT count(*) FILTER (WHERE event_type='email.delivered')::int ent,
               count(*) FILTER (WHERE event_type='email.bounced')::int bou,
               count(*) FILTER (WHERE event_type LIKE '%complain%')::int spam,
               count(*) FILTER (WHERE event_type='email.sent')::int env
          FROM resend_events WHERE created_at > now()-interval '7 days'`))[0];
    const base = Number(r.env) || (Number(r.ent) + Number(r.bou)) || 1;
    console.log('\n   base de envio considerada: ' + base);
    console.log('   taxa de BOUNCE:  ' + (100 * r.bou / base).toFixed(2) + '%   (acima de 5% o provedor suspende)');
    console.log('   taxa de SPAM:    ' + (100 * r.spam / base).toFixed(3) + '%  (acima de 0,1% já é zona de risco)');

    t('3. SUPRESSÕES — quem foi bloqueado e por quê');
    tab(await q(`SELECT reason, count(*)::int n FROM resend_suppressions GROUP BY 1 ORDER BY 2 DESC LIMIT 12`));
    console.log('\n   crescimento por dia (14d):');
    tab(await q(`
        SELECT created_at::date dia, count(*)::int novas
          FROM resend_suppressions WHERE created_at > now()-interval '14 days'
         GROUP BY 1 ORDER BY 1 DESC`));

    const s = (await q(`
        SELECT (SELECT count(*)::int FROM resend_suppressions) sup,
               (SELECT count(distinct lower(email))::int FROM email_dispatch_log) base`))[0];
    console.log('\n   ' + s.sup + ' suprimidos de ' + s.base + ' e-mails já usados = ' +
        (100 * s.sup / Math.max(s.base, 1)).toFixed(0) + '% da base queimada');

    t('4. AQUECIMENTO DOS DOMÍNIOS DE DISPARO');
    tab(await q(`SELECT from_email, active, warmup_day, last_note FROM resend_blast_domains ORDER BY from_email`));

    t('5. ENGAJAMENTO POR CATEGORIA (cliques rastreados, 7d)');
    tab(await q(`
        SELECT t.category, count(distinct t.track_id)::int enviados,
               count(distinct e.track_id) FILTER (WHERE e.event_type='click')::int cliques,
               round(100.0*count(distinct e.track_id) FILTER (WHERE e.event_type='click')
                     /greatest(count(distinct t.track_id),1),1) pct_clique
          FROM email_tracking t
          LEFT JOIN email_tracking_events e ON e.track_id = t.track_id
         WHERE t.created_at > now()-interval '7 days'
         GROUP BY 1 ORDER BY 2 DESC LIMIT 15`));

    t('6. QUALIDADE DA LISTA (email_validation)');
    tab(await q(`SELECT status, count(*)::int n FROM email_validation GROUP BY 1 ORDER BY 2 DESC LIMIT 10`));

    await pool.end();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
