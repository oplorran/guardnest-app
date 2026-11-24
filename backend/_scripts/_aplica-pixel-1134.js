// Cadastra o pixel 1134490595915371 (PIXEL PABLO ZAP E INSTA 2027) nos 5 hosts.
// Uso: node backend/_scripts/_aplica-pixel-1134.js [--dry]
const path = require('path');
const R = path.join(__dirname, '..', '..');
require('dotenv').config({ path: path.join(R, '.env') });
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });

const PIXEL = '1134490595915371';
const HOSTS = ['cashclub.lat', 'guardnest.pro', 'kidshield.pro', 'tryfidelo.pro', 'vireonprotocol.pro'];
const EMAIL = 'suportwhatsdetect@gmail.com';
const DRY = process.argv.includes('--dry');

(async () => {
    try {
        const g = await pool.query(`SELECT value FROM app_settings WHERE key = 'gestor_domains'`);
        const entry = JSON.parse(g.rows[0].value).find((e) => e.pixel && e.pixel.id === PIXEL);
        if (!entry) throw new Error('pixel nao encontrado em gestor_domains');
        const token = entry.pixel.token;
        if (!token) throw new Error('token ausente');
        console.log('pixel:', PIXEL, '| token chars:', token.length, '| DRY:', DRY);

        const antes = await pool.query(
            `SELECT host, status, pixel_id FROM afiliado_dominio WHERE host = ANY($1)`, [HOSTS]
        );
        console.log('antes:', JSON.stringify(antes.rows));

        if (!DRY) {
            for (const host of HOSTS) {
                const r = await pool.query(
                    `INSERT INTO afiliado_dominio (email, host, status, pixel_id, pixel_token, atualizado_em)
                     VALUES ($1,$2,'ativo',$3,$4,NOW())
                     ON CONFLICT (host) DO UPDATE
                        SET status = 'ativo', pixel_id = EXCLUDED.pixel_id,
                            pixel_token = EXCLUDED.pixel_token, atualizado_em = NOW()
                     RETURNING host, email, status, pixel_id`,
                    [EMAIL, host, PIXEL, token]
                );
                console.log('ok:', JSON.stringify(r.rows[0]));
            }
        }

        const dep = await pool.query(
            `SELECT host, status, pixel_id, length(pixel_token) AS tk FROM afiliado_dominio WHERE host = ANY($1) ORDER BY host`, [HOSTS]
        );
        console.log('depois:', JSON.stringify(dep.rows));
        console.log('total com pixel:', dep.rows.filter((r) => r.pixel_id === PIXEL && r.tk > 100).length, '/', HOSTS.length);

        if (!DRY) {
            const svc = require('../src/services/afiliado-dominio');
            await svc.aquecer();
            HOSTS.forEach((h) => console.log('pixelPara(' + h + ') =', JSON.stringify(svc.pixelPara(h) && svc.pixelPara(h).id)));
            for (const h of HOSTS) {
                const o = {};
                const id = svc.aplicarNoCapi(o, h);
                if (id !== PIXEL) console.log('CAPI FALHOU em', h, id);
            }
            console.log('aplicarNoCapi ok em todos:', HOSTS.every((h) => { const o = {}; return svc.aplicarNoCapi(o, h) === PIXEL; }));
        }
    } catch (e) {
        console.log('ERR', e.message);
    }
    process.exit(0);
})();
