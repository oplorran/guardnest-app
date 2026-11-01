'use strict';
// READ-ONLY. Quanto da base da pra devolver com seguranca? Criterio conservador:
// bloqueio que aconteceu dentro de uma RAJADA (muita gente na mesma hora) so
// pode ser maquina — pessoa nao se descadastra em bloco. Fora das rajadas,
// mantem bloqueado, que e o lado seguro.
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const q = async (s, p) => (await pool.query(s, p)).rows;
const t = (s) => console.log('\n' + '─'.repeat(74) + '\n' + s + '\n' + '─'.repeat(74));

(async () => {
    t('bloqueios por hora — separando rajada de gotejar');
    const h = await q(`
        SELECT date_trunc('hour', created_at) hora, count(*)::int n
          FROM resend_suppressions WHERE reason='ac_unsubscribe'
         GROUP BY 1 ORDER BY 2 DESC LIMIT 12`);
    for (const x of h) console.log('   ' + x.hora.toISOString().slice(0, 16).replace('T', ' ') +
        '   ' + String(x.n).padStart(6));

    t('quanto volta em cada critério de rajada');
    for (const lim of [200, 500, 1000]) {
        const r = await q(`
            WITH rajada AS (
                SELECT date_trunc('hour', created_at) hora FROM resend_suppressions
                 WHERE reason='ac_unsubscribe' GROUP BY 1 HAVING count(*) >= $1
            )
            SELECT count(*)::int n FROM resend_suppressions s
             WHERE s.reason='ac_unsubscribe'
               AND date_trunc('hour', s.created_at) IN (SELECT hora FROM rajada)`, [lim]);
        console.log('   horas com ≥ ' + String(lim).padStart(4) + ' bloqueios: devolve ' +
            String(r[0].n).padStart(6) + ' endereços');
    }

    t('desses recuperáveis, quantos são gente boa mesmo?');
    const g = await q(`
        WITH rajada AS (
            SELECT date_trunc('hour', created_at) hora FROM resend_suppressions
             WHERE reason='ac_unsubscribe' GROUP BY 1 HAVING count(*) >= 500
        ), rec AS (
            SELECT s.email FROM resend_suppressions s
             WHERE s.reason='ac_unsubscribe'
               AND date_trunc('hour', s.created_at) IN (SELECT hora FROM rajada)
        )
        SELECT count(*)::int total,
               count(*) FILTER (WHERE EXISTS (SELECT 1 FROM resend_events e
                   WHERE lower(e.raw->'data'->'to'->>0)=rec.email
                     AND e.event_type IN ('email.bounced','email.complained')))::int deu_problema,
               count(*) FILTER (WHERE EXISTS (SELECT 1 FROM leads l
                   WHERE lower(l.email)=rec.email AND l.status='converted'))::int ja_comprou
          FROM rec`);
    console.log('   recuperáveis: ' + g[0].total);
    console.log('   destes, deram bounce/spam de verdade (NÃO devolver): ' + g[0].deu_problema);
    console.log('   destes, já são compradores: ' + g[0].ja_comprou);
    await pool.end();
})().catch(e => { console.error('FATAL', e.message || e); process.exit(1); });
