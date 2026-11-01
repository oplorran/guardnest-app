'use strict';
// READ-ONLY. A supressao veio ANTES do envio (bug: mandamos pra quem ja sabiamos
// estar morto) ou DEPOIS (normal: o bounce criou a supressao)? Sem isso a
// conclusao anterior e circular.
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const q = async (s, p) => (await pool.query(s, p)).rows;
const t = (s) => console.log('\n' + '─'.repeat(76) + '\n' + s + '\n' + '─'.repeat(76));

(async () => {
    t('colunas de resend_suppressions');
    const c = await q(`SELECT column_name, data_type FROM information_schema.columns
                        WHERE table_name='resend_suppressions' ORDER BY ordinal_position`);
    console.log('   ' + c.map(x => x.column_name).join(', '));

    t('ORDEM: supressao antes ou depois do bounce?');
    const r = await q(`
        WITH bo AS (
          SELECT lower(raw->'data'->'to'->>0) email, min(created_at) bounce_em
            FROM resend_events
           WHERE event_type='email.bounced' AND created_at > now()-interval '14 days'
             AND lower(raw->'data'->>'from') LIKE '%agenciagram%'
           GROUP BY 1
        )
        SELECT count(*)::int total,
               count(*) FILTER (WHERE s.created_at < bo.bounce_em - interval '1 minute')::int antes,
               count(*) FILTER (WHERE s.created_at BETWEEN bo.bounce_em - interval '1 minute'
                                                       AND bo.bounce_em + interval '5 minutes')::int junto,
               count(*) FILTER (WHERE s.created_at > bo.bounce_em + interval '5 minutes')::int depois,
               count(*) FILTER (WHERE s.created_at IS NULL)::int sem_registro
          FROM bo LEFT JOIN resend_suppressions s ON s.email = bo.email`);
    const x = r[0];
    console.log('   total de endereços que deram bounce: ' + x.total);
    console.log('   suprimidos ANTES do bounce:          ' + x.antes + '   <- se >0, mandamos pra quem ja era morto');
    console.log('   suprimidos JUNTO com o bounce:       ' + x.junto + '   <- normal, o bounce criou a supressao');
    console.log('   suprimidos DEPOIS:                   ' + x.depois);
    console.log('   sem registro de supressao:           ' + x.sem_registro);

    t('o envio respeita a supressao? (quantos envios foram BLOQUEADOS por ela)');
    const s = await q(`
        SELECT count(*)::int n FROM resend_suppressions WHERE created_at > now()-interval '14 days'`);
    console.log('   supressoes criadas nos ultimos 14 dias: ' + s[0].n);
    const tot = await q(`SELECT count(*)::int n FROM resend_suppressions`);
    console.log('   total na lista de supressao: ' + tot[0].n);

    t('BOUNCE do transacional acesso@xaimonitor (entrega de compra paga)');
    const a = await q(`
        SELECT (created_at AT TIME ZONE 'America/Sao_Paulo')::date dia,
               count(*) FILTER (WHERE event_type IN ('email.sent','email.delivered'))::int env,
               count(*) FILTER (WHERE event_type='email.bounced')::int bo
          FROM resend_events
         WHERE created_at > now()-interval '10 days'
           AND lower(raw->'data'->>'from') LIKE '%acesso@xaimonitor%'
         GROUP BY 1 ORDER BY 1 DESC`);
    for (const y of a) console.log('   ' + y.dia.toISOString().slice(0, 10) + '   env=' + String(y.env).padStart(4) +
        '  bounce=' + String(y.bo).padStart(3) + ' (' + (y.env ? (100 * y.bo / y.env).toFixed(1) : '0') + '%)');
    await pool.end();
})().catch(e => { console.error('FATAL', e.message || e); process.exit(1); });
