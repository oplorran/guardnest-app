require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const pool = require('../src/database');
(async () => {
    const { rows } = await pool.query(`
        SELECT id, body FROM postback_logs WHERE created_at > now() - interval '2 hours' ORDER BY created_at DESC LIMIT 12`);
    for (const [i, r] of rows.entries()) {
        const b = typeof r.body === 'string' ? r.body : JSON.stringify(r.body);
        let j = {}; try { j = JSON.parse(b); } catch (_) {}
        const d = j.data || {};
        const st = j.sale_status_enum || d.status;
        if (st == 7) continue;
        console.log('\n=== id', r.id, 'keys:', Object.keys(j).join(','), '| dataKeys:', Object.keys(d).join(',').slice(0, 200));
        console.log('  status:', j.status, '| event:', j.event, '| code:', j.code, d.code);
        console.log('  body[0:400]:', b.slice(0, 400));
    }
    await pool.end();
})().catch(e => { console.error('ERR', e.message); process.exit(1); });
