/* eslint-disable */
// READ-ONLY audit. Compares upsell-mode classification under the current
// (legacy) logic vs the strict token-only logic, over recent approved sales.
// Single-pass strategy (fast): pull recent tx, then the relevant leads once,
// then classify in JS. Run: railway run -- node backend/_scripts/audit-upsell-token.js [days]
const { Client } = require('pg');

const DAYS = Math.min(parseInt(process.argv[2] || '30', 10) || 30, 120);
const TOKEN = (process.env.UPSELL_AD_TOKEN || '').trim().toLowerCase();
const PAID_UTM_RE = /(fb|face|google|ig|insta|meta|tiktok|kwai|bing|cpc|paid)/i;

(async () => {
    if (!TOKEN) {
        console.log('UPSELL_AD_TOKEN vazio no ambiente — token-only nao funcionaria. Abortando.');
        process.exit(1);
    }
    const masked = TOKEN.length <= 4 ? TOKEN : TOKEN.slice(0, 3) + '***' + TOKEN.slice(-2);
    console.log(`\nAuditoria token-only (ultimos ${DAYS} dias) — token=${masked}\n`);

    const c = new Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
    await c.connect();

    const txRes = await c.query(`
        SELECT transaction_id, lower(email) AS email, fbc, gclid, visitor_id, created_at
        FROM transactions
        WHERE status = 'approved' AND created_at >= NOW() - INTERVAL '${DAYS} days'`);
    const txs = txRes.rows;
    console.log(`Compras aprovadas no periodo: ${txs.length}`);
    if (txs.length === 0) { await c.end(); return; }

    const emails = [...new Set(txs.map(t => t.email).filter(Boolean))];
    const vids = [...new Set(txs.map(t => t.visitor_id).filter(Boolean))];

    // One pass: pull only the leads relevant to these buyers.
    const leadsRes = await c.query(`
        SELECT lower(email) AS email, visitor_id, fbc, gclid,
               utm_source, utm_medium, utm_campaign, utm_content, utm_term
        FROM leads
        WHERE lower(email) = ANY($1::text[]) OR visitor_id = ANY($2::text[])`,
        [emails, vids]);

    const byEmail = new Map();
    const byVid = new Map();
    const blob = (l) => [l.utm_source, l.utm_medium, l.utm_campaign, l.utm_content, l.utm_term].filter(Boolean).join(' ').toLowerCase();
    for (const l of leadsRes.rows) {
        const b = blob(l);
        const flags = {
            token: TOKEN && b.indexOf(TOKEN) !== -1,
            legacy: !!(l.fbc || l.gclid) || (l.utm_source && PAID_UTM_RE.test(l.utm_source)) || (TOKEN && b.indexOf(TOKEN) !== -1),
            utm_campaign: l.utm_campaign || '', utm_source: l.utm_source || '',
        };
        if (l.email) {
            const cur = byEmail.get(l.email) || { token: false, legacy: false, utm_campaign: '', utm_source: '' };
            cur.token = cur.token || flags.token; cur.legacy = cur.legacy || flags.legacy;
            if (!cur.utm_campaign && flags.utm_campaign) cur.utm_campaign = flags.utm_campaign;
            if (!cur.utm_source && flags.utm_source) cur.utm_source = flags.utm_source;
            byEmail.set(l.email, cur);
        }
        if (l.visitor_id) {
            const cur = byVid.get(l.visitor_id) || { token: false, legacy: false };
            cur.token = cur.token || flags.token; cur.legacy = cur.legacy || flags.legacy;
            byVid.set(l.visitor_id, cur);
        }
    }

    let legacyCustomer = 0, tokenCustomer = 0, wouldLose = 0, alreadyPrice = 0;
    const losers = [];
    for (const t of txs) {
        const e = t.email ? byEmail.get(t.email) : null;
        const v = t.visitor_id ? byVid.get(t.visitor_id) : null;
        const token = (e && e.token) || (v && v.token);
        const legacy = !!(t.fbc || t.gclid) || (e && e.legacy) || (v && v.legacy);
        if (legacy) legacyCustomer++; else alreadyPrice++;
        if (token) tokenCustomer++;
        if (legacy && !token) {
            wouldLose++;
            if (losers.length < 12) losers.push({
                dia: t.created_at.toISOString().slice(0, 10), email: t.email,
                tx_fbc: !!t.fbc, tx_gclid: !!t.gclid,
                camp: (e && e.utm_campaign) || '', src: (e && e.utm_source) || '',
            });
        }
    }
    const total = txs.length;
    const pct = (n) => total ? ((n / total) * 100).toFixed(1) + '%' : '0%';

    console.log('\n━━━ CLASSIFICACAO ━━━');
    console.log(`  "customer" HOJE (legacy):   ${legacyCustomer}  (${pct(legacyCustomer)})  -> upsell SEM preco`);
    console.log(`  "customer" no TOKEN-ONLY:   ${tokenCustomer}  (${pct(tokenCustomer)})  -> upsell SEM preco`);
    console.log(`  Ja veem preco hoje:         ${alreadyPrice}  (${pct(alreadyPrice)})`);
    console.log('\n━━━ IMPACTO DE LIGAR O TOKEN-ONLY ━━━');
    console.log(`  Compradores que PASSARIAM a ver preco: ${wouldLose}  (${pct(wouldLose)})`);
    if (legacyCustomer > 0) {
        console.log(`  Mantem ${((tokenCustomer / legacyCustomer) * 100).toFixed(1)}% dos atuais "customer" escondendo o preco`);
    }
    if (losers.length) {
        console.log('\n━━━ AMOSTRA dos que passariam a ver preco ━━━');
        for (const l of losers) {
            console.log(`  ${l.dia} ${l.email} | src=${l.src || '-'} | camp=${(l.camp || '-').slice(0, 60)} | tx_fbc=${l.tx_fbc} gclid=${l.tx_gclid}`);
        }
        console.log('\n  (se "camp" nao tem o token, a campanha nao esta levando o token no utm)');
    }

    // Per-day token coverage — reveals if NEW campaigns are carrying the token.
    const perDay = new Map();
    for (const t of txs) {
        const e = t.email ? byEmail.get(t.email) : null;
        const v = t.visitor_id ? byVid.get(t.visitor_id) : null;
        const token = (e && e.token) || (v && v.token);
        const legacy = !!(t.fbc || t.gclid) || (e && e.legacy) || (v && v.legacy);
        const day = t.created_at.toISOString().slice(0, 10);
        const cur = perDay.get(day) || { total: 0, token: 0, legacy: 0 };
        cur.total++; if (token) cur.token++; if (legacy) cur.legacy++;
        perDay.set(day, cur);
    }
    console.log('\n━━━ COBERTURA DO TOKEN POR DIA (compras aprovadas) ━━━');
    console.log('  dia         total   c/token   (%)');
    const days = [...perDay.keys()].sort().reverse().slice(0, 14);
    for (const d of days) {
        const r = perDay.get(d);
        const p = r.total ? ((r.token / r.total) * 100).toFixed(1) : '0.0';
        console.log(`  ${d}   ${String(r.total).padStart(5)}   ${String(r.token).padStart(6)}   ${p.padStart(5)}%`);
    }

    // Per-campaign breakdown for the last 3 days — which campaigns carry the token.
    const RECENT_DAYS = 3;
    const cutoff = Date.now() - RECENT_DAYS * 24 * 60 * 60 * 1000;
    const camps = new Map();
    for (const t of txs) {
        if (t.created_at.getTime() < cutoff) continue;
        const e = t.email ? byEmail.get(t.email) : null;
        const token = !!(e && e.token);
        const raw = (e && e.utm_campaign) || '(sem campanha no lead)';
        const name = raw.split('|')[0].trim() || raw;
        const cur = camps.get(name) || { total: 0, token: 0 };
        cur.total++; if (token) cur.token++;
        camps.set(name, cur);
    }
    const sorted = [...camps.entries()].sort((a, b) => b[1].total - a[1].total).slice(0, 25);
    console.log(`\n━━━ CAMPANHAS (compras dos ultimos ${RECENT_DAYS} dias) ━━━`);
    console.log('  token  total  campanha');
    for (const [name, r] of sorted) {
        const mark = r.token === r.total ? ' OK ' : (r.token > 0 ? 'PART' : 'FALTA');
        console.log(`  ${mark.padEnd(5)} ${String(r.total).padStart(5)}  ${name.slice(0, 70)}`);
    }
    console.log('\n  OK=todas c/ token | FALTA=nenhuma c/ token (precisa adicionar) | PART=parcial');

    await c.end();
    console.log('\nAuditoria concluida (nada foi alterado no banco).');
})().catch(e => { console.error('Erro na auditoria:', e.message); process.exit(1); });
