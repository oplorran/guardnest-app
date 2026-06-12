/**
 * Pass 2 of the FB attribution backfill (PerfectPay, jsonb raw_data):
 *   - rebuild transactions.fbc from metadata.fbclid when no _fbc cookie was sent;
 *   - backfill matching leads' fbc + FB utm_* (only where currently NULL).
 * Idempotent. --apply to write.
 */
const { Client } = require('pg');
const APPLY = process.argv.includes('--apply');

(async () => {
    const c = new Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
    await c.connect();
    console.log(`\n=== Backfill pass 2 (SQL) — ${APPLY ? 'APPLY' : 'DRY-RUN'} ===\n`);

    const n1 = (await c.query(
        `SELECT count(*)::int n FROM transactions
          WHERE fbc IS NULL AND NULLIF(raw_data->'metadata'->>'fbclid','') IS NOT NULL`
    )).rows[0].n;
    console.log(`Tx p/ reconstruir fbc de fbclid: ${n1}`);

    if (!APPLY) { console.log('\n(DRY-RUN)'); await c.end(); return; }

    const r1 = await c.query(
        `UPDATE transactions SET
            fbc = 'fb.1.' || (extract(epoch from COALESCE(created_at, NOW()))*1000)::bigint || '.' || (raw_data->'metadata'->>'fbclid'),
            updated_at = NOW()
          WHERE fbc IS NULL AND NULLIF(raw_data->'metadata'->>'fbclid','') IS NOT NULL`
    );
    console.log(`Tx fbc reconstruído: ${r1.rowCount}`);

    // Backfill leads from any FB-attributed PerfectPay tx (fbc now populated, or
    // metadata utm_source is a paid FB source). Fills only NULL columns.
    const r2 = await c.query(
        `UPDATE leads l SET
            fbc = COALESCE(l.fbc, x.fbc),
            utm_source = COALESCE(l.utm_source, x.utm_source),
            utm_medium = COALESCE(l.utm_medium, x.utm_medium),
            utm_campaign = COALESCE(l.utm_campaign, x.utm_campaign),
            utm_content = COALESCE(l.utm_content, x.utm_content),
            utm_term = COALESCE(l.utm_term, x.utm_term),
            updated_at = NOW()
          FROM (
            SELECT DISTINCT ON (lower(email)) lower(email) AS email,
                   fbc,
                   raw_data->'metadata'->>'utm_source'   AS utm_source,
                   raw_data->'metadata'->>'utm_medium'   AS utm_medium,
                   raw_data->'metadata'->>'utm_campaign' AS utm_campaign,
                   raw_data->'metadata'->>'utm_content'  AS utm_content,
                   raw_data->'metadata'->>'utm_term'     AS utm_term
              FROM transactions
             WHERE email IS NOT NULL
               AND ( fbc IS NOT NULL OR raw_data->'metadata'->>'utm_source' ~* '^(fb|face|meta|ig|insta)' )
             ORDER BY lower(email), created_at DESC
          ) x
          WHERE lower(l.email) = x.email
            AND (l.fbc IS NULL OR l.utm_source IS NULL)`
    );
    console.log(`Leads atualizados: ${r2.rowCount}`);

    await c.end();
    console.log('\nConcluído.');
})().catch(e => { console.error('ERR', e.message); process.exit(1); });
