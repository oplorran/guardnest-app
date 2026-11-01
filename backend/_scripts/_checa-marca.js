'use strict';
// READ-ONLY. A tabela do remendo existe mesmo? E o que sao as supressoes novas?
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const q = async (s, p) => (await pool.query(s, p)).rows;
const t = (s) => console.log('\n' + '─'.repeat(74) + '\n' + s + '\n' + '─'.repeat(74));

(async () => {
    t('TABELAS parecidas com a marca de faxina');
    const tb = await q(`SELECT table_name FROM information_schema.tables
                         WHERE table_schema='public' AND (table_name LIKE '%self%' OR table_name LIKE '%release%')`);
    console.log('   ' + (tb.map(x => x.table_name).join(', ') || '(NENHUMA)'));

    t('Tentando ler ac_self_release com o erro à mostra');
    try {
        const r = await pool.query('SELECT count(*)::int n, max(created_at) u FROM ac_self_release');
        console.log('   existe. registros=' + r.rows[0].n + '  último=' + r.rows[0].u);
    } catch (e) { console.log('   ERRO: ' + e.message); }

    t('SUPRESSÕES criadas depois do remendo: elas receberam e-mail alguma vez?');
    const r = await q(`
        SELECT count(*)::int total,
               count(*) FILTER (WHERE EXISTS (SELECT 1 FROM email_dispatch_log d
                    WHERE d.email = s.email))::int ja_receberam,
               count(*) FILTER (WHERE EXISTS (SELECT 1 FROM email_dispatch_log d
                    WHERE d.email = s.email AND d.sent_at > now()-interval '2 days'))::int receberam_48h
          FROM resend_suppressions s
         WHERE s.reason='ac_unsubscribe' AND s.created_at > '2026-09-01 23:50:00+00'::timestamptz`);
    console.log('   supressões novas:        ' + r[0].total);
    console.log('   que já receberam e-mail: ' + r[0].ja_receberam);
    console.log('   que receberam em 48h:    ' + r[0].receberam_48h);

    t('Amostra crua das supressões novas');
    for (const x of await q(`
        SELECT s.email, s.created_at,
               (SELECT max(d.sent_at) FROM email_dispatch_log d WHERE d.email=s.email) ultimo_envio
          FROM resend_suppressions s
         WHERE s.reason='ac_unsubscribe' AND s.created_at > '2026-09-01 23:50:00+00'::timestamptz
         ORDER BY s.created_at DESC LIMIT 12`))
        console.log('   ' + x.email.padEnd(38) + x.created_at.toISOString().slice(0, 19) +
            '   último envio: ' + (x.ultimo_envio ? x.ultimo_envio.toISOString().slice(0, 19) : 'NUNCA'));
    await pool.end();
})().catch(e => { console.error('FATAL', e.message || e); process.exit(1); });
