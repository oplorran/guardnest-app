'use strict';
// Lista consultas ativas no Postgres. Com --matar <pid,pid> cancela as indicadas.
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });

(async () => {
    const matar = (process.argv.indexOf('--matar') >= 0) ? process.argv[process.argv.indexOf('--matar') + 1].split(',').map(Number) : [];
    if (matar.length) {
        for (const pid of matar) {
            const r = await pool.query(`SELECT pg_cancel_backend($1) cancelou`, [pid]);
            console.log('cancelar ' + pid + ': ' + r.rows[0].cancelou);
        }
        await new Promise(r => setTimeout(r, 3000));
        for (const pid of matar) {
            const ainda = await pool.query(`SELECT 1 FROM pg_stat_activity WHERE pid=$1 AND state<>'idle'`, [pid]);
            if (ainda.rowCount) {
                const t = await pool.query(`SELECT pg_terminate_backend($1) terminou`, [pid]);
                console.log('terminar ' + pid + ' (a forca): ' + t.rows[0].terminou);
            }
        }
    }
    const r = await pool.query(`
        SELECT pid, state, application_name app,
               to_char(now()-query_start, 'HH24:MI:SS') duracao,
               wait_event_type wait,
               left(regexp_replace(query, '\\s+', ' ', 'g'), 150) consulta
          FROM pg_stat_activity
         WHERE datname = current_database() AND pid <> pg_backend_pid()
           AND state <> 'idle'
         ORDER BY query_start`);
    console.log('\nconsultas nao-ociosas: ' + r.rowCount + '\n');
    r.rows.forEach(x => console.log(`pid=${x.pid}  ${x.duracao}  ${x.state}  wait=${x.wait || '-'}  [${x.app || '?'}]\n     ${x.consulta}\n`));

    const c = await pool.query(`SELECT count(*)::int total, count(*) FILTER (WHERE state='idle')::int ociosas,
                                       (SELECT setting::int FROM pg_settings WHERE name='max_connections') max
                                  FROM pg_stat_activity WHERE datname=current_database()`);
    console.log('conexoes: ' + JSON.stringify(c.rows[0]));
    await pool.end();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
