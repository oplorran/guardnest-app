const { Client } = require('pg');

const c = new Client({
    host: 'servxeon-64ram',
    port: 5432,
    database: 's_guardnest_app',
    user: 's_guardnest_app',
    password: '2cb7c39ccb9740cf69e3537e74040d025909',
});

// reproduz o desempate do catch-up: entre 2 hosts do afiliado, escolhe o que
// o visitante realmente usou (ORDER BY created_at ASC)
const DESEMPATE = `SELECT page_url FROM funnel_events
  WHERE visitor_id = $1 AND (page_url ILIKE $2 OR page_url ILIKE $3)
    AND page_url NOT ILIKE '%/upsell/%'
  ORDER BY created_at ASC LIMIT 1`;

(async () => {
    await c.connect();
    const vids = await c.query(`select transaction_id, visitor_id from transactions
        where transaction_id in ('PP_PPCPMTB5HOK96FO0X7','PP_PPCPMTB5HOKDGMYM1M','PP_PPCPMTB5HOKOANDJN2','PP_PPCPMTB5HOLAC4H3UX')`);

    console.log('== desempate escolhe qual host?');
    for (const v of vids.rows) {
        if (!v.visitor_id) { console.log(`${v.transaction_id} | sem vid`); continue; }
        const r = await c.query(DESEMPATE, [v.visitor_id, '%infidelit.com%', '%cashlot.pro%']);
        const host = r.rows.length ? new URL(r.rows[0].page_url).hostname : 'NADA';
        console.log(`${v.transaction_id} -> ${host}`);
    }

    // a exclusao do catch-up: essas 13 batem no filtro LOVETRACK_SKIP_CODES?
    const SKIP = 'PPPBFSK2,PPPBFSK3,PPPBFSK4,PPPBFSK5,PPPBFSJO,PPPBFSJP,PPPBFSJQ,PPPBFSPA,PPPBFSP8'.split(',');
    const f = await c.query(`select count(*) n from transactions t
        where t.transaction_id in ('PP_PPCPMTB5HOK96FO0X7','PP_PPCPMTB5HOKDGMYM1M','PP_PPCPMTB5HOKOANDJN2','PP_PPCPMTB5HOLAC4H3UX')
          and upper(coalesce(t.raw_data->'product'->>'code','')) = any($1)`, [SKIP]);
    console.log('\nbloqueadas pelo filtro do catch-up:', f.rows[0].n, 'de 4');

    await c.end();
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
