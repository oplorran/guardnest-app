'use strict';
const fs = require('fs');
const path = require('path');
const t = fs.readFileSync(path.join(__dirname, '..', '..', '.env'), 'utf8');
const g = (k) => { const m = t.match(new RegExp('^' + k + '=(.*)$', 'm')); return m ? m[1].trim().replace(/^['"]|['"]$/g, '') : ''; };
process.env.DATABASE_URL = g('DATABASE_URL');
const pool = require('../src/database');
(async () => {
    const p = await pool.query(`select id, nome, funil, checkout_uuid, ativo from paggins_produtos order by funil nulls last, nome`);
    console.log('paggins_produtos:', p.rows.length);
    p.rows.forEach(r => console.log(r.id, '|', r.funil, '|', r.ativo, '|', r.nome));

    // tenta descobrir funis/canais existentes
    const q = await pool.query(`select table_name from information_schema.tables where table_name ilike '%funil%' or table_name ilike '%funnel%' or table_name ilike '%oferta%' order by 1`);
    console.log('\ntabelas funil/funnel/oferta:', q.rows.map(r => r.table_name).join(','));
    const f = await pool.query(`select * from funnel_language_lookup limit 5`).catch(() => ({ rows: [] }));
    console.log('lookup rows:', f.rows.length);
    await pool.end();
})().catch(e => { console.log('ERRO', e.message); process.exit(1); });
