'use strict';
// Confirma que o deploy rodou: a coluna nova nasce no ensureSchema.
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
(async () => {
    const c = await pool.query(`
        SELECT column_name FROM information_schema.columns
         WHERE table_name='zapspy_tickets' AND column_name IN ('ai_reply_fails','drip_fails','ai_reply_claimed_at')
         ORDER BY 1`);
    console.log('\n— colunas presentes: ' + c.rows.map(x => x.column_name).join(', '));
    const ok = c.rows.some(x => x.column_name === 'ai_reply_fails');
    console.log('  ai_reply_fails: ' + (ok ? 'OK — deploy aplicado' : 'AINDA NAO — ensureSchema nao rodou'));

    const a = await pool.query(`
        SELECT action, count(*)::int n, max(created_at) ultimo
          FROM support_events
         WHERE action IN ('ia_auto_resposta','ia_auto_desistiu')
           AND created_at > now() - interval '24 hours'
         GROUP BY 1 ORDER BY 2 DESC`);
    console.log('\n— auto-resposta nas ultimas 24h');
    if (!a.rowCount) console.log('   (nenhuma)');
    for (const x of a.rows) console.log('   ' + x.action + ': ' + x.n + '  ultimo ' + new Date(x.ultimo).toISOString().slice(0, 16));
    await pool.end();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
