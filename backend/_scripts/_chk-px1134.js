const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });
const { Pool } = require('pg');
const p = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const PX = '1134490595915371';

(async () => {
    const a = await p.query('SELECT host, status, pixel_id FROM afiliado_dominio WHERE pixel_id = $1 ORDER BY host', [PX]);
    console.log('=== afiliado_dominio ===');
    a.rows.forEach(r => console.log(' ', r.host, '|', r.status));

    const g = await p.query("SELECT value FROM app_settings WHERE key = 'gestor_domains'");
    const gd = JSON.parse(g.rows[0].value).filter(e => e.pixel && e.pixel.id === PX);
    console.log('\n=== gestor_domains ===');
    gd.forEach(e => console.log(' ', e.name, '|', JSON.stringify(e.hosts), '|', JSON.stringify(e.rotas)));

    const m = await p.query("SELECT value FROM app_settings WHERE key = 'capi_mirror_pixels'");
    const mp = JSON.parse(m.rows[0].value).filter(e => e.id === PX);
    console.log('\n=== capi_mirror_pixels ===');
    mp.forEach(e => console.log(' ', e.name, '| scope:', e.scope));

    console.log('\n=== default no código (config.js / .env) ===');
    console.log('  INSTA_PIXEL_ID_EN =', process.env.INSTA_PIXEL_ID_EN || '(não definido)');

    process.exit(0);
})().catch(e => { console.log('ERR', e.message); process.exit(1); });
