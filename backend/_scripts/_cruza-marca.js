'use strict';
// READ-ONLY. Cada supressao nova: existia marca de faxina no momento em que ela
// foi criada? Se existia, o remendo tem bug. Se nao existia, falta cobrir algum
// caminho que desinscreve sem marcar.
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const q = async (s, p) => (await pool.query(s, p)).rows;

(async () => {
    console.log('\nSUPRESSÕES novas x marca de faxina (janela do remendo = 30 min)\n');
    const rows = await q(`
        SELECT s.email, s.created_at sup, m.at marca,
               CASE WHEN m.email IS NULL THEN 'SEM MARCA'
                    WHEN m.at > s.created_at - interval '30 minutes' AND m.at <= s.created_at + interval '1 minute'
                         THEN 'MARCADA (devia ter sido ignorada)'
                    ELSE 'marca fora da janela' END veredito
          FROM resend_suppressions s
          LEFT JOIN ac_self_release m ON m.email = s.email
         WHERE s.reason='ac_unsubscribe' AND s.created_at > '2026-09-01 23:50:00+00'::timestamptz
         ORDER BY s.created_at DESC`);

    const cont = {};
    for (const r of rows) cont[r.veredito] = (cont[r.veredito] || 0) + 1;
    for (const [k, v] of Object.entries(cont)) console.log('   ' + String(v).padStart(4) + '  ' + k);

    console.log('\n   amostra:\n');
    for (const r of rows.slice(0, 10))
        console.log('   ' + r.email.padEnd(34) + 'sup=' + r.sup.toISOString().slice(11, 19) +
            '  marca=' + (r.marca ? r.marca.toISOString().slice(11, 19) : '   --   ') + '  ' + r.veredito);

    console.log('\nQUANTOS dos marcados nas últimas 2h acabaram suprimidos?\n');
    const a = await q(`
        SELECT count(*)::int marcados,
               count(*) FILTER (WHERE EXISTS (SELECT 1 FROM resend_suppressions s
                    WHERE s.email = m.email AND s.reason='ac_unsubscribe'
                      AND s.created_at > '2026-09-01 23:50:00+00'::timestamptz))::int vazaram
          FROM ac_self_release m WHERE m.at > now() - interval '2 hours'`);
    console.log('   marcados: ' + a[0].marcados + '   viraram supressão mesmo assim: ' + a[0].vazaram);
    await pool.end();
})().catch(e => { console.error('FATAL', e.message || e); process.exit(1); });
