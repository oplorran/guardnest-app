const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });
const { Pool } = require('pg');
const p = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });

const DEAD = '1419946402834818';
const NEW_ID = '1134490595915371';
const NEW_TOKEN = process.env.INSTA_PIXEL_TOKEN_EN;
const NEW_NAME = 'PIXEL PABLO ZAP E INSTA 2027';
const DRY = process.argv.includes('--dry');

(async () => {
    console.log('DRY:', DRY, '| novo pixel:', NEW_ID, '| token chars:', NEW_TOKEN ? NEW_TOKEN.length : 0);

    // 1. gestor_domains
    console.log('\n=== gestor_domains ===');
    const g = await p.query("SELECT value FROM app_settings WHERE key = 'gestor_domains'");
    const gd = JSON.parse(g.rows[0].value);
    let changed = 0;
    for (const entry of gd) {
        if (entry.pixel && entry.pixel.id === DEAD) {
            console.log('  TROCA:', JSON.stringify(entry.hosts), JSON.stringify(entry.rotas), '| de', DEAD, '→', NEW_ID);
            entry.pixel.id = NEW_ID;
            entry.pixel.token = NEW_TOKEN;
            entry.pixel.name = NEW_NAME;
            changed++;
        }
    }
    console.log('total trocado:', changed);
    if (!DRY && changed > 0) {
        await p.query("UPDATE app_settings SET value = $1 WHERE key = 'gestor_domains'", [JSON.stringify(gd)]);
        console.log('✅ gestor_domains salvo');
    }

    // 2. cloak_pixel_pool
    console.log('\n=== cloak_pixel_pool ===');
    const pp = await p.query("SELECT value FROM app_settings WHERE key = 'cloak_pixel_pool'");
    const pool2 = JSON.parse(pp.rows[0].value);
    let changedPool = 0;
    for (const entry of pool2) {
        if (entry.id === DEAD) {
            console.log('  TROCA pool:', entry.name || '(sem nome)', '| de', DEAD, '→', NEW_ID);
            entry.id = NEW_ID;
            entry.token = NEW_TOKEN;
            entry.name = NEW_NAME;
            changedPool++;
        }
    }
    console.log('total trocado:', changedPool);
    if (!DRY && changedPool > 0) {
        await p.query("UPDATE app_settings SET value = $1 WHERE key = 'cloak_pixel_pool'", [JSON.stringify(pool2)]);
        console.log('✅ cloak_pixel_pool salvo');
    }

    // 3. verificação pós-troca
    if (!DRY) {
        console.log('\n=== verificação ===');
        const g2 = await p.query("SELECT value FROM app_settings WHERE key = 'gestor_domains'");
        const gd2 = JSON.parse(g2.rows[0].value);
        const stillDead = gd2.filter(e => e.pixel && e.pixel.id === DEAD);
        const nowNew = gd2.filter(e => e.pixel && e.pixel.id === NEW_ID);
        console.log('gestor_domains com pixel morto:', stillDead.length, '(deve ser 0)');
        console.log('gestor_domains com pixel novo:', nowNew.length);

        const pp2 = await p.query("SELECT value FROM app_settings WHERE key = 'cloak_pixel_pool'");
        const pool3 = JSON.parse(pp2.rows[0].value);
        const stillDeadPool = pool3.filter(e => e.id === DEAD);
        console.log('pool com pixel morto:', stillDeadPool.length, '(deve ser 0)');
    }

    process.exit(0);
})().catch(e => { console.log('ERR', e.message); process.exit(1); });
