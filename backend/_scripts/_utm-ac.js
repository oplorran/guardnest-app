'use strict';
// Qual utm_source os links do AC carregam? E esse valor chega em algum lugar
// (leads / transactions)? Se não chega, as vendas do AC existem mas caem em
// "perfectpay" e a gente nunca soube.
const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const DIR = path.join(__dirname, '..', 'email-templates-ac');

(async () => {
    console.log('\n— utm_source que cada esteira carrega');
    const utms = new Set();
    for (const f of fs.readdirSync(DIR).filter((x) => x.endsWith('.html')).sort()) {
        const h = fs.readFileSync(path.join(DIR, f), 'utf8');
        const m = h.match(/utm_source%3D([A-Za-z0-9_%-]+)/i) || h.match(/utm_source=([A-Za-z0-9_-]+)/i);
        const v = m ? decodeURIComponent(m[1]) : '(nenhum)';
        utms.add(v);
        console.log('   ' + f.replace('.html', '').padEnd(26) + v);
    }

    console.log('\n— esses valores aparecem em transactions (90 dias)?');
    for (const u of utms) {
        if (u === '(nenhum)') continue;
        const r = await pool.query(
            `SELECT count(*)::int n FROM transactions
              WHERE created_at > now()-interval '90 days' AND funnel_source ILIKE $1`, ['%' + u.slice(0, 18) + '%']);
        console.log('   ' + u.padEnd(26) + r.rows[0].n + ' vendas');
    }

    console.log('\n— e em leads? (de onde o funnel_source costuma vir)');
    const cols = await pool.query(
        "SELECT column_name FROM information_schema.columns WHERE table_name='leads' " +
        "AND (column_name ILIKE '%source%' OR column_name ILIKE '%utm%')");
    console.log('   colunas de origem em leads: ' + (cols.rows.map(x => x.column_name).join(', ') || '(nenhuma)'));
    if (cols.rows.length) {
        const c = cols.rows[0].column_name;
        const r = await pool.query(
            `SELECT ${c} v, count(*)::int n FROM leads
              WHERE created_at > now()-interval '30 days' AND ${c} IS NOT NULL
              GROUP BY 1 ORDER BY 2 DESC LIMIT 20`);
        console.log('   valores mais comuns em leads.' + c + ':');
        for (const x of r.rows) console.log('      ' + String(x.v).slice(0, 34).padEnd(36) + x.n);
    }
    await pool.end();
})().catch(e => { console.error('FATAL', e.message || e); process.exit(1); });
