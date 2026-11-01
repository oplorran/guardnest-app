'use strict';
// READ-ONLY. Dos 41.779 bloqueados por 'ac_unsubscribe', quais dao pra devolver
// com seguranca? So os que casam com um envio NOSSO minutos antes. Quem nao
// casar fica bloqueado — na duvida, respeita o descadastro.
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const q = async (s, p) => (await pool.query(s, p)).rows;
const t = (s) => console.log('\n' + '─'.repeat(74) + '\n' + s + '\n' + '─'.repeat(74));

(async () => {
    t('quantos casam com um envio nosso, por janela');
    for (const min of [5, 15, 30, 60, 180]) {
        const r = await q(`
            SELECT count(DISTINCT s.email)::int n FROM resend_suppressions s
             WHERE s.reason='ac_unsubscribe'
               AND EXISTS (SELECT 1 FROM email_dispatch_log d
                            WHERE lower(d.email)=s.email AND d.status='sent'
                              AND s.created_at BETWEEN d.sent_at AND d.sent_at + ($1 || ' minutes')::interval)`,
            [String(min)]);
        console.log('   suprimido até ' + String(min).padStart(3) + ' min após um envio nosso: ' + r[0].n);
    }

    t('e os que NÃO casam com envio nenhum?');
    const a = await q(`
        SELECT count(*)::int total,
               count(*) FILTER (WHERE NOT EXISTS (
                   SELECT 1 FROM email_dispatch_log d WHERE lower(d.email)=s.email AND d.status='sent'))::int nunca_enviamos
          FROM resend_suppressions s WHERE s.reason='ac_unsubscribe'`);
    console.log('   total ac_unsubscribe: ' + a[0].total);
    console.log('   nunca receberam envio nosso registrado: ' + a[0].nunca_enviamos);

    t('esses "nunca enviamos" vieram de quando? (o log pode ter sido perdido)');
    for (const r of await q(`
        SELECT (s.created_at AT TIME ZONE 'America/Sao_Paulo')::date dia, count(*)::int n
          FROM resend_suppressions s WHERE s.reason='ac_unsubscribe'
           AND NOT EXISTS (SELECT 1 FROM email_dispatch_log d WHERE lower(d.email)=s.email AND d.status='sent')
         GROUP BY 1 ORDER BY 1 DESC LIMIT 10`))
        console.log('   ' + r.dia.toISOString().slice(0, 10) + '   ' + r.n);

    t('confronto: houve DESCADASTRO real registrado em ac_events?');
    const e = await q(`
        SELECT event_type, count(*)::int n FROM ac_events
         WHERE created_at > now()-interval '14 days' GROUP BY 1 ORDER BY 2 DESC LIMIT 10`);
    if (!e.length) console.log('   (ac_events vazia)');
    for (const x of e) console.log('   ' + String(x.event_type).padEnd(24) + x.n);
    await pool.end();
})().catch(e => { console.error('FATAL', e.message || e); process.exit(1); });
