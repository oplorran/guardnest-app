require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const pool = require('../src/database');
(async () => {
    const { rows } = await pool.query(`
        SELECT id, content_type, created_at, body FROM postback_logs
         WHERE created_at > now() - interval '4 hours' ORDER BY created_at DESC LIMIT 40`);
    for (const r of rows) {
        const b = typeof r.body === 'string' ? r.body : JSON.stringify(r.body);
        let ok = true; try { JSON.parse(b); } catch (_) { ok = false; }
        if (!ok) {
            console.log('=== id', r.id, 'ct=', r.content_type, 'len', b.length);
            console.log(b.slice(0, 600));
            break;
        }
    }
    await pool.end();
})().catch(e => { console.error('ERR', e.message); process.exit(1); });
