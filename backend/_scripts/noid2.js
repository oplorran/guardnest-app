require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const pool = require('../src/database');
(async () => {
    const { rows } = await pool.query(`
        SELECT id, created_at, content_type,
               body::jsonb->>'event' ev,
               (body::jsonb ? 'body') temWrap,
               (body::jsonb ? body::jsonb->'body' : body::jsonb)->'data'->>'globalOrderId' g
          FROM postback_logs
         WHERE created_at > now() - interval '3 hours'
         ORDER BY created_at DESC LIMIT 20`);
    rows.forEach(r => console.log(r.created_at.toISOString().slice(11, 16), '| ct=' + r.content_type,
        '| ev=' + (r.ev || '-'), '| wrap=' + r.temWrap, '| g=' + (r.g || 'NULO')));
    await pool.end();
})().catch(e => { console.log('ERR', e.message); process.exit(1); });
