require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const pool = require('../src/database');
(async () => {
    const { rows } = await pool.query(`
        SELECT pixel_id, pixel_token FROM afiliado_dominio
         WHERE email = 'gabrielgus2512@gmail.com' AND pixel_id IS NOT NULL AND pixel_token <> ''`);
    for (const r of rows) {
        const u = `https://graph.facebook.com/v21.0/${r.pixel_id}?fields=name,last_fired_time,is_created_by_business&access_token=${r.pixel_token}`;
        try {
            const resp = await fetch(u, { signal: AbortSignal.timeout(20000) });
            console.log('\npx', r.pixel_id, '=>', resp.status, (await resp.text()).slice(0, 300));
        } catch (e) { console.log('\npx', r.pixel_id, 'ERR', e.message); }
    }
    await pool.end();
})().catch(e => { console.log('ERR', e.message); process.exit(1); });
