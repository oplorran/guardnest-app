'use strict';
// READ-ONLY. A PerfectPay devolve o utm_source que a página de recovery manda?
// Se devolve, a lógica de restaurar atribuição deveria pegar — e não pega.
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const q = async (s, p) => (await pool.query(s, p)).rows;
const t = (s) => console.log('\n' + '─'.repeat(76) + '\n' + s + '\n' + '─'.repeat(76));

(async () => {
    t('utm_source que chega nos webhooks (14 dias)');
    const a = await q(`
        SELECT coalesce(nullif(body->'metadata'->>'utm_source',''),'(vazio/ausente)') utm,
               count(*)::int n
          FROM postback_logs
         WHERE content_type='perfectpay_webhook' AND created_at > now()-interval '14 days'
         GROUP BY 1 ORDER BY 2 DESC LIMIT 25`);
    for (const x of a) console.log('   ' + String(x.utm).slice(0, 46).padEnd(48) + String(x.n).padStart(6));

    t('algum webhook com utm de recovery/remarketing?');
    const b = await q(`
        SELECT body->'metadata'->>'utm_source' utm, body->>'sale_status_enum' st, count(*)::int n
          FROM postback_logs
         WHERE content_type='perfectpay_webhook' AND created_at > now()-interval '30 days'
           AND (body->'metadata'->>'utm_source' ILIKE '%recovery%'
             OR body->'metadata'->>'utm_source' ILIKE '%remarket%'
             OR body->'metadata'->>'utm_source' ILIKE '%email%')
         GROUP BY 1,2 ORDER BY 3 DESC LIMIT 20`);
    if (!b.length) console.log('   NENHUM — a PerfectPay nao esta devolvendo esses utm');
    for (const x of b) console.log('   ' + String(x.utm).slice(0, 40).padEnd(42) + 'status=' + x.st + '  ' + x.n);

    t('o campo metadata existe mesmo? (amostra dos campos)');
    const c = await q(`
        SELECT jsonb_object_keys(body->'metadata') k, count(*)::int n
          FROM postback_logs
         WHERE content_type='perfectpay_webhook' AND created_at > now()-interval '7 days'
           AND jsonb_typeof(body->'metadata')='object'
         GROUP BY 1 ORDER BY 2 DESC LIMIT 20`);
    console.log('   ' + (c.map(x => x.k + '(' + x.n + ')').join(', ') || '(metadata vazio em todos)'));

    t('e o src=ac_recovery? aparece em algum lugar do payload?');
    const d = await q(`
        SELECT count(*)::int n FROM postback_logs
         WHERE content_type='perfectpay_webhook' AND created_at > now()-interval '30 days'
           AND body::text ILIKE '%ac_recovery%'`);
    console.log('   webhooks contendo "ac_recovery" em qualquer campo: ' + d[0].n);
    await pool.end();
})().catch(e => { console.error('FATAL', e.message || e); process.exit(1); });
