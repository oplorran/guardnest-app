/* eslint-disable */
// READ-ONLY diagnostic: how is the ad token arriving into `leads`?
// Checks the dedicated ad_token column AND the utm blob, recent window.
// Run: railway run -- node backend/_scripts/diag-ad-token.js [days]
const { Client } = require('pg');

const DAYS = Math.min(parseInt(process.argv[2] || '14', 10) || 14, 120);
const TOKEN = (process.env.UPSELL_AD_TOKEN || '').trim();
const TOKEN_LC = TOKEN.toLowerCase();

(async () => {
    const c = new Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
    await c.connect();

    console.log(`\nUPSELL_AD_TOKEN no ambiente: ${TOKEN ? (TOKEN.length <= 4 ? TOKEN : TOKEN.slice(0,3) + '***' + TOKEN.slice(-2)) : '(VAZIO)'}\n`);

    // 1) Coverage of the ad_token column over recent leads.
    const cov = await c.query(`
        SELECT count(*)::int AS total,
               count(*) FILTER (WHERE ad_token IS NOT NULL AND ad_token <> '')::int AS with_col,
               count(*) FILTER (WHERE lower(coalesce(ad_token,'')) = $1)::int AS col_matches_env
          FROM leads
         WHERE created_at >= NOW() - ($2::int || ' days')::interval`,
        [TOKEN_LC, DAYS]);
    const r = cov.rows[0];
    console.log(`━━━ Coluna ad_token (ultimos ${DAYS} dias) ━━━`);
    console.log(`  Leads no periodo:               ${r.total}`);
    console.log(`  Com ad_token preenchido:        ${r.with_col}  (${r.total ? (r.with_col/r.total*100).toFixed(1):0}%)`);
    console.log(`  ad_token == UPSELL_AD_TOKEN:    ${r.col_matches_env}  (${r.total ? (r.col_matches_env/r.total*100).toFixed(1):0}%)`);

    // 2) Distinct ad_token values seen (to spot mismatches/typos).
    const vals = await c.query(`
        SELECT lower(ad_token) AS tok, count(*)::int AS c
          FROM leads
         WHERE created_at >= NOW() - ($1::int || ' days')::interval
           AND ad_token IS NOT NULL AND ad_token <> ''
         GROUP BY 1 ORDER BY 2 DESC LIMIT 15`,
        [DAYS]);
    console.log(`\n━━━ Valores distintos de ad_token capturados ━━━`);
    if (vals.rows.length === 0) console.log('  (nenhum)');
    for (const v of vals.rows) {
        const mark = v.tok === TOKEN_LC ? 'OK   ' : 'DIFER';
        console.log(`  ${mark} ${String(v.c).padStart(5)}  "${v.tok}"`);
    }

    // 3) Token in utm blob (legacy capture) for comparison.
    const utm = await c.query(`
        SELECT count(*) FILTER (WHERE
                 (coalesce(utm_source,'')||' '||coalesce(utm_medium,'')||' '||coalesce(utm_campaign,'')||' '||coalesce(utm_content,'')||' '||coalesce(utm_term,'')) ILIKE $1
               )::int AS with_utm,
               count(*)::int AS total
          FROM leads
         WHERE created_at >= NOW() - ($2::int || ' days')::interval`,
        ['%' + TOKEN + '%', DAYS]);
    const u = utm.rows[0];
    console.log(`\n━━━ Token dentro de utm_* (captura legada) ━━━`);
    console.log(`  Leads com token no utm:         ${u.with_utm}  (${u.total ? (u.with_utm/u.total*100).toFixed(1):0}%)`);

    // 4) Combined: leads that have the token by EITHER path.
    const comb = await c.query(`
        SELECT count(*) FILTER (WHERE lower(coalesce(ad_token,'')) = $1
                 OR (coalesce(utm_source,'')||' '||coalesce(utm_medium,'')||' '||coalesce(utm_campaign,'')||' '||coalesce(utm_content,'')||' '||coalesce(utm_term,'')) ILIKE $2
               )::int AS with_any,
               count(*)::int AS total
          FROM leads
         WHERE created_at >= NOW() - ($3::int || ' days')::interval`,
        [TOKEN_LC, '%' + TOKEN + '%', DAYS]);
    const cb = comb.rows[0];
    console.log(`\n━━━ Cobertura COMBINADA (ad_token OU utm) ━━━`);
    console.log(`  Leads com token por algum caminho: ${cb.with_any}  (${cb.total ? (cb.with_any/cb.total*100).toFixed(1):0}%)`);

    // 5) ad_token coverage per day (real column, not utm).
    const perDay = await c.query(`
        SELECT to_char(created_at AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD') AS dia,
               count(*)::int AS total,
               count(*) FILTER (WHERE lower(coalesce(ad_token,'')) = $1)::int AS tok
          FROM leads
         WHERE created_at >= NOW() - ($2::int || ' days')::interval
         GROUP BY 1 ORDER BY 1 DESC LIMIT 14`,
        [TOKEN_LC, DAYS]);
    console.log(`\n━━━ Cobertura ad_token POR DIA (coluna real) ━━━`);
    console.log('  dia          total   c/token    %');
    for (const d of perDay.rows) {
        const p = d.total ? (d.tok / d.total * 100).toFixed(1) : '0.0';
        console.log(`  ${d.dia}  ${String(d.total).padStart(5)}   ${String(d.tok).padStart(6)}  ${p.padStart(5)}%`);
    }

    // 6) ad_token coverage per campaign (last 7 days). Reveals which campaigns
    //    carry the `atk` param vs which lose it / never had it.
    const perCamp = await c.query(`
        SELECT coalesce(split_part(utm_campaign, '|', 1), '(sem campanha)') AS camp,
               count(*)::int AS total,
               count(*) FILTER (WHERE lower(coalesce(ad_token,'')) = $1)::int AS tok,
               count(*) FILTER (WHERE lower(coalesce(utm_source,'')) ~ '(fb|face|google|ig|insta|meta|tiktok|kwai)')::int AS paid
          FROM leads
         WHERE created_at >= NOW() - INTERVAL '7 days'
         GROUP BY 1 HAVING count(*) >= 5
         ORDER BY 2 DESC LIMIT 30`,
        [TOKEN_LC]);
    console.log(`\n━━━ Cobertura ad_token POR CAMPANHA (ultimos 7 dias, leads>=5) ━━━`);
    console.log('  status  c/tok  total  pago  campanha');
    for (const r of perCamp.rows) {
        const pct = r.total ? (r.tok / r.total * 100) : 0;
        const mark = pct >= 90 ? ' OK ' : (pct > 0 ? 'PART' : 'FALTA');
        console.log(`  ${mark.padEnd(6)} ${String(r.tok).padStart(5)} ${String(r.total).padStart(6)} ${String(r.paid).padStart(5)}  ${(r.camp || '-').slice(0, 60)}`);
    }
    console.log('\n  OK=>=90% c/ token | FALTA=0% (campanha sem atk) | PART=parcial (perde na propagacao?)');
    console.log('  "pago" = leads cuja utm_source e de trafego pago (fb/ig/google...).');

    await c.end();
    console.log('\nDiagnostico concluido (nada alterado).\n');
})().catch(e => { console.error('Erro:', e.message); process.exit(1); });
