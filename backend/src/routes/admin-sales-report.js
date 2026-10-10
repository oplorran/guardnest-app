const express = require('express');
const router = express.Router();
const pool = require('../database');
const { authenticateToken, requireAdmin } = require('../middleware');

// ---------------------------------------------------------------------------
// Relatório de vendas por país (baseado 100% na tabela transactions).
// País vem direto do checkout (raw_data.customer.country em ISO2 para PerfectPay,
// ou raw_data."País" por extenso em PT para o formato Monetizze). Valores em USD
// (o `value` já é numérico normalizado; >99,9% das vendas são cobradas em USD).
// Classifica cada produto em front / upsell / crédito e cada venda em
// aprovada / reembolso / chargeback.
// ---------------------------------------------------------------------------

const ISO2PT = {
  US:'Estados Unidos', GB:'Reino Unido', AU:'Austrália', CA:'Canadá', MX:'México', IN:'Índia',
  ZA:'África do Sul', NG:'Nigéria', ES:'Espanha', AR:'Argentina', AE:'Emirados Árabes Unidos',
  PH:'Filipinas', NL:'Países Baixos', CL:'Chile', DE:'Alemanha', BR:'Brasil', IL:'Israel',
  FR:'França', BE:'Bélgica', CO:'Colômbia', PR:'Porto Rico', IT:'Itália', SA:'Arábia Saudita',
  NZ:'Nova Zelândia', KE:'Quênia', MY:'Malásia', IE:'Irlanda', CH:'Suíça', EG:'Egito',
  GH:'Gana', JM:'Jamaica', SG:'Singapura', SE:'Suécia', ID:'Indonésia', PT:'Portugal',
  GR:'Grécia', TZ:'Tanzânia', ZM:'Zâmbia', RO:'Romênia', HR:'Croácia', DO:'República Dominicana',
  TR:'Turquia', BD:'Bangladesh', DK:'Dinamarca', NO:'Noruega', TH:'Tailândia', PK:'Paquistão',
  PG:'Papua Nova Guiné', EC:'Equador', QA:'Catar', TT:'Trinidad e Tobago', CY:'Chipre',
  BS:'Bahamas', CR:'Costa Rica', HK:'Hong Kong', AT:'Áustria', VE:'Venezuela', FI:'Finlândia',
  MA:'Marrocos', JP:'Japão', GU:'Guam', KY:'Ilhas Cayman', BG:'Bulgária', PA:'Panamá',
  MT:'Malta', CZ:'República Tcheca', LK:'Sri Lanka', GY:'Guiana', RS:'Sérvia', OM:'Omã',
  IS:'Islândia', LB:'Líbano', SI:'Eslovênia', MU:'Maurício', UA:'Ucrânia', BB:'Barbados',
  KW:'Kuwait', BA:'Bósnia e Herzegovina', NA:'Namíbia', BW:'Botsuana', AL:'Albânia',
  SV:'El Salvador', CM:'Camarões', JO:'Jordânia', LR:'Libéria', LU:'Luxemburgo', GT:'Guatemala',
  HN:'Honduras', LT:'Lituânia', BO:'Bolívia', HU:'Hungria', SL:'Serra Leoa', GE:'Geórgia',
  PY:'Paraguai', SK:'Eslováquia', AO:'Angola', LC:'Santa Lúcia', LV:'Letônia', AW:'Aruba',
  MV:'Maldivas', TW:'Taiwan', TC:'Ilhas Turks e Caicos', TN:'Tunísia', IQ:'Iraque',
  SC:'Seicheles', MZ:'Moçambique', KZ:'Cazaquistão', FJ:'Fiji', NP:'Nepal', ET:'Etiópia',
  AG:'Antígua e Barbuda', DZ:'Argélia', VN:'Vietnã', KR:'Coreia do Sul', SN:'Senegal',
  AZ:'Azerbaijão', GP:'Guadalupe', VG:'Ilhas Virgens Britânicas', RW:'Ruanda', MQ:'Martinica',
  HT:'Haiti', EE:'Estônia', UZ:'Uzbequistão', BZ:'Belize', GD:'Granada', PS:'Palestina',
  VI:'Ilhas Virgens Americanas', SB:'Ilhas Salomão', VC:'São Vicente e Granadinas',
  CI:'Costa do Marfim', LS:'Lesoto', MW:'Malawi', MK:'Macedônia do Norte', KH:'Camboja',
  AM:'Armênia', GN:'Guiné', ME:'Montenegro', LA:'Laos', RE:'Reunião', GF:'Guiana Francesa',
  AS:'Samoa Americana', DM:'Dominica', YE:'Iêmen', TL:'Timor-Leste', PF:'Polinésia Francesa',
  MP:'Marianas Setentrionais', WS:'Samoa', MN:'Mongólia', BN:'Brunei', PW:'Palau',
  BF:'Burkina Faso', TD:'Chade', MC:'Mônaco', CF:'Rep. Centro-Africana',
  KN:'São Cristóvão e Neves', CN:'China', BJ:'Benin', MG:'Madagáscar', SO:'Somália',
  GI:'Gibraltar', GM:'Gâmbia', DJ:'Djibuti', GQ:'Guiné Equatorial', LI:'Liechtenstein',
  CV:'Cabo Verde', AI:'Anguilla', BY:'Bielorrússia', BT:'Butão', IO:'Terr. Brit. Oceano Índico',
  KG:'Quirguistão', VU:'Vanuatu', TG:'Togo', TO:'Tonga', GL:'Groenlândia', AD:'Andorra',
  RU:'Rússia', MH:'Ilhas Marshall', NE:'Níger', TV:'Tuvalu', GW:'Guiné-Bissau', SD:'Sudão',
  FO:'Ilhas Faroé', CW:'Curaçao', GA:'Gabão', SX:'Sint Maarten', XK:'Kosovo', LY:'Líbia',
  PE:'Peru', SR:'Suriname', FM:'Micronésia', CG:'Congo', CD:'República Dem. do Congo',
  JE:'Jersey', UG:'Uganda', NI:'Nicarágua', PL:'Polônia', BM:'Bermudas', BH:'Barém',
  SY:'Síria', SZ:'Suazilândia', ZW:'Zimbábue', KM:'Comores', MR:'Mauritânia', AF:'Afeganistão',
  YT:'Mayotte', TJ:'Tajiquistão', UY:'Uruguai',
};

const norm = (s) => (s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
const PT2ISO = {};
for (const [iso, pt] of Object.entries(ISO2PT)) PT2ISO[norm(pt)] = iso;
Object.assign(PT2ISO, { [norm('Suazilândia')]: 'SZ', [norm('Zimbábue')]: 'ZW' });

function toISO(raw) {
  if (!raw) return null;
  const r = String(raw).trim();
  if (/^[A-Z]{2}$/.test(r)) return r;
  return PT2ISO[norm(r)] || null;
}
function flagEmoji(iso) {
  if (!/^[A-Z]{2}$/.test(iso)) return '🌍';
  return String.fromCodePoint(...[...iso].map((c) => 127397 + c.charCodeAt(0)));
}

const { productTier: classify } = require('../lib/product-tier');

const REFUND = new Set(['refunded', 'refund_pending']);
const r2 = (n) => Math.round(n * 100) / 100;

function normPhone(p) {
  if (!p) return '';
  const d = String(p).replace(/\D/g, '');
  return (d.length >= 8 && d.length <= 15) ? d : '';
}
function firstName(n) {
  if (!n) return '';
  const t = String(n).trim().split(/\s+/)[0];
  return norm(t).replace(/[^a-z]/g, '');
}
function csvCell(v) { return '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"'; }

router.get('/api/admin/sales-report/by-country', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const { startDate, endDate } = req.query;
    const start = startDate ? new Date(startDate + 'T00:00:00') : null;
    const end = endDate ? new Date(endDate + 'T23:59:59.999') : null;

    const q = `
      SELECT
        COALESCE(NULLIF(raw_data->'customer'->>'country',''),
                 CASE WHEN raw_data->>'País' LIKE 'countries.%' THEN NULL
                      ELSE NULLIF(raw_data->>'País','') END) AS country_raw,
        product, status,
        COUNT(*)::int AS cnt,
        SUM(CASE WHEN value ~ '^[0-9]+(\\.[0-9]+)?$' THEN value::numeric ELSE 0 END) AS total
      FROM transactions
      WHERE ($1::timestamptz IS NULL OR created_at >= $1)
        AND ($2::timestamptz IS NULL OR created_at <= $2)
      GROUP BY 1,2,3`;
    const { rows } = await pool.query(q, [start, end]);

    const C = {};
    const rec = (iso) => {
      if (!C[iso]) {
        C[iso] = {
          iso, name: iso === 'DESCONHECIDO' ? 'Desconhecido' : (ISO2PT[iso] || iso),
          code: /^[A-Z]{2}$/.test(iso) ? iso : 'XX', flag: iso === 'DESCONHECIDO' ? '🌍' : flagEmoji(iso),
          salesCnt: 0, salesVal: 0, frontCnt: 0, frontVal: 0, upCnt: 0, upVal: 0,
          crCnt: 0, crVal: 0, refCnt: 0, refVal: 0, cbCnt: 0, cbVal: 0,
        };
      }
      return C[iso];
    };

    for (const row of rows) {
      const iso = row.country_raw ? (toISO(row.country_raw) || 'DESCONHECIDO') : 'DESCONHECIDO';
      const o = rec(iso);
      const cnt = Number(row.cnt) || 0;
      const val = Number(row.total) || 0;
      const cat = classify(row.product);
      if (row.status === 'approved') {
        o.salesCnt += cnt; o.salesVal += val;
        if (cat === 'front') { o.frontCnt += cnt; o.frontVal += val; }
        else if (cat === 'upsell') { o.upCnt += cnt; o.upVal += val; }
        else { o.crCnt += cnt; o.crVal += val; }
      } else if (REFUND.has(row.status)) { o.refCnt += cnt; o.refVal += val; }
      else if (row.status === 'chargeback') { o.cbCnt += cnt; o.cbVal += val; }
    }

    const countries = Object.values(C)
      .map((o) => {
        const netVal = o.salesVal - o.refVal - o.cbVal;
        for (const k of ['salesVal', 'frontVal', 'upVal', 'crVal', 'refVal', 'cbVal']) o[k] = r2(o[k]);
        return { ...o, netVal: r2(netVal) };
      })
      .filter((o) => o.salesCnt > 0 || o.refCnt > 0 || o.cbCnt > 0)
      .sort((a, b) => b.salesVal - a.salesVal);

    const totals = countries.reduce((t, o) => {
      for (const k of ['salesCnt', 'salesVal', 'frontCnt', 'frontVal', 'upCnt', 'upVal',
        'crCnt', 'crVal', 'refCnt', 'refVal', 'cbCnt', 'cbVal', 'netVal']) t[k] = (t[k] || 0) + o[k];
      return t;
    }, {});
    for (const k of Object.keys(totals)) if (k.endsWith('Val')) totals[k] = r2(totals[k]);

    res.json({
      currency: 'USD',
      generatedAt: new Date().toISOString(),
      dateRange: startDate && endDate ? { startDate, endDate } : null,
      totals,
      countries,
    });
  } catch (error) {
    console.error('[sales-report/by-country] error:', error);
    res.status(500).json({ error: 'Failed to build sales-by-country report' });
  }
});

// ---------------------------------------------------------------------------
// Listas de público (Custom Audience / Value-Based Lookalike).
// Base: TODA a tabela transactions (16k+ compradores, histórico inteiro).
// Enriquece telefone de leads + insta_stalker_leads.
// Formato Meta: email, phone, fn, ln, country, value (LTV em USD).
// Filtros: all | clean | upsell | top10 | exclude_cb | exclude_ref
// ---------------------------------------------------------------------------

function splitName(raw) {
  if (!raw) return { fn: '', ln: '' };
  const parts = String(raw).trim().split(/\s+/);
  const fn = norm(parts[0]).replace(/[^a-z]/g, '');
  const ln = parts.length > 1 ? norm(parts.slice(1).join(' ')).replace(/[^a-z ]/g, '').trim() : '';
  return { fn, ln };
}

// Options metadata for the UI selector
router.get('/api/admin/sales-report/audience-options', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const q = `
      SELECT
        COUNT(*) FILTER (WHERE purchases > 0) AS total,
        COUNT(*) FILTER (WHERE purchases > 0 AND NOT has_cb AND NOT has_ref) AS clean,
        COUNT(*) FILTER (WHERE purchases >= 2 AND NOT has_cb AND NOT has_ref) AS upsell,
        COUNT(*) FILTER (WHERE has_cb) AS exclude_cb,
        COUNT(*) FILTER (WHERE has_ref AND NOT has_cb) AS exclude_ref,
        ROUND(PERCENTILE_CONT(0.9) WITHIN GROUP (ORDER BY ltv)
              FILTER (WHERE purchases > 0 AND NOT has_cb AND NOT has_ref)::numeric, 2) AS top10_cutoff
      FROM (
        SELECT lower(trim(email)) e,
          SUM(CASE WHEN status='approved' AND value ~ '^[0-9]+(\\.[0-9]+)?$' THEN value::numeric ELSE 0 END) ltv,
          COUNT(*) FILTER (WHERE status='approved') purchases,
          BOOL_OR(status='chargeback') has_cb,
          BOOL_OR(status IN ('refunded','refund_pending')) has_ref
        FROM transactions WHERE email IS NOT NULL AND email <> '' GROUP BY 1
      ) s`;
    const { rows } = await pool.query(q);
    const r = rows[0];
    const top10Count = Math.ceil(Number(r.clean) * 0.1);
    res.json({
      options: [
        { id: 'all',        label: `Todos os compradores`,                   count: Number(r.total) },
        { id: 'clean',      label: `Compradores limpos (sem CB/reembolso)`,   count: Number(r.clean) },
        { id: 'upsell',     label: `Compradores limpos com upsell (2+ compras)`, count: Number(r.upsell) },
        { id: 'top10',      label: `Top 10% por LTV (acima de $${r.top10_cutoff})`, count: top10Count },
        { id: 'exclude_cb', label: `EXCLUSÃO: chargeback`,                    count: Number(r.exclude_cb) },
        { id: 'exclude_ref',label: `EXCLUSÃO: reembolso (sem CB)`,            count: Number(r.exclude_ref) },
      ],
    });
  } catch (error) {
    console.error('[sales-report/audience-options] error:', error);
    res.status(500).json({ error: 'Failed to get audience options' });
  }
});

// CSV de compradores — formato Meta value-based: email, phone, fn, ln, country, value.
// Base: transactions inteira (todo o histórico). Enriquece phone de leads + insta.
router.get('/api/admin/sales-report/audience.csv', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const filter = String(req.query.filter || req.query.type || 'clean');

    // 1) All buyer stats from transactions
    const bq = await pool.query(`
      SELECT lower(trim(email)) AS email,
        MAX(COALESCE(NULLIF(raw_data->'customer'->>'full_name',''), NULLIF(name,''), NULLIF(raw_data->>'NomeCliente',''))) AS name,
        SUM(CASE WHEN status='approved' AND value ~ '^[0-9]+(\\.[0-9]+)?$' THEN value::numeric ELSE 0 END) AS ltv,
        COUNT(*) FILTER (WHERE status='approved') AS purchases,
        BOOL_OR(status='chargeback') AS has_cb,
        BOOL_OR(status IN ('refunded','refund_pending')) AS has_ref,
        MAX(COALESCE(NULLIF(raw_data->'customer'->>'country',''),
            CASE WHEN raw_data->>'País' LIKE 'countries.%' THEN NULL ELSE NULLIF(raw_data->>'País','') END)) AS country_raw,
        MAX(NULLIF(phone,'')) AS tx_phone
      FROM transactions WHERE email IS NOT NULL AND email <> '' GROUP BY 1`);

    // 2) Phone enrichment maps
    const phoneMap = new Map();
    const addPhone = (email, phone, country) => {
      const e = (email || '').toLowerCase().trim(); if (!e) return;
      if (!phoneMap.has(e)) phoneMap.set(e, { phone: '', country: '' });
      const cur = phoneMap.get(e);
      if (!cur.phone && phone) cur.phone = phone;
      if (!cur.country && country) cur.country = country;
    };
    const ld = await pool.query(`
      SELECT lower(trim(email)) email, lower(trim(email_checkout)) email_co, NULLIF(whatsapp,'') phone,
        COALESCE(NULLIF(country_code,''),NULLIF(country,'')) country
      FROM leads WHERE (email<>'' OR email_checkout<>'') AND whatsapp IS NOT NULL AND whatsapp<>''`);
    for (const r of ld.rows) { addPhone(r.email, r.phone, r.country); addPhone(r.email_co, r.phone, r.country); }
    const ins = await pool.query(`
      SELECT lower(trim(email)) email, lower(trim(email_checkout)) email_co, NULLIF(phone,'') phone,
        COALESCE(NULLIF(country_code,''),NULLIF(country,'')) country
      FROM insta_stalker_leads WHERE (email<>'' OR email_checkout<>'') AND phone IS NOT NULL AND phone<>''`);
    for (const r of ins.rows) { addPhone(r.email, r.phone, r.country); addPhone(r.email_co, r.phone, r.country); }

    // 3) Compute top-10% LTV cutoff for 'top10' filter
    let top10Cutoff = 0;
    if (filter === 'top10') {
      const clean = bq.rows.filter(r => Number(r.purchases) > 0 && !r.has_cb && !r.has_ref).map(r => Number(r.ltv)).sort((a, b) => a - b);
      if (clean.length) top10Cutoff = clean[Math.floor(clean.length * 0.9)] || 0;
    }

    // 4) Filter + build CSV
    const lines = ['email,phone,fn,ln,country,value'];
    let count = 0;
    for (const r of bq.rows) {
      const email = (r.email || '').toLowerCase().trim();
      if (!email || !email.includes('@')) continue;
      const purchases = Number(r.purchases) || 0;
      const ltv = Number(r.ltv) || 0;
      const hasCb = r.has_cb;
      const hasRef = r.has_ref;

      let include = false;
      switch (filter) {
        case 'all': include = purchases > 0; break;
        case 'clean': include = purchases > 0 && !hasCb && !hasRef; break;
        case 'upsell': include = purchases >= 2 && !hasCb && !hasRef; break;
        case 'top10': include = purchases > 0 && !hasCb && !hasRef && ltv >= top10Cutoff; break;
        case 'exclude_cb': include = hasCb; break;
        case 'exclude_ref': include = hasRef && !hasCb; break;
        default: include = purchases > 0;
      }
      if (!include) continue;

      const enr = phoneMap.get(email) || {};
      const phone = normPhone(r.tx_phone) || normPhone(enr.phone);
      const isoRaw = toISO(r.country_raw) || toISO(enr.country);
      const country = isoRaw && /^[A-Z]{2}$/.test(isoRaw) ? isoRaw.toLowerCase() : '';
      const { fn, ln } = splitName(r.name);
      const value = r2(ltv);

      lines.push([email, phone, fn, ln, country, value].map(csvCell).join(','));
      count++;
    }

    const fname = `compradores-${filter}-${new Date().toISOString().slice(0, 10)}.csv`;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${fname}"`);
    res.send('\ufeff' + lines.join('\n'));
    console.log(`[audience.csv] filter=${filter} -> ${count} rows`);
  } catch (error) {
    console.error('[sales-report/audience.csv] error:', error);
    res.status(500).json({ error: 'Failed to build audience CSV' });
  }
});

// ---------------------------------------------------------------------------
// Semeador de pixel: envia Purchase (62 dias) com enriquecimento completo
// (IP, UA, fbc, fbp, telefone, país, external_id) para um pixel-alvo.
// Roda no servidor (DB interno = rápido). Lotes de 500 eventos por request.
// ---------------------------------------------------------------------------
const { hashData, normalizePhone, normalizeCountry, normalizeGender, genderFromTarget, FB_API_VERSION } = (() => {
  try { return require('../services/facebook-capi'); } catch (e) { return {}; }
})();
const hd = (v) => {
  if (typeof hashData === 'function') return hashData(v);
  if (!v) return null;
  return require('crypto').createHash('sha256').update(String(v).toLowerCase().trim()).digest('hex');
};

// Pixels reserva (espelho): recebem cópia de todo Purchase ao vivo.
const capiMirror = require('../services/capi-mirror');

router.get('/api/admin/sales-report/mirror-pixels', authenticateToken, requireAdmin, (req, res) => {
  res.json({ pixels: capiMirror.listMasked() });
});

router.post('/api/admin/sales-report/mirror-pixels', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const pixels = Array.isArray(req.body && req.body.pixels) ? req.body.pixels : null;
    if (!pixels) return res.status(400).json({ error: 'pixels obrigatório' });
    // Token novo (não mascarado) é validado na Meta antes de salvar.
    for (const p of pixels) {
      const tk = String((p && p.token) || '').trim();
      if (!tk || tk.startsWith('••••')) continue;
      const r = await fetch(`https://graph.facebook.com/${FB_API_VERSION || 'v21.0'}/${encodeURIComponent(p.id)}?fields=name&access_token=${encodeURIComponent(tk)}`);
      const j = await r.json().catch(() => ({}));
      // Token de CAPI só envia eventos; ler o pixel dá "Missing Permission" (#100)
      // mesmo com token válido. Recusa apenas token inválido/expirado (190).
      if (!r.ok && j.error && j.error.code === 190) {
        return res.status(400).json({ error: `Pixel ${p.id}: token inválido ou expirado (${j.error.message})` });
      }
      if (!p.name && j.name) p.name = j.name;
    }
    res.json({ pixels: await capiMirror.save(pixels) });
  } catch (error) {
    console.error('[mirror-pixels] error:', error);
    res.status(500).json({ error: error.message });
  }
});

router.post('/api/admin/sales-report/seed-pixel', authenticateToken, requireAdmin, async (req, res) => {
  const { pixel_id, token, dry_run } = req.body || {};
  if (!pixel_id || !token || token.length < 20) {
    return res.status(400).json({ error: 'pixel_id e token são obrigatórios' });
  }
  req.setTimeout(600000);
  res.setTimeout(600000);

  try {
    const t0 = Date.now();
    const fbApi = FB_API_VERSION || 'v21.0';

    // 1) Approved purchases last 62 days, excluding chargeback emails
    const txResult = await pool.query(`
      SELECT t.transaction_id, t.email, t.phone, t.name, t.product, t.value,
             t.created_at, t.fbc, t.fbp, t.visitor_id, t.funnel_language, t.funnel_source,
             t.raw_data->'customer'->>'ip' AS c_ip,
             t.raw_data->'customer'->>'user_agent' AS c_ua,
             t.raw_data->'customer'->>'country' AS c_country
      FROM transactions t
      WHERE t.status = 'approved' AND t.email IS NOT NULL AND t.email <> ''
        AND t.created_at >= NOW() - INTERVAL '62 days'
        AND lower(t.email) NOT IN (
          SELECT DISTINCT lower(email) FROM transactions WHERE status = 'chargeback' AND email <> ''
        )
      ORDER BY t.created_at DESC`);
    const txRows = txResult.rows;

    // 2) Collect unique buyer emails
    const emailSet = new Set();
    for (const tx of txRows) emailSet.add(tx.email.toLowerCase().trim());
    const emails = [...emailSet];

    // 3) Enrich from leads (batched) — internal DB = fast
    const leadMap = new Map();
    const BATCH_EMAILS = 500;
    for (let i = 0; i < emails.length; i += BATCH_EMAILS) {
      const batch = emails.slice(i, i + BATCH_EMAILS);
      const le = await pool.query(`
        SELECT lower(trim(COALESCE(NULLIF(email_checkout,''), email))) AS e,
          ip_address, user_agent, fbc, fbp, whatsapp, country, country_code, city, state, target_gender, visitor_id, name
        FROM leads WHERE lower(email) = ANY($1) OR lower(email_checkout) = ANY($1)
        ORDER BY created_at DESC`, [batch]);
      for (const r of le.rows) { if (r.e && !leadMap.has(r.e)) leadMap.set(r.e, r); }
    }
    // Also insta_stalker_leads
    for (let i = 0; i < emails.length; i += BATCH_EMAILS) {
      const batch = emails.slice(i, i + BATCH_EMAILS);
      const ie = await pool.query(`
        SELECT lower(trim(COALESCE(NULLIF(email_checkout,''), email))) AS e,
          phone AS whatsapp, country, country_code, city, state, target_gender, ip_address, user_agent, name
        FROM insta_stalker_leads WHERE lower(email) = ANY($1) OR lower(email_checkout) = ANY($1)
        ORDER BY created_at DESC`, [batch]);
      for (const r of ie.rows) { if (r.e && !leadMap.has(r.e)) leadMap.set(r.e, r); }
    }

    // Primeira compra aprovada de cada e-mail (histórico inteiro) → new vs existing customer
    const firstBuy = new Map();
    const fq = await pool.query(`
      SELECT lower(trim(email)) AS e, MIN(created_at) AS first_at
      FROM transactions WHERE status = 'approved' AND email IS NOT NULL AND email <> ''
      GROUP BY 1`);
    for (const r of fq.rows) firstBuy.set(r.e, new Date(r.first_at).getTime());

    // 4) Build events
    const nowSec = Math.floor(Date.now() / 1000);
    const events = [];
    const seen = new Set();
    for (const tx of txRows) {
      if (seen.has(tx.transaction_id)) continue;
      seen.add(tx.transaction_id);
      const em = tx.email.toLowerCase().trim();
      const lead = leadMap.get(em) || {};
      const et = Math.floor(new Date(tx.created_at).getTime() / 1000);
      // Meta recusa/avisa "website" com mais de 7 dias; margem evita a borda.
      const actionSource = (nowSec - et) < 6.5 * 86400 ? 'website' : 'physical_store';
      const val = parseFloat(tx.value) || 0;
      const fbc = tx.fbc || lead.fbc || null;
      const fbp = tx.fbp || lead.fbp || null;
      const phone = lead.whatsapp || tx.phone || null;
      const country = lead.country_code || lead.country || tx.c_country || null;
      const ip = lead.ip_address || tx.c_ip || null;
      const ua = lead.user_agent || tx.c_ua || null;
      const vid = tx.visitor_id || lead.visitor_id || null;
      // nome mais completo entre checkout e lead (maximiza sobrenome)
      const names = [tx.name, lead.name].map(v => (v || '').trim()).filter(Boolean);
      const nameStr = names.sort((a, b) => b.split(/\s+/).length - a.split(/\s+/).length)[0] || null;
      const lang = tx.funnel_language || 'en';
      const prod = (tx.product || '').toLowerCase();
      const funnel = prod.includes('gram') || prod.includes('spia') || prod.includes('espion') ? 'instagram' : 'whatsapp';
      const sourceUrl = `https://zapstalker.com/${funnel}/${lang}/`;
      // geo offline (grátis) p/ cidade/estado quando o lead não tem
      let city = lead.city || null, state = lead.state || null;
      if ((!city || !state) && ip) {
        try { const g = require('../services/geolocation').getGeoLocal(ip); if (g) { city = city || g.city; state = state || g.state; } } catch (_e) {}
      }
      const gender = typeof genderFromTarget === 'function' ? genderFromTarget(lead.target_gender) : null;

      const userData = {};
      userData.em = [hd(em)];
      if (phone) { const np = typeof normalizePhone === 'function' ? normalizePhone(phone, country) : phone.replace(/\D/g, ''); if (np) userData.ph = [hd(np)]; }
      if (nameStr) { const parts = nameStr.trim().split(/\s+/); userData.fn = [hd(parts[0])]; if (parts.length > 1) userData.ln = [hd(parts.slice(1).join(' '))]; }
      if (fbc) userData.fbc = fbc;
      if (fbp) userData.fbp = fbp;
      if (ip) userData.client_ip_address = ip;
      if (ua) userData.client_user_agent = ua;
      if (country) { const nc = typeof normalizeCountry === 'function' ? normalizeCountry(country) : country.toLowerCase(); if (nc) userData.country = [hd(nc)]; }
      if (city) { const c = String(city).toLowerCase().replace(/[^a-z]/g, ''); if (c) userData.ct = [hd(c)]; }
      if (state) { const s = String(state).toLowerCase().replace(/[^a-z]/g, ''); if (s) userData.st = [hd(s)]; }
      if (gender) userData.ge = [hd(gender)];
      if (vid) userData.external_id = [hd(vid)];

      events.push({
        event_name: 'Purchase', event_time: et, event_id: `seed_${tx.transaction_id}`,
        event_source_url: sourceUrl, action_source: actionSource, user_data: userData,
        custom_data: {
          currency: 'USD', value: val, content_name: tx.product || 'Purchase',
          content_category: classify(tx.product),
          order_id: tx.transaction_id,
          customer_segmentation: new Date(tx.created_at).getTime() > (firstBuy.get(em) || Infinity)
            ? 'existing_customer_to_business' : 'new_customer_to_business',
        },
      });
    }

    const wsCount = events.filter(e => e.action_source === 'website').length;
    const psCount = events.filter(e => e.action_source === 'physical_store').length;
    const enriched = events.filter(e => e.user_data.client_ip_address).length;

    if (dry_run) {
      return res.json({
        dry_run: true, events: events.length, website: wsCount, physical_store: psCount,
        enriched_with_ip: enriched, lead_matches: leadMap.size,
        sample: events.slice(0, 2).map(e => ({ ...e, user_data: { ...e.user_data, em: '[hash]', ph: e.user_data.ph ? '[hash]' : undefined } })),
      });
    }

    // 5) Send in batches of 500
    const SEND_BATCH = 500;
    const DELAY = 300;
    let ok = 0, fail = 0;
    for (let i = 0; i < events.length; i += SEND_BATCH) {
      const batch = events.slice(i, i + SEND_BATCH);
      try {
        const resp = await fetch(`https://graph.facebook.com/${fbApi}/${pixel_id}/events?access_token=${token}`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ data: batch }),
        });
        const j = await resp.json();
        if (resp.ok) { ok += j.events_received || batch.length; }
        else { fail += batch.length; console.error(`[seed-pixel] batch error: ${(j.error?.message || '').slice(0, 200)}`); }
      } catch (e) { fail += batch.length; console.error(`[seed-pixel] network error: ${e.message}`); }
      if (i + SEND_BATCH < events.length) await new Promise(r => setTimeout(r, DELAY));
    }

    const elapsed = Math.round((Date.now() - t0) / 1000);
    console.log(`[seed-pixel] DONE pixel=${pixel_id} sent=${ok} fail=${fail} enriched=${enriched}/${events.length} time=${elapsed}s`);

    res.json({
      success: true, pixel_id, events_total: events.length,
      events_accepted: ok, events_failed: fail,
      website: wsCount, physical_store: psCount,
      lead_matches: leadMap.size, enriched_with_ip: enriched,
      elapsed_seconds: elapsed,
    });
  } catch (error) {
    console.error('[seed-pixel] error:', error);
    res.status(500).json({ error: 'Seed failed: ' + error.message });
  }
});

module.exports = router;
