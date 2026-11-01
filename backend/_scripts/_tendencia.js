'use strict';
// READ-ONLY. A semana atual é queda de verdade ou volta ao normal depois de um
// pico? 45 dias de vendas aprovadas por dia, sem crédito.
const { Pool } = require('pg');
const TZ = 'America/Sao_Paulo';
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const NUM = `NULLIF(regexp_replace(replace(COALESCE(value,''),',','.'),'[^0-9.]','','g'),'')::numeric`;
const CRED = `(product ILIKE '%credits%' OR product ILIKE 'CU_ - Console Boost%')`;
(async () => {
    const r = await pool.query(`
        SELECT (created_at AT TIME ZONE '${TZ}')::date d,
               trim(to_char(created_at AT TIME ZONE '${TZ}','Dy')) w,
               count(*)::int n, round(coalesce(sum(${NUM}),0),0) rs
          FROM transactions
         WHERE lower(status)='approved' AND NOT ${CRED}
           AND created_at > now()-interval '45 days'
         GROUP BY 1,2 ORDER BY 1`);
    const rows = r.rows.filter(x => x.n > 40);
    const max = Math.max(...rows.map(x => x.n));
    for (const x of rows) {
        console.log(x.d.toISOString().slice(0, 10) + ' ' + x.w + String(x.n).padStart(5) +
            ('R$' + x.rs).padStart(9) + '  ' + '#'.repeat(Math.round(42 * x.n / max)));
    }
    const sem = (a, b) => {
        const s = rows.filter(x => { const d = x.d.toISOString().slice(0, 10); return d >= a && d <= b; });
        return [s.reduce((t, x) => t + x.n, 0), s.reduce((t, x) => t + Number(x.rs), 0), s.length];
    };
    console.log('\n— semanas cheias (segunda a domingo)');
    for (const [a, b, l] of [
        ['2026-07-20', '2026-07-26', '20-26/07'], ['2026-07-27', '2026-08-02', '27/07-02/08'],
        ['2026-08-03', '2026-08-09', '03-09/08'], ['2026-08-10', '2026-08-16', '10-16/08'],
        ['2026-08-17', '2026-08-23', '17-23/08'], ['2026-08-24', '2026-08-30', '24-30/08']]) {
        const [n, rs, dias] = sem(a, b);
        console.log('  ' + l.padEnd(13) + String(n).padStart(5) + ' vendas   R$' +
            String(rs).padStart(7) + (dias < 7 ? '   (' + dias + ' dias com dado)' : ''));
    }
    await pool.end();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
