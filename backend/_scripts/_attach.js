'use strict';
// READ-ONLY. Taxa de anexação sem join (imune ao email bump): compradores
// distintos de upsell / compradores distintos do front, por dia. Janela longa
// pra saber se o nível atual é anormal ou dentro da variação normal.
const { Pool } = require('pg');
const TZ = 'America/Sao_Paulo';
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const D = `(created_at AT TIME ZONE '${TZ}')::date`;
(async () => {
    const { rows } = await pool.query(`
        SELECT ${D} dia,
               count(distinct lower(email)) FILTER (WHERE product='ZapSpy.ai')::int fz,
               count(distinct lower(email)) FILTER (WHERE product ILIKE 'X Ai%')::int uz,
               count(distinct lower(email)) FILTER (WHERE product='Gram Detect')::int fi,
               count(distinct lower(email)) FILTER (WHERE product ILIKE 'Gram Detect —%')::int ui
          FROM transactions
         WHERE lower(status)='approved' AND created_at > now()-interval '45 days'
         GROUP BY 1 ORDER BY 1`);

    console.log('\ndia         frontZap upZap  taxa | frontInsta upInsta  taxa');
    const pz = [], pi = [];
    for (const r of rows) {
        if (r.fz < 15 && r.fi < 15) continue; // dia parcial/sem volume não informa
        const tz = r.fz ? (100 * r.uz / r.fz) : null;
        const ti = r.fi ? (100 * r.ui / r.fi) : null;
        if (tz != null && r.fz >= 15) pz.push({ d: r.dia, v: tz });
        if (ti != null && r.fi >= 15) pi.push({ d: r.dia, v: ti });
        console.log(r.dia.toISOString().slice(0, 10) +
            String(r.fz).padStart(9) + String(r.uz).padStart(7) +
            (tz == null ? '     —' : (tz.toFixed(0) + '%').padStart(6)) + ' |' +
            String(r.fi).padStart(11) + String(r.ui).padStart(8) +
            (ti == null ? '     —' : (ti.toFixed(0) + '%').padStart(6)));
    }
    const med = (a) => { const s = a.map(x => x.v).sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : 0; };
    const janela = (a, ini, fim) => med(a.filter(x => {
        const d = x.d.toISOString().slice(0, 10); return d >= ini && d <= fim;
    }));
    console.log('\n— mediana da taxa de anexação');
    console.log('  ZapSpy   · 45d ate 27/08: ' + janela(pz, '2000-01-01', '2026-08-27').toFixed(0) +
        '%   |  29/08 em diante: ' + janela(pz, '2026-08-29', '2999-01-01').toFixed(0) + '%');
    console.log('  InstaSpy · 45d ate 27/08: ' + janela(pi, '2000-01-01', '2026-08-27').toFixed(0) +
        '%   |  29/08 em diante: ' + janela(pi, '2026-08-29', '2999-01-01').toFixed(0) + '%');
    await pool.end();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
