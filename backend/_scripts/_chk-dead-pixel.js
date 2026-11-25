const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });
const { Pool } = require('pg');
const p = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });

const DEAD = '1419946402834818';
const NEW_ID = '1134490595915371';

(async () => {
    // gestor_domains
    console.log('=== gestor_domains com pixel morto ===');
    const g = await p.query("SELECT value FROM app_settings WHERE key = 'gestor_domains'");
    const gd = JSON.parse(g.rows[0].value);
    const dead = gd.filter(e => e.pixel && e.pixel.id === DEAD);
    dead.forEach(e => console.log(' ', e.name || '(sem nome)', '|', JSON.stringify(e.hosts), '|', JSON.stringify(e.rotas), '| token:', e.pixel.token ? e.pixel.token.substring(0, 20) + '...' : '(sem)'));
    console.log('total:', dead.length, 'de', gd.length, 'entradas');

    // cloak_pixel_pool
    console.log('\n=== cloak_pixel_pool com pixel morto ===');
    const pp = await p.query("SELECT value FROM app_settings WHERE key = 'cloak_pixel_pool'");
    const pool2 = JSON.parse(pp.rows[0].value);
    const deadPool = pool2.filter(e => e.id === DEAD);
    deadPool.forEach(e => console.log(' ', e.name || '(sem nome)', '| token:', e.token ? e.token.substring(0, 20) + '...' : '(sem)'));
    console.log('total:', deadPool.length, 'de', pool2.length, 'no pool');

    // capi_mirror_pixels
    console.log('\n=== capi_mirror_pixels com pixel morto ===');
    const mp = await p.query("SELECT value FROM app_settings WHERE key = 'capi_mirror_pixels'");
    const mirrors = JSON.parse(mp.rows[0].value);
    const deadMirror = mirrors.filter(e => e.id === DEAD);
    deadMirror.forEach(e => console.log(' ', e.name || '(sem nome)', '| scope:', e.scope));
    console.log('total:', deadMirror.length);

    // afiliado_dominio
    console.log('\n=== afiliado_dominio com pixel morto ===');
    const ad = await p.query('SELECT host, status, pixel_id FROM afiliado_dominio WHERE pixel_id = $1', [DEAD]);
    ad.rows.forEach(r => console.log(' ', r.host, '|', r.status));
    console.log('total:', ad.rows.length);

    // resumo de TODOS os gestor_domains e seus pixels
    console.log('\n=== TODOS os gestor_domains (pixel summary) ===');
    gd.forEach(e => {
        const pid = e.pixel && e.pixel.id || '(sem)';
        const morto = pid === DEAD ? ' ❌ MORTO' : pid === NEW_ID ? ' ✅ NOVO' : '';
        console.log(' ', (e.name || '?').padEnd(20), '|', JSON.stringify(e.hosts).padEnd(30), '| pixel:', pid + morto);
    });

    process.exit(0);
})().catch(e => { console.log('ERR', e.message); process.exit(1); });
