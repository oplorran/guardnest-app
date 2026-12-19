'use strict';
const fs = require('fs');
const path = require('path');
const t = fs.readFileSync(path.join(__dirname, '..', '..', '.env'), 'utf8');
const g = (k) => { const m = t.match(new RegExp('^' + k + '=(.*)$', 'm')); return m ? m[1].trim().replace(/^['"]|['"]$/g, '') : ''; };
process.env.DATABASE_URL = g('DATABASE_URL');
const pool = require('../src/database');
(async () => {
    // funis que aparecem em funnel_events
    const fe = await pool.query(`select funnel, count(*)::int n from funnel_events
        where created_at >= now() - interval '180 days' group by 1 order by 2 desc limit 25`);
    console.log('funnel_events.funnel:', JSON.stringify(fe.rows));

    // vendas do vinicius: produto, funil, src
    const v = await pool.query(`
        select upper(raw_data->'product'->>'code') codigo,
               raw_data->'product'->>'name' nome,
               funnel_language lang,
               raw_data->'metadata'->>'src' src,
               raw_data->'metadata'->>'aff_host' aff_host,
               created_at::date d
          from transactions
         where lower(raw_data->'metadata'->>'src') is not null
           and raw_data->'metadata'->>'src' ilike 'PPA%'
         order by created_at desc limit 1`);

    // afiliados: códigos do vinicius
    const c = await pool.query(`select codigo, grupo, funil from afiliado_codigos where lower(email)='viniciuscorreiaperini@gmail.com'`);
    console.log('\ncodigos vinicius:', JSON.stringify(c.rows));

    // vendas atribuídas ao vinicius (via src nos códigos dele)
    const cods = c.rows.map(r => r.codigo);
    if (cods.length) {
        const s = await pool.query(`
            select upper(raw_data->'product'->>'code') codigo,
                   coalesce(funnel_language,'?') lang,
                   raw_data->'metadata'->>'aff_host' aff_host,
                   count(*)::int n
              from transactions
             where created_at >= now() - interval '180 days'
               and upper(raw_data->'metadata'->>'src') = any($1::text[])
             group by 1,2,3 order by 4 desc limit 30`, [cods]);
        console.log('\nvendas do vinicius por codigo/lang/host:', JSON.stringify(s.rows, null, 1));
    }
    await pool.end();
})().catch(e => { console.log('ERRO', e.message); process.exit(1); });
