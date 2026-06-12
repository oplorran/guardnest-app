/**
 * Backfill FB attribution (fbc/fbp/utm/visitor_id) onto historical transactions
 * and their leads, recovering values that were sent by the gateway but never
 * persisted (PerfectPay nests them in raw_data.metadata; older code ignored them).
 *
 * Read-only by default. Pass --apply to write.
 *
 *   railway run -- node backend/_scripts/backfill-fb-attribution.js          # dry-run
 *   railway run -- node backend/_scripts/backfill-fb-attribution.js --apply  # write
 */
const { Client } = require('pg');

const APPLY = process.argv.includes('--apply');
const PAID_UTM_RE = /(fb|face|google|ig|insta|meta|tiktok|kwai|bing|cpc|paid)/i;
const FUNNEL_VID_RE = /^v_/;

function parseRaw(rd) {
    if (!rd) return {};
    if (typeof rd === 'string') { try { return JSON.parse(rd); } catch (e) { return {}; } }
    return rd;
}

// Extract attribution from a transaction raw_data, covering PerfectPay (metadata.*)
// and Monetizze (flat / venda.* / zs_* fields).
function extract(rd) {
    const md = rd.metadata || {};
    const venda = rd.venda || {};
    let fbc = md._fbc || md.fbc || rd.zs_fbc || venda.zs_fbc || rd['venda.zs_fbc'] || null;
    let fbp = md._fbp || md.fbp || rd.zs_fbp || venda.zs_fbp || rd['venda.zs_fbp'] || null;
    const fbclid = md.fbclid || rd.fbclid || venda.fbclid || null;
    if (!fbc && fbclid) fbc = `fb.1.${Date.parse(rd.date_created || '') || Date.now()}.${fbclid}`;

    const utmSource = md.utm_source || rd.utm_source || venda.utm_source || null;
    const utmMedium = md.utm_medium || rd.utm_medium || venda.utm_medium || null;
    const utmCampaign = md.utm_campaign || rd.utm_campaign || venda.utm_campaign || null;
    const utmContent = md.utm_content || rd.utm_content || venda.utm_content || null;
    const utmTerm = md.utm_term || rd.utm_term || venda.utm_term || null;

    const srcRaw = md.src || rd.src || venda.src || '';
    // Only accept a funnel visitor id (v_...) as visitor_id; never an affiliate code.
    let vid = null;
    if (FUNNEL_VID_RE.test(srcRaw)) vid = srcRaw;
    else if (typeof srcRaw === 'string' && srcRaw.includes('vid=')) {
        try { vid = new URLSearchParams(srcRaw.split('?').pop()).get('vid'); } catch (e) {}
        if (vid && !FUNNEL_VID_RE.test(vid)) vid = null;
    }

    const paid = !!fbc || !!fbp || (utmSource && PAID_UTM_RE.test(utmSource));
    return { fbc, fbp, utmSource, utmMedium, utmCampaign, utmContent, utmTerm, vid, paid };
}

(async () => {
    const c = new Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
    await c.connect();
    console.log(`\n=== Backfill FB attribution — ${APPLY ? 'APPLY (writing)' : 'DRY-RUN (no writes)'} ===\n`);

    const txs = (await c.query(
        `SELECT transaction_id, lower(email) AS email, fbc, fbp, visitor_id, raw_data, funnel_source
           FROM transactions
          WHERE (fbc IS NULL OR fbp IS NULL OR visitor_id IS NULL)`
    )).rows;

    let txUpdated = 0, leadsUpdated = 0, scanned = 0, recoverable = 0, withFbc = 0;
    const samples = [];

    for (const t of txs) {
        scanned++;
        const e = extract(parseRaw(t.raw_data));
        const needFbc = !t.fbc && e.fbc;
        const needFbp = !t.fbp && e.fbp;
        const needVid = !t.visitor_id && e.vid;
        // Only act on the UNAMBIGUOUS FB signal (fbc/fbp/funnel-vid). We deliberately
        // skip utm-only rows: leads already carry their utm from the funnel, and a
        // loose paid-utm match could wrongly flip e.g. activecampaign leads to "paid".
        if (!needFbc && !needFbp && !needVid) continue;
        recoverable++;
        if (e.fbc) withFbc++;
        if (samples.length < 12) samples.push({ id: t.transaction_id, src: t.funnel_source, fbc: !!e.fbc, fbp: !!e.fbp, vid: e.vid || '-', utm: e.utmSource || '-' });

        if (APPLY) {
            if (recoverable % 1000 === 0) console.log(`  ...progresso: ${recoverable} processadas (${txUpdated} tx / ${leadsUpdated} leads)`);
            const r = await c.query(
                `UPDATE transactions SET
                   fbc = COALESCE(fbc, $2),
                   fbp = COALESCE(fbp, $3),
                   visitor_id = COALESCE(visitor_id, $4),
                   updated_at = NOW()
                 WHERE transaction_id = $1`,
                [t.transaction_id, e.fbc, e.fbp, e.vid]
            );
            if (r.rowCount > 0) txUpdated++;

            if (t.email) {
                const lr = await c.query(
                    `UPDATE leads SET
                       fbc = COALESCE(fbc, $2),
                       fbp = COALESCE(fbp, $3),
                       utm_source = COALESCE(utm_source, $4),
                       utm_medium = COALESCE(utm_medium, $5),
                       utm_campaign = COALESCE(utm_campaign, $6),
                       utm_content = COALESCE(utm_content, $7),
                       utm_term = COALESCE(utm_term, $8),
                       visitor_id = COALESCE(visitor_id, $9),
                       updated_at = NOW()
                     WHERE lower(email) = $1`,
                    [t.email, e.fbc, e.fbp, e.utmSource, e.utmMedium, e.utmCampaign, e.utmContent, e.utmTerm, e.vid]
                );
                leadsUpdated += lr.rowCount;
            }
        }
    }

    console.log(`Transações escaneadas (faltando fbc/fbp/vid): ${scanned}`);
    console.log(`Recuperáveis (têm fbc/fbp/vid real no raw_data): ${recoverable} (com fbc: ${withFbc})`);
    if (APPLY) {
        console.log(`Transações atualizadas: ${txUpdated}`);
        console.log(`Linhas de lead atualizadas: ${leadsUpdated}`);
    }
    console.log('\nAmostra:');
    samples.forEach(s => console.log('  ', JSON.stringify(s)));
    if (!APPLY) console.log('\n(DRY-RUN — nada foi gravado. Rode com --apply para aplicar.)');
    await c.end();
})().catch(e => { console.error('ERR', e.message); process.exit(1); });
