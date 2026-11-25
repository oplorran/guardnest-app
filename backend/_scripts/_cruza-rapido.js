'use strict';
require('dotenv').config({ path: require('path').resolve(__dirname, '..', '..', '.env') });
const { Pool } = require('pg');
const https = require('https');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false }, statement_timeout: 120000 });
const TZ = 'America/Sao_Paulo';

function fetchJSON(url, headers = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    https.get({ hostname: u.hostname, path: u.pathname + u.search, headers: { ...headers, Accept: 'application/json' } }, (res) => {
      let d = '';
      res.on('data', c => d += c);
      res.on('end', () => { try { resolve(JSON.parse(d)); } catch { resolve(d); } });
    }).on('error', reject);
  });
}

const brl = n => `R$ ${Number(n || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`;
const usd = n => `$ ${Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })}`;
const sep = '═'.repeat(72);

(async () => {
  console.log('\n' + sep);
  console.log('  CRUZAMENTO RÁPIDO: PAGGINS × RESEND  (' + new Date().toLocaleDateString('pt-BR') + ')');
  console.log(sep);

  // ── 1. Recargas Paggins (ontem + hoje) ──
  console.log('\n── 1. RECARGAS PAGGINS (ontem + hoje) ──');
  const rec = await pool.query(`
    SELECT LOWER(email) AS email, status, credits, amount_cents, currency,
           (created_at AT TIME ZONE $1)::date::text AS dia,
           to_char(created_at AT TIME ZONE $1, 'HH24:MI') AS hora
    FROM zapspy_recharges
    WHERE (created_at AT TIME ZONE $1)::date >= (now() AT TIME ZONE $1)::date - 1
    ORDER BY created_at DESC
  `, [TZ]);
  const porDia = {};
  for (const r of rec.rows) {
    const k = `${r.dia}|${r.status}`;
    if (!porDia[k]) porDia[k] = { dia: r.dia, status: r.status, n: 0, total: 0 };
    porDia[k].n++;
    porDia[k].total += (r.amount_cents || 0) / 100;
  }
  for (const v of Object.values(porDia).sort((a, b) => b.dia.localeCompare(a.dia))) {
    console.log(`  ${v.dia} | ${v.status.padEnd(10)} | ${String(v.n).padStart(3)} recargas | ${brl(v.total)}`);
  }

  // ── 2. Transactions aprovadas (ontem + hoje) ──
  console.log('\n── 2. TRANSACTIONS APROVADAS (ontem + hoje) ──');
  const tx = await pool.query(`
    SELECT LOWER(email) AS email, product, value, funnel_language AS lang,
           (created_at AT TIME ZONE $1)::date::text AS dia,
           to_char(created_at AT TIME ZONE $1, 'HH24:MI') AS hora
    FROM transactions
    WHERE status = 'approved'
      AND (created_at AT TIME ZONE $1)::date >= (now() AT TIME ZONE $1)::date - 1
    ORDER BY created_at DESC
  `, [TZ]);
  console.log(`  Total: ${tx.rows.length} vendas aprovadas`);
  const txPorDia = {};
  for (const r of tx.rows) {
    if (!txPorDia[r.dia]) txPorDia[r.dia] = { n: 0, receita: 0 };
    txPorDia[r.dia].n++;
    const v = parseFloat(String(r.value).replace(/[^0-9.]/g, '')) || 0;
    txPorDia[r.dia].receita += v;
  }
  for (const [dia, v] of Object.entries(txPorDia).sort((a, b) => b[0].localeCompare(a[0]))) {
    console.log(`  ${dia}: ${v.n} vendas | ${brl(v.receita)}`);
  }

  // ── 3. E-mails disparados (banco, ontem + hoje) ──
  console.log('\n── 3. E-MAILS DISPATCH (ontem + hoje) ──');
  const disp = await pool.query(`
    SELECT (sent_at AT TIME ZONE $1)::date::text AS dia,
           category, language, count(*)::int AS n
    FROM email_dispatch_log
    WHERE status = 'sent'
      AND (sent_at AT TIME ZONE $1)::date >= (now() AT TIME ZONE $1)::date - 1
    GROUP BY 1, 2, 3 ORDER BY 1 DESC, 4 DESC
  `, [TZ]);
  if (disp.rows.length) {
    for (const r of disp.rows) console.log(`  ${r.dia} | ${r.category} (${r.language}): ${r.n}`);
  } else {
    console.log('  (nenhum nos últimos 7 dias)');
  }

  // ── 4. Resend API: últimos e-mails ──
  console.log('\n── 4. RESEND API: últimos e-mails ──');
  for (const [label, key] of [['Transacional', process.env.RESEND_API_KEY], ['Blast', process.env.RESEND_BLAST_API_KEY]]) {
    if (!key) { console.log(`  [${label}] sem chave`); continue; }
    try {
      const r = await fetchJSON('https://api.resend.com/emails', { Authorization: `Bearer ${key}` });
      const emails = (r.data || []);
      console.log(`\n  [${label}] ${emails.length} mais recentes:`);
      for (const e of emails.slice(0, 20)) {
        const to = Array.isArray(e.to) ? e.to.join(',') : e.to;
        const dt = e.created_at ? new Date(e.created_at).toLocaleString('pt-BR', { timeZone: TZ }) : '?';
        console.log(`    ${dt} | ${(to || '').substring(0, 40).padEnd(40)} | ${(e.subject || '').substring(0, 55)}`);
      }
    } catch (e) { console.log(`  [${label}] ERRO: ${e.message}`); }
  }

  // ── 5. Coletar emails únicos de compradores (recharges + transactions 7d) ──
  const emailsCompradores = new Set();
  for (const r of rec.rows) if (r.email) emailsCompradores.add(r.email.toLowerCase());
  for (const r of tx.rows) if (r.email) emailsCompradores.add(r.email.toLowerCase());
  
  console.log(`\n── 5. CRUZAMENTO: ${emailsCompradores.size} compradores únicos (7d) × e-mails ──`);

  // buscar dispatches para esses emails
  if (emailsCompradores.size) {
    const arr = [...emailsCompradores];
    const placeholders = arr.map((_, i) => `$${i + 1}`).join(',');
    
    const dispatched = await pool.query(`
      SELECT LOWER(email) AS email, category, language,
             to_char(sent_at AT TIME ZONE 'America/Sao_Paulo', 'DD/MM HH24:MI') AS enviado_em
      FROM email_dispatch_log
      WHERE status = 'sent' AND sent_at > now() - interval '30 days'
        AND LOWER(email) IN (${placeholders})
      ORDER BY sent_at DESC
    `, arr);

    // cliques
    const clicks = await pool.query(`
      SELECT DISTINCT LOWER(t.email) AS email
      FROM email_tracking t
      JOIN email_tracking_events e ON e.track_id = t.track_id
      WHERE e.event_type = 'click' AND e.created_at > now() - interval '30 days'
        AND LOWER(t.email) IN (${placeholders})
    `, arr);
    const clickSet = new Set(clicks.rows.map(r => r.email));

    // agrupar dispatches por email
    const dispMap = {};
    for (const r of dispatched.rows) {
      if (!dispMap[r.email]) dispMap[r.email] = [];
      dispMap[r.email].push(r);
    }

    let comEmail = 0, comClique = 0, semEmail = 0;
    
    console.log('\n  Email                               | Recargas | TX Aprov | Dispatch (30d)              | Clicou');
    console.log('  ' + '-'.repeat(100));

    for (const em of arr) {
      const nRec = rec.rows.filter(r => r.email === em).length;
      const nTx = tx.rows.filter(r => r.email === em).length;
      const disps = dispMap[em] || [];
      const clicou = clickSet.has(em);

      if (disps.length) comEmail++;
      else semEmail++;
      if (clicou) comClique++;

      const dispInfo = disps.length
        ? disps.slice(0, 3).map(d => `${d.category}(${d.language}) ${d.enviado_em}`).join(' · ')
        : '(nenhum)';

      console.log(`  ${em.padEnd(37)} | ${String(nRec).padStart(8)} | ${String(nTx).padStart(8)} | ${dispInfo.substring(0, 27).padEnd(27)} | ${clicou ? 'SIM' : 'NÃO'}`);
    }

    console.log('\n  ── RESUMO ──');
    console.log(`  Total compradores únicos (7d):     ${emailsCompradores.size}`);
    console.log(`  Receberam e-mail (30d):            ${comEmail} (${(comEmail / emailsCompradores.size * 100).toFixed(1)}%)`);
    console.log(`  Clicaram em e-mail (30d):          ${comClique} (${(comClique / emailsCompradores.size * 100).toFixed(1)}%)`);
    console.log(`  Sem nenhum e-mail:                 ${semEmail} (${(semEmail / emailsCompradores.size * 100).toFixed(1)}%)`);
  }

  // ── 6. Recargas approved vs pending (ontem + hoje) ──
  console.log('\n── 6. STATUS DAS RECARGAS (ontem + hoje) ──');
  const statusRec = await pool.query(`
    SELECT status, count(*)::int AS n, coalesce(sum(amount_cents / 100.0), 0)::numeric AS total
    FROM zapspy_recharges
    WHERE (created_at AT TIME ZONE $1)::date >= (now() AT TIME ZONE $1)::date - 1
    GROUP BY status ORDER BY 2 DESC
  `, [TZ]);
  for (const r of statusRec.rows) console.log(`  ${r.status.padEnd(12)}: ${String(r.n).padStart(4)} recargas | ${brl(r.total)}`);

  console.log('\n' + sep + '\n');
  await pool.end();
})().catch(e => { console.error('FATAL:', e); process.exit(1); });
