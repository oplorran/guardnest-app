/* eslint-disable */
// READ-ONLY simulation: if we flip UPSELL_TOKEN_ONLY=true RIGHT NOW, how many
// real buyers would START seeing the price? Replicates server.js token-only
// logic faithfully, including the dedicated ad_token column (not just utm).
// Run: railway run -- node backend/_scripts/simulate-token-only.js [days]
const { Client } = require('pg');

const DAYS = Math.min(parseInt(process.argv[2] || '7', 10) || 7, 120);
const TOKEN = (process.env.UPSELL_AD_TOKEN || '').trim();
const TOKEN_LC = TOKEN.toLowerCase();
const PAID_UTM_RE = /(fb|face|google|ig|insta|meta|tiktok|kwai|bing|cpc|paid)/i;

(async () => {
    if (!TOKEN) { console.log('UPSELL_AD_TOKEN vazio — abortando.'); process.exit(1); }
    const masked = TOKEN.length <= 4 ? TOKEN : TOKEN.slice(0, 3) + '***' + TOKEN.slice(-2);
    console.log(`\nSimulacao TOKEN-ONLY (ultimos ${DAYS} dias) — token=${masked}`);
    console.log('Pergunta: se ligar agora, quem PERDE o preco escondido?\n');

    const c = new Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
    await c.connect();

    const txRes = await c.query(`
        SELECT transaction_id, lower(email) AS email, fbc, gclid, visitor_id, created_at
          FROM transactions
         WHERE status = 'approved' AND created_at >= NOW() - ($1::int || ' days')::interval`,
        [DAYS]);
    const txs = txRes.rows;
    if (txs.length === 0) { console.log('Sem vendas no periodo.'); await c.end(); return; }

    const emails = [...new Set(txs.map(t => t.email).filter(Boolean))];
    const vids = [...new Set(txs.map(t => t.visitor_id).filter(Boolean))];

    const leadsRes = await c.query(`
        SELECT lower(email) AS email, visitor_id, fbc, gclid, ad_token,
               utm_source, utm_medium, utm_campaign, utm_content, utm_term
          FROM leads
         WHERE lower(email) = ANY($1::text[]) OR visitor_id = ANY($2::text[])`,
        [emails, vids]);

    const blob = (l) => [l.utm_source, l.utm_medium, l.utm_campaign, l.utm_content, l.utm_term].filter(Boolean).join(' ').toLowerCase();
    const byEmail = new Map(), byVid = new Map();
    for (const l of leadsRes.rows) {
        const b = blob(l);
        const hasToken = (l.ad_token || '').toLowerCase() === TOKEN_LC || b.indexOf(TOKEN_LC) !== -1;
        const legacy = !!(l.fbc || l.gclid) || (l.utm_source && PAID_UTM_RE.test(l.utm_source)) || hasToken;
        if (l.email) {
            const cur = byEmail.get(l.email) || { token: false, legacy: false, camp: '' };
            cur.token = cur.token || hasToken; cur.legacy = cur.legacy || legacy;
            if (!cur.camp && l.utm_campaign) cur.camp = l.utm_campaign;
            byEmail.set(l.email, cur);
        }
        if (l.visitor_id) {
            const cur = byVid.get(l.visitor_id) || { token: false, legacy: false };
            cur.token = cur.token || hasToken; cur.legacy = cur.legacy || legacy;
            byVid.set(l.visitor_id, cur);
        }
    }

    let legacyHidden = 0, tokenHidden = 0, wouldLosePrice = 0, alreadyPrice = 0;
    const losers = [];
    const perDay = new Map();
    for (const t of txs) {
        const e = t.email ? byEmail.get(t.email) : null;
        const v = t.visitor_id ? byVid.get(t.visitor_id) : null;
        // token-only: only the unforgeable token qualifies (tx fbc/gclid does NOT)
        const token = !!((e && e.token) || (v && v.token));
        // legacy: tx fbc/gclid OR lead signals
        const legacy = !!(t.fbc || t.gclid) || !!(e && e.legacy) || !!(v && v.legacy);
        if (legacy) legacyHidden++; else alreadyPrice++;
        if (token) tokenHidden++;
        if (legacy && !token) {
            wouldLosePrice++;
            if (losers.length < 15) losers.push({
                dia: t.created_at.toISOString().slice(0, 10), email: t.email || '(sem email)',
                tx_fbc: !!t.fbc, camp: ((e && e.camp) || '').split('|')[0].slice(0, 45),
            });
        }
        const day = t.created_at.toISOString().slice(0, 10);
        const pd = perDay.get(day) || { total: 0, token: 0, legacy: 0 };
        pd.total++; if (token) pd.token++; if (legacy) pd.legacy++;
        perDay.set(day, pd);
    }

    const total = txs.length;
    const pct = (n) => total ? ((n / total) * 100).toFixed(1) + '%' : '0%';
    console.log('━━━ RESULTADO ━━━');
    console.log(`  Vendas aprovadas no periodo:        ${total}`);
    console.log(`  Escondem preco HOJE (legacy):       ${legacyHidden}  (${pct(legacyHidden)})`);
    console.log(`  Esconderiam com TOKEN-ONLY:         ${tokenHidden}  (${pct(tokenHidden)})`);
    console.log(`  >>> PERDERIAM o preco escondido:    ${wouldLosePrice}  (${pct(wouldLosePrice)})  <<<`);
    console.log(`  Ja veem preco hoje (sem mudanca):   ${alreadyPrice}  (${pct(alreadyPrice)})`);

    console.log('\n━━━ POR DIA (cobertura token-only vs legacy) ━━━');
    console.log('  dia          vendas  token   legacy   perderiam');
    for (const d of [...perDay.keys()].sort().reverse()) {
        const r = perDay.get(d);
        const lose = r.legacy - r.token < 0 ? 0 : r.legacy - r.token;
        const tp = r.total ? (r.token / r.total * 100).toFixed(0) : '0';
        console.log(`  ${d}   ${String(r.total).padStart(5)}  ${String(r.token).padStart(5)}  ${String(r.legacy).padStart(6)}   ${String(lose).padStart(6)} (${tp}% token)`);
    }

    if (losers.length) {
        console.log('\n━━━ AMOSTRA dos que perderiam o preco escondido ━━━');
        for (const l of losers) console.log(`  ${l.dia} ${l.email} | fbc_tx=${l.tx_fbc} | camp=${l.camp || '-'}`);
    }
    console.log('\n  Regra de seguranca: so ligue quando "perderiam" estiver perto de 0%.');
    await c.end();
})().catch(e => { console.error('Erro:', e.message); process.exit(1); });
