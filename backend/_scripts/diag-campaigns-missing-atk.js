/* eslint-disable */
// READ-ONLY: active campaigns (recent leads) ranked by how many leads arrive
// WITHOUT the ad token. Helps prioritize which campaign URLs still need `atk`.
// Run: railway run -- node backend/_scripts/diag-campaigns-missing-atk.js [days]
const { Client } = require('pg');

const DAYS = Math.min(parseInt(process.argv[2] || '3', 10) || 3, 30);
const TOKEN_LC = (process.env.UPSELL_AD_TOKEN || '').trim().toLowerCase();

(async () => {
    const c = new Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
    await c.connect();

    const q = await c.query(`
        SELECT coalesce(nullif(split_part(utm_campaign, '|', 1), ''), '(sem campanha)') AS camp,
               min(utm_source) AS src,
               count(*)::int AS total,
               count(*) FILTER (WHERE lower(coalesce(ad_token,'')) = $1)::int AS tok,
               count(*) FILTER (WHERE lower(coalesce(utm_source,'')) ~ '(fb|face|google|ig|insta|meta|tiktok|kwai)')::int AS paid
          FROM leads
         WHERE created_at >= NOW() - ($2::int || ' days')::interval
         GROUP BY 1
        HAVING count(*) >= 5
         ORDER BY (count(*) - count(*) FILTER (WHERE lower(coalesce(ad_token,'')) = $1)) DESC
         LIMIT 40`,
        [TOKEN_LC, DAYS]);

    let totLeads = 0, totTok = 0, totMissingPaid = 0;
    const rows = q.rows.map(r => {
        const pct = r.total ? (r.tok / r.total * 100) : 0;
        totLeads += r.total; totTok += r.tok;
        const missing = r.total - r.tok;
        if (r.paid >= r.total * 0.5) totMissingPaid += missing; // missing on paid campaigns
        return { ...r, pct, missing };
    });

    console.log(`\n━━━ CAMPANHAS ATIVAS x cobertura do atk (ultimos ${DAYS} dias) ━━━`);
    console.log('  status   falta  c/tok  total   %tok  campanha');
    for (const r of rows) {
        const mark = r.pct >= 90 ? ' OK  ' : (r.pct > 0 ? 'PART ' : 'FALTA');
        console.log(`  ${mark}  ${String(r.missing).padStart(5)}  ${String(r.tok).padStart(5)}  ${String(r.total).padStart(5)}  ${r.pct.toFixed(0).padStart(4)}%  ${(r.camp || '-').slice(0, 58)}`);
    }
    const cov = totLeads ? (totTok / totLeads * 100).toFixed(1) : '0';
    console.log(`\n  Cobertura geral no periodo: ${totTok}/${totLeads} = ${cov}%`);
    console.log('  FALTA = 0% (campanha provavelmente sem o atk na URL)');
    console.log('  PART  = parcial (tem atk mas perde em parte das visitas)');

    await c.end();
})().catch(e => { console.error('Erro:', e.message); process.exit(1); });
