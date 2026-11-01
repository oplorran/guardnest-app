'use strict';
// READ-ONLY. Três dúvidas do diagnóstico anterior:
//  a) os 8.228 'scheduled' são fila futura normal ou estão travados?
//  b) funnel_abandon/sale_cancelled/checkout_abandon dão ZERO clique — é
//     performance ruim ou o link deles não passa pelo rastreador?
//  c) as supressões de ago/set são importação do ActiveCampaign ou gente
//     descadastrando agora?
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const q = async (s, p) => (await pool.query(s, p)).rows;
const t = (s) => console.log('\n' + '─'.repeat(74) + '\n' + s + '\n' + '─'.repeat(74));
const tab = (rows) => { if (!rows.length) return console.log('   (vazio)');
    for (const r of rows) console.log('   ' + Object.entries(r).map(([k, v]) => k + '=' + v).join('  ')); };

(async () => {
    t('a) OS "SCHEDULED": fila futura ou travados?');
    tab(await q(`
        SELECT category,
               count(*)::int total,
               count(*) FILTER (WHERE scheduled_for IS NULL)::int sem_data,
               count(*) FILTER (WHERE scheduled_for > now())::int futuro,
               count(*) FILTER (WHERE scheduled_for <= now())::int VENCIDO,
               min(scheduled_for) mais_antigo
          FROM email_dispatch_log
         WHERE status='scheduled'
         GROUP BY 1 ORDER BY 2 DESC`));

    t('b) ZERO CLIQUE: essas categorias já tiveram clique ALGUM DIA?');
    tab(await q(`
        SELECT t.category,
               min(t.created_at)::date desde,
               count(distinct t.track_id)::int rastreados,
               count(distinct e.track_id) FILTER (WHERE e.event_type='click')::int cliques_total,
               count(distinct e.track_id) FILTER (WHERE e.event_type='open')::int aberturas_total
          FROM email_tracking t
          LEFT JOIN email_tracking_events e ON e.track_id=t.track_id
         WHERE t.category IN ('funnel_abandon','sale_cancelled','checkout_abandon',
                              'blast_recovery_v4','blast_recovery_v2')
         GROUP BY 1 ORDER BY 3 DESC`));

    console.log('\n   quem manda cada categoria (coluna sender):');
    tab(await q(`
        SELECT category, coalesce(sender,'(nulo)') sender, count(*)::int n
          FROM email_dispatch_log
         WHERE coalesce(sent_at,created_at) > now()-interval '7 days'
         GROUP BY 1,2 ORDER BY 3 DESC LIMIT 14`));

    console.log('\n   essas categorias aparecem nos eventos do Resend?');
    tab(await q(`
        SELECT count(*)::int eventos_resend_7d,
               count(distinct email_to)::int destinatarios
          FROM resend_events WHERE created_at > now()-interval '7 days'`));

    t('c) SUPRESSÕES: importação antiga ou descadastro novo?');
    tab(await q(`
        SELECT created_at::date dia, reason, count(*)::int n
          FROM resend_suppressions WHERE created_at > now()-interval '10 days'
         GROUP BY 1,2 ORDER BY 1 DESC, 3 DESC`));

    console.log('\n   base real disponível hoje (leads validos menos suprimidos):');
    tab(await q(`
        SELECT (SELECT count(*)::int FROM email_validation WHERE status='valid') validos,
               (SELECT count(*)::int FROM resend_suppressions) suprimidos,
               (SELECT count(*)::int FROM email_validation v WHERE v.status='valid'
                 AND NOT EXISTS (SELECT 1 FROM resend_suppressions s
                                  WHERE lower(s.email)=lower(v.email))) mailavel`));
    await pool.end();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
