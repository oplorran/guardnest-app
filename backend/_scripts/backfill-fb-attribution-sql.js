/**
 * Set-based backfill of FB attribution from PerfectPay raw_data.metadata onto
 * transactions and leads. Idempotent (COALESCE). raw_data is jsonb.
 *
 *   railway run -- node backend/_scripts/backfill-fb-attribution-sql.js          # dry-run counts
 *   railway run -- node backend/_scripts/backfill-fb-attribution-sql.js --apply  # write
 */
const { Client } = require('pg');
const APPLY = process.argv.includes('--apply');

(async () => {
    const c = new Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
    await c.connect();
    console.log(`\n=== Backfill (SQL) — ${APPLY ? 'APPLY' : 'DRY-RUN'} ===\n`);

    // How many transactions would gain fbc/fbp/(funnel)vid from metadata
    const txCount = (await c.query(
        `SELECT count(*)::int AS n FROM transactions
          WHERE (fbc IS NULL OR fbp IS NULL OR visitor_id IS NULL)
            AND ( NULLIF(raw_data->'metadata'->>'_fbc','') IS NOT NULL
               OR NULLIF(raw_data->'metadata'->>'_fbp','') IS NOT NULL
               OR raw_data->'metadata'->>'src' ~ '^v_' )`
    )).rows[0].n;
    console.log(`Transações a corrigir: ${txCount}`);

    if (!APPLY) { console.log('\n(DRY-RUN — nada gravado. Use --apply.)'); await c.end(); return; }

    const txUpd = await c.query(
        `UPDATE transactions SET
            fbc = COALESCE(fbc, NULLIF(raw_data->'metadata'->>'_fbc','')),
            fbp = COALESCE(fbp, NULLIF(raw_data->'metadata'->>'_fbp','')),
            visitor_id = COALESCE(visitor_id, CASE WHEN raw_data->'metadata'->>'src' ~ '^v_'
                                                   THEN raw_data->'metadata'->>'src' END),
            updated_at = NOW()
          WHERE (fbc IS NULL OR fbp IS NULL OR visitor_id IS NULL)
            AND ( NULLIF(raw_data->'metadata'->>'_fbc','') IS NOT NULL
               OR NULLIF(raw_data->'metadata'->>'_fbp','') IS NOT NULL
               OR raw_data->'metadata'->>'src' ~ '^v_' )`
    );
    console.log(`Transações atualizadas: ${txUpd.rowCount}`);

    // Backfill the matching lead by email (only where the tx carries a real fbc).
    const leadUpd = await c.query(
        `UPDATE leads l SET
            fbc = COALESCE(l.fbc, x.fbc),
            fbp = COALESCE(l.fbp, x.fbp),
            utm_source = COALESCE(l.utm_source, x.utm_source),
            utm_medium = COALESCE(l.utm_medium, x.utm_medium),
            utm_campaign = COALESCE(l.utm_campaign, x.utm_campaign),
            utm_content = COALESCE(l.utm_content, x.utm_content),
            utm_term = COALESCE(l.utm_term, x.utm_term),
            updated_at = NOW()
          FROM (
            SELECT DISTINCT ON (lower(email)) lower(email) AS email,
                   NULLIF(raw_data->'metadata'->>'_fbc','') AS fbc,
                   NULLIF(raw_data->'metadata'->>'_fbp','') AS fbp,
                   raw_data->'metadata'->>'utm_source'  AS utm_source,
                   raw_data->'metadata'->>'utm_medium'  AS utm_medium,
                   raw_data->'metadata'->>'utm_campaign' AS utm_campaign,
                   raw_data->'metadata'->>'utm_content' AS utm_content,
                   raw_data->'metadata'->>'utm_term'    AS utm_term
              FROM transactions
             WHERE email IS NOT NULL
               AND NULLIF(raw_data->'metadata'->>'_fbc','') IS NOT NULL
             ORDER BY lower(email), created_at DESC
          ) x
          WHERE lower(l.email) = x.email
            AND (l.fbc IS NULL OR l.utm_source IS NULL)`
    );
    console.log(`Leads atualizados: ${leadUpd.rowCount}`);

    await c.end();
    console.log('\nConcluído.');
})().catch(e => { console.error('ERR', e.message); process.exit(1); });
