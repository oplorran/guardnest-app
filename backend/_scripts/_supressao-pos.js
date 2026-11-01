'use strict';
// READ-ONLY. As supressoes criadas DEPOIS do remendo sao gente de verdade
// clicando em descadastrar, ou ainda e faxina nossa vazando?
// Criterio: distancia entre o envio e a supressao. Faxina programatica responde
// em segundos; humano leva minutos ou horas pra abrir o e-mail e clicar.
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const q = async (s, p) => (await pool.query(s, p)).rows;
const t = (s) => console.log('\n' + '─'.repeat(74) + '\n' + s + '\n' + '─'.repeat(74));

// O remendo foi pro ar por volta de 2026-09-01 23:46 UTC.
const CORTE = '2026-09-01 23:50:00+00';

(async () => {
    t('DISTÂNCIA envio -> supressão, nas criadas DEPOIS do remendo');
    const r = await q(`
        SELECT count(*)::int n,
               round(percentile_cont(0.5) WITHIN GROUP (ORDER BY seg))::int mediana,
               round(percentile_cont(0.9) WITHIN GROUP (ORDER BY seg))::int p90,
               count(*) FILTER (WHERE seg < 120)::int ate_2min,
               count(*) FILTER (WHERE seg >= 600)::int acima_10min
          FROM (
            SELECT s.email, extract(epoch FROM (s.created_at - max(d.sent_at))) seg
              FROM resend_suppressions s
              JOIN email_dispatch_log d ON d.email = s.email AND d.sent_at < s.created_at
             WHERE s.reason='ac_unsubscribe' AND s.created_at > $1::timestamptz
             GROUP BY s.email, s.created_at) x
         WHERE seg BETWEEN 0 AND 86400`, [CORTE]);
    const x = r[0];
    if (!x || !x.n) { console.log('   nenhuma supressão nova casada com envio ainda'); }
    else {
        console.log('   amostra:            ' + x.n);
        console.log('   mediana:            ' + x.mediana + 's');
        console.log('   percentil 90:       ' + x.p90 + 's');
        console.log('   até 2 minutos:      ' + x.ate_2min + '  (cheiro de faxina nossa)');
        console.log('   acima de 10 min:    ' + x.acima_10min + '  (cheiro de gente de verdade)');
    }

    t('COMPARAÇÃO: as mesmas contas ANTES do remendo (o que sobrou na tabela)');
    const b = await q(`
        SELECT count(*)::int n,
               round(percentile_cont(0.5) WITHIN GROUP (ORDER BY seg))::int mediana,
               count(*) FILTER (WHERE seg < 120)::int ate_2min
          FROM (
            SELECT s.email, extract(epoch FROM (s.created_at - max(d.sent_at))) seg
              FROM resend_suppressions s
              JOIN email_dispatch_log d ON d.email = s.email AND d.sent_at < s.created_at
             WHERE s.reason='ac_unsubscribe' AND s.created_at <= $1::timestamptz
               AND s.created_at > $1::timestamptz - interval '24 hours'
             GROUP BY s.email, s.created_at) x
         WHERE seg BETWEEN 0 AND 86400`, [CORTE]);
    console.log('   amostra: ' + b[0].n + '   mediana: ' + b[0].mediana + 's   até 2 min: ' + b[0].ate_2min);

    t('A marca de faxina está sendo gravada? (tabela ac_self_release)');
    const m = await q(`SELECT count(*)::int n, max(created_at) ultimo FROM ac_self_release`).catch(() => null);
    if (!m) console.log('   tabela ainda não existe');
    else console.log('   registros: ' + m[0].n + '   último: ' + (m[0].ultimo || '(nenhum)'));
    await pool.end();
})().catch(e => { console.error('FATAL', e.message || e); process.exit(1); });
