'use strict';
// READ-ONLY. Desde quando cada tabela tem dados? Serve pra saber se "antes: 0"
// é queda real ou simplesmente ausência de histórico.
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const TABS = ['transactions', 'zapspy_users', 'zapspy_recharges', 'zapspy_analyses',
    'resend_events', 'email_dispatch_log', 'leads', 'postback_logs', 'refund_requests'];
(async () => {
    console.log('tabela'.padEnd(22) + 'linhas'.padStart(10) + '   mais antigo    mais novo     idade');
    for (const tb of TABS) {
        try {
            const r = (await pool.query(
                `SELECT count(*)::int n, min(created_at) mi, max(created_at) ma FROM ${tb}`)).rows[0];
            const dias = r.mi ? Math.round((Date.now() - new Date(r.mi)) / 86400000) : 0;
            console.log(tb.padEnd(22) + String(r.n).padStart(10) + '   ' +
                (r.mi ? new Date(r.mi).toISOString().slice(0, 10) : '—') + '     ' +
                (r.ma ? new Date(r.ma).toISOString().slice(0, 10) : '—') + '    ' + dias + 'd');
        } catch (e) { console.log(tb.padEnd(22) + '  ERRO: ' + e.message.slice(0, 60)); }
    }
    console.log('\n— contas do console por semana (8 semanas)');
    const w = await pool.query(`
        SELECT date_trunc('week', created_at)::date semana, count(*)::int n
          FROM zapspy_users WHERE created_at > now() - interval '8 weeks'
         GROUP BY 1 ORDER BY 1`);
    for (const r of w.rows) console.log('   ' + r.semana.toISOString().slice(0, 10) + '  ' + r.n);
    await pool.end();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
