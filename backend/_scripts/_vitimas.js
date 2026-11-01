'use strict';
// READ-ONLY. Bug: falha de envio marcava last_sender='staff' sem inserir
// mensagem — o ticket sumia da fila e o cliente ficava esperando pra sempre.
// Quem foi atingido?
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
(async () => {
    const r = await pool.query(`
        SELECT t.id, t.protocol, t.email, t.category, t.status, t.language,
               t.created_at::date dia, t.updated_at::date mexido
          FROM zapspy_tickets t
         WHERE t.last_sender = 'staff'
           AND NOT EXISTS (SELECT 1 FROM zapspy_ticket_messages m
                            WHERE m.ticket_id = t.id AND m.sender = 'staff')
         ORDER BY t.created_at DESC`);
    console.log('\n— tickets marcados como respondidos SEM nenhuma resposta: ' + r.rowCount);
    for (const x of r.rows.slice(0, 25)) {
        console.log('   ' + x.dia.toISOString().slice(0, 10) + '  ' + String(x.protocol || x.id).slice(0, 14).padEnd(15) +
            String(x.email).slice(0, 30).padEnd(31) + (x.category || '').padEnd(9) + x.status);
    }
    const s = await pool.query(`
        SELECT t.status, count(*)::int n FROM zapspy_tickets t
         WHERE t.last_sender='staff'
           AND NOT EXISTS (SELECT 1 FROM zapspy_ticket_messages m
                            WHERE m.ticket_id=t.id AND m.sender='staff')
         GROUP BY 1 ORDER BY 2 DESC`);
    console.log('\n— por status');
    for (const x of s.rows) console.log('   ' + x.status + ': ' + x.n);
    await pool.end();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
