const express = require('express');
const router = express.Router();
const pool = require('../database');
const appSettings = require('../services/app-settings');
const { authenticateToken, requireAdmin } = require('../middleware');
const { sendToFacebookCAPI } = require('../services/facebook-capi');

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

const FRONT = new Set([
  'zapspy.ai', 'gram detect', 'detector de infidelidad', "détecteur d'infidélité",
  'rilevatore di infedelta', 'untreue-detektor', 'gram espion', 'gram espiao', 'gram espia',
  'gram spia', 'gram spaher', 'whats spy app', 'tindr detect', 'tinder detect',
  'detector de traicoes', 'spygram',
]);
function classify(prod) {
  const p = prod || '';
  if (/cr[eéè]dit/i.test(p)) return 'credit';
  const s = p.replace(/^EXC\s*-\s*/i, '').replace(/\s*\|\s*2027\s*$/i, '').trim();
  if (FRONT.has(norm(s))) return 'front';
  return 'upsell';
}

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
// Listas de público no formato da Meta (value-based customer list):
//   email,phone,fn,ln,country,value
// Base = TODAS as transactions (não só o log de CAPI), então entra comprador
// antigo que nunca passou pelo log. value = LTV em USD (soma das aprovadas).
// ---------------------------------------------------------------------------

const SEGMENTS = {
  limpos: 'Compradores limpos (sem reembolso nem chargeback)',
  upsell: 'Compraram 2+ vezes (upsell), limpos',
  top: 'Top 10% por valor gasto (LTV)',
  compradores: 'Todos que já compraram (exclusão de cliente atual)',
  chargeback: 'Chargeback (lista de exclusão)',
  reembolso: 'Reembolso (lista de exclusão)',
};

function csvField(v) {
  const s = String(v == null ? '' : v);
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
function splitName(n) {
  const parts = norm(n).replace(/[^a-z\s]/g, ' ').split(/\s+/).filter(Boolean);
  return { fn: parts[0] || '', ln: parts.slice(1).join('') };
}

const AUDIENCE_SQL = `
WITH per AS (
  SELECT lower(btrim(email)) AS email,
    SUM(CASE WHEN status = 'approved' AND value ~ '^[0-9]+(\\.[0-9]+)?$' THEN value::numeric ELSE 0 END) AS ltv,
    COUNT(*) FILTER (WHERE status = 'approved')::int AS compras,
    BOOL_OR(status = 'chargeback') AS cb,
    BOOL_OR(status IN ('refunded','refund_pending')) AS rf,
    MAX(NULLIF(phone,'')) AS phone,
    MAX(COALESCE(NULLIF(raw_data->'customer'->>'country',''),
         CASE WHEN raw_data->>'País' LIKE 'countries.%' THEN NULL ELSE NULLIF(raw_data->>'País','') END)) AS country,
    MAX(COALESCE(NULLIF(raw_data->'customer'->>'full_name',''), NULLIF(name,''), NULLIF(raw_data->>'NomeCliente',''))) AS name
  FROM transactions
  WHERE email IS NOT NULL AND btrim(email) <> ''
  GROUP BY 1
),
p90 AS (
  SELECT COALESCE(percentile_cont(0.9) WITHIN GROUP (ORDER BY ltv), 0) AS v
  FROM per WHERE compras > 0 AND NOT cb AND NOT rf
),
ld AS (
  SELECT email, MAX(phone) AS phone, MAX(country) AS country, MAX(name) AS name FROM (
    SELECT lower(btrim(email)) AS email, NULLIF(whatsapp,'') AS phone,
           COALESCE(NULLIF(country,''), NULLIF(country_code,'')) AS country, NULLIF(name,'') AS name
    FROM leads WHERE email IS NOT NULL AND btrim(email) <> ''
    UNION ALL
    SELECT lower(btrim(email_checkout)), NULLIF(whatsapp,''),
           COALESCE(NULLIF(country,''), NULLIF(country_code,'')), NULLIF(name,'')
    FROM leads WHERE email_checkout IS NOT NULL AND btrim(email_checkout) <> ''
  ) x GROUP BY email
),
ins AS (
  SELECT email, MAX(phone) AS phone, MAX(country) AS country, MAX(name) AS name FROM (
    SELECT lower(btrim(email)) AS email, NULLIF(phone,'') AS phone,
           COALESCE(NULLIF(country,''), NULLIF(country_code,'')) AS country, NULLIF(name,'') AS name
    FROM insta_stalker_leads WHERE email IS NOT NULL AND btrim(email) <> ''
    UNION ALL
    SELECT lower(btrim(email_checkout)), NULLIF(phone,''),
           COALESCE(NULLIF(country,''), NULLIF(country_code,'')), NULLIF(name,'')
    FROM insta_stalker_leads WHERE email_checkout IS NOT NULL AND btrim(email_checkout) <> ''
  ) x GROUP BY email
)
SELECT per.email,
  per.ltv, per.compras, per.cb, per.rf, p90.v AS p90,
  COALESCE(NULLIF(per.phone,''), ld.phone, ins.phone, '') AS phone,
  COALESCE(NULLIF(per.country,''), ld.country, ins.country, '') AS country_raw,
  COALESCE(NULLIF(per.name,''), ld.name, ins.name, '') AS name
FROM per
CROSS JOIN p90
LEFT JOIN ld ON ld.email = per.email
LEFT JOIN ins ON ins.email = per.email
WHERE ($1::boolean = false OR per.email IN (
  SELECT DISTINCT lower(btrim(email)) FROM capi_purchase_logs
  WHERE pixel_id = $2 AND email IS NOT NULL AND btrim(email) <> ''
))`;

function rowMatchesSegment(r, segment) {
  const clean = r.compras > 0 && !r.cb && !r.rf;
  if (segment === 'limpos') return clean;
  if (segment === 'upsell') return r.compras >= 2 && !r.cb && !r.rf;
  if (segment === 'top') return clean && Number(r.ltv) >= Number(r.p90);
  if (segment === 'compradores') return r.compras > 0;
  if (segment === 'chargeback') return !!r.cb;
  if (segment === 'reembolso') return !!r.rf && !r.cb;
  return false;
}

async function loadAudience(pixel) {
  const onlyPixel = pixel && pixel !== 'all';
  const { rows } = await pool.query(AUDIENCE_SQL, [onlyPixel, onlyPixel ? pixel : null]);
  return rows.filter((r) => r.email && r.email.includes('@'));
}

function toMetaRow(r) {
  const { fn, ln } = splitName(r.name);
  const iso = toISO(r.country_raw);
  const country = iso && /^[A-Z]{2}$/.test(iso) ? iso : '';
  const phone = normPhone(r.phone);
  const ltv = Number(r.ltv) || 0;
  const value = ltv > 0 ? ltv : (r.compras > 0 ? 0.01 : 0);
  return [r.email, phone ? '+' + phone : '', fn, ln, country, value.toFixed(2)];
}

router.get('/api/admin/sales-report/audience-pixels', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const pixel = String(req.query.pixel || 'all');
    const rows = await loadAudience(pixel);
    const segments = Object.entries(SEGMENTS).map(([id, label]) => ({
      id, label, count: rows.filter((r) => rowMatchesSegment(r, id)).length,
    }));
    const px = await pool.query(`
      SELECT pixel_id, MAX(pixel_name) AS pixel_name, COUNT(DISTINCT lower(btrim(email)))::int AS buyers
      FROM capi_purchase_logs
      WHERE pixel_id IS NOT NULL AND pixel_id <> '' AND email IS NOT NULL AND btrim(email) <> ''
      GROUP BY pixel_id ORDER BY buyers DESC`);
    res.json({
      segments,
      totalBuyers: rows.filter((r) => r.compras > 0).length,
      pixels: px.rows.map((r) => ({ pixel_id: r.pixel_id, pixel_name: r.pixel_name || r.pixel_id, buyers: r.buyers })),
    });
  } catch (error) {
    console.error('[sales-report/audience-pixels] error:', error);
    res.status(500).json({ error: 'Failed to list audience segments' });
  }
});

router.get('/api/admin/sales-report/audience.csv', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const pixel = String(req.query.pixel || 'all');
    const segment = SEGMENTS[req.query.segment] ? req.query.segment : 'limpos';
    const rows = (await loadAudience(pixel)).filter((r) => rowMatchesSegment(r, segment));
    const lines = ['email,phone,fn,ln,country,value'];
    for (const r of rows) lines.push(toMetaRow(r).map(csvField).join(','));
    const fname = `audiencia-${segment}-${pixel === 'all' ? 'todos' : pixel}-${new Date().toISOString().slice(0, 10)}.csv`;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${fname}"`);
    res.send(lines.join('\n'));
  } catch (error) {
    console.error('[sales-report/audience.csv] error:', error);
    res.status(500).json({ error: 'Failed to build audience CSV' });
  }
});

// ---------------------------------------------------------------------------
// Semear um pixel novo com eventos REAIS dos últimos 7 dias (limite da Meta).
// A data original é mantida. Compras de quem deu chargeback ou reembolso
// não entram. Modo teste (test_event_code) não grava e não conta como real.
// ---------------------------------------------------------------------------

const seedJob = {
  running: false, done: false, phase: '', pixelId: null,
  total: 0, sent: 0, failed: 0, skipped: 0,
  startedAt: null, finishedAt: null, error: null, test: false,
};

async function ensureSeedLog() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS pixel_seed_log (
      id SERIAL PRIMARY KEY,
      pixel_id VARCHAR(40) NOT NULL,
      source_key VARCHAR(140) NOT NULL,
      event_name VARCHAR(40),
      ok BOOLEAN DEFAULT false,
      error TEXT,
      created_at TIMESTAMPTZ DEFAULT NOW(),
      UNIQUE (pixel_id, source_key)
    )`);
}

function fbcOf(row) {
  if (row.lead_fbc) return row.lead_fbc;
  if (row.tx_fbc) return row.tx_fbc;
  try {
    const raw = typeof row.raw_data === 'string' ? JSON.parse(row.raw_data) : row.raw_data;
    const meta = (raw && raw.metadata) || {};
    if (meta.fbc) return meta.fbc;
    const fbclid = meta.fbclid || null;
    if (fbclid) return `fb.1.${Math.floor(new Date(row.created_at).getTime() / 1000)}.${fbclid}`;
  } catch (e) { /* ignore */ }
  return null;
}
function ipOf(row) {
  if (row.ip_address) return row.ip_address;
  try {
    const raw = typeof row.raw_data === 'string' ? JSON.parse(row.raw_data) : row.raw_data;
    return (raw && raw.customer && raw.customer.ip) || null;
  } catch (e) { return null; }
}

async function alreadySeeded(pixelId, sourceKey) {
  const r = await pool.query(
    'SELECT 1 FROM pixel_seed_log WHERE pixel_id = $1 AND source_key = $2 AND ok LIMIT 1',
    [pixelId, sourceKey]
  );
  return r.rows.length > 0;
}
async function markSeeded(pixelId, sourceKey, eventName, ok, error) {
  await pool.query(`
    INSERT INTO pixel_seed_log (pixel_id, source_key, event_name, ok, error)
    VALUES ($1,$2,$3,$4,$5)
    ON CONFLICT (pixel_id, source_key) DO UPDATE SET ok = EXCLUDED.ok, error = EXCLUDED.error, created_at = NOW()`,
    [pixelId, sourceKey, eventName, ok, error ? String(error).slice(0, 300) : null]
  );
}

async function runPool(items, width, fn) {
  let cursor = 0;
  async function worker() {
    while (cursor < items.length) {
      const i = cursor++;
      await fn(items[i]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(width, items.length || 1) }, worker));
}

async function runSeed({ pixelId, token, testCode, includeFunnel }) {
  seedJob.running = true;
  seedJob.done = false;
  seedJob.pixelId = pixelId;
  seedJob.sent = 0;
  seedJob.failed = 0;
  seedJob.skipped = 0;
  seedJob.error = null;
  seedJob.test = !!testCode;
  seedJob.startedAt = new Date().toISOString();
  seedJob.finishedAt = null;
  const capiOpts = {
    pixelIds: [pixelId],
    accessToken: token,
    skipMirror: true,
    testEventCode: testCode || null,
  };
  try {
    await ensureSeedLog();
    seedJob.phase = 'compras';
    const purchases = await pool.query(`
      SELECT t.transaction_id, lower(btrim(t.email)) AS email, t.phone, t.name, t.product, t.value,
             t.created_at, t.funnel_language, t.fbc AS tx_fbc, t.fbp AS tx_fbp, t.visitor_id, t.raw_data,
             l.ip_address, l.user_agent, l.fbc AS lead_fbc, l.fbp AS lead_fbp,
             l.country_code, l.city, l.state, l.whatsapp
      FROM transactions t
      LEFT JOIN LATERAL (
        SELECT ip_address, user_agent, fbc, fbp, country_code, city, state, whatsapp
        FROM leads
        WHERE lower(btrim(email)) = lower(btrim(t.email))
           OR lower(btrim(email_checkout)) = lower(btrim(t.email))
        ORDER BY created_at DESC LIMIT 1
      ) l ON true
      WHERE t.status = 'approved'
        AND t.created_at >= NOW() - INTERVAL '7 days'
        AND t.email IS NOT NULL AND btrim(t.email) <> ''
        AND NOT EXISTS (
          SELECT 1 FROM transactions x
          WHERE lower(btrim(x.email)) = lower(btrim(t.email))
            AND x.status IN ('chargeback','refunded','refund_pending')
        )`);

    let funnel = [];
    if (includeFunnel) {
      const ev = await pool.query(`
        SELECT id, event_name, event_id, created_at, ip_address, user_agent, fbc, fbp, visitor_id, content_name, funnel_language
        FROM capi_event_logs
        WHERE created_at >= NOW() - INTERVAL '7 days'
          AND fb_success
          AND event_name IN ('Lead','InitiateCheckout','AddToCart')
          AND ((fbc IS NOT NULL AND fbc <> '') OR (fbp IS NOT NULL AND fbp <> ''))`);
      funnel = ev.rows;
    }
    const queue = [
      ...purchases.rows.map((r) => ({ kind: 'purchase', row: r })),
      ...funnel.map((r) => ({ kind: 'event', row: r })),
    ];
    seedJob.total = queue.length;
    const doneKeys = new Set();
    if (!testCode) {
      const prev = await pool.query('SELECT source_key FROM pixel_seed_log WHERE pixel_id = $1 AND ok', [pixelId]);
      for (const r of prev.rows) doneKeys.add(r.source_key);
    }

    await runPool(queue, 4, async (item) => {
      try {
        if (item.kind === 'purchase') {
          const t = item.row;
          const key = 'purchase:' + t.transaction_id;
          if (!testCode && doneKeys.has(key)) { seedJob.skipped++; return; }
          const value = parseFloat(t.value);
          const names = String(t.name || '').trim().split(/\s+/).filter(Boolean);
          const res = await sendToFacebookCAPI('Purchase', {
            email: t.email,
            phone: t.whatsapp || t.phone || null,
            firstName: names[0] || null,
            lastName: names.slice(1).join(' ') || null,
            country: t.country_code || null,
            city: t.city || null,
            state: t.state || null,
            ip: ipOf(t),
            userAgent: t.user_agent || null,
            fbc: fbcOf(t),
            fbp: t.lead_fbp || t.tx_fbp || null,
            externalId: t.visitor_id || t.email,
          }, {
            value: Number.isFinite(value) ? value : 0,
            currency: 'USD',
            content_name: t.product || 'purchase',
          }, null, `seed_${pixelId}_${t.transaction_id}`, {
            ...capiOpts, eventTime: t.created_at, language: (t.funnel_language || 'en').slice(0, 2),
          });
          const ok = res.some((x) => x.success);
          if (!testCode) { await markSeeded(pixelId, key, 'Purchase', ok, ok ? null : JSON.stringify(res.find((x) => !x.success)?.error || 'fail')); if (ok) doneKeys.add(key); }
          if (ok) seedJob.sent++; else seedJob.failed++;
        } else {
          const e = item.row;
          const key = 'event:' + e.id;
          if (!testCode && doneKeys.has(key)) { seedJob.skipped++; return; }
          const res = await sendToFacebookCAPI(e.event_name, {
            ip: e.ip_address, userAgent: e.user_agent, fbc: e.fbc, fbp: e.fbp,
            externalId: e.visitor_id || null,
          }, e.content_name ? { content_name: e.content_name } : {}, null,
            `seed_${pixelId}_${e.event_name}_${e.id}`, {
              ...capiOpts, eventTime: e.created_at, language: (e.funnel_language || 'en').slice(0, 2),
            });
          const ok = res.some((x) => x.success);
          if (!testCode) { await markSeeded(pixelId, key, e.event_name, ok, ok ? null : 'fail'); if (ok) doneKeys.add(key); }
          if (ok) seedJob.sent++; else seedJob.failed++;
        }
      } catch (err) {
        seedJob.failed++;
      }
      if (seedJob.sent + seedJob.failed + seedJob.skipped > 0 && (seedJob.sent + seedJob.failed) % 200 === 0) {
        seedJob.phase = `${item.kind} ${seedJob.sent + seedJob.failed + seedJob.skipped}/${seedJob.total}`;
      }
    });
    seedJob.phase = 'concluido';
    seedJob.done = true;
  } catch (err) {
    seedJob.error = err.message;
    seedJob.phase = 'erro';
  } finally {
    seedJob.running = false;
    seedJob.finishedAt = new Date().toISOString();
  }
}

router.post('/api/admin/sales-report/seed', authenticateToken, requireAdmin, async (req, res) => {
  try {
    if (seedJob.running) return res.status(409).json({ error: 'Já existe uma semeadura em andamento', job: publicSeed() });
    const pixelId = String((req.body && req.body.pixelId) || '').trim();
    const token = String((req.body && req.body.token) || '').trim();
    const testCode = String((req.body && req.body.testCode) || '').trim();
    const includeFunnel = !req.body || req.body.includeFunnel !== false;
    if (!/^\d{8,25}$/.test(pixelId)) return res.status(400).json({ error: 'ID de pixel inválido' });
    if (token.length < 20) return res.status(400).json({ error: 'Token do pixel ausente' });
    runSeed({ pixelId, token, testCode, includeFunnel }).catch((e) => { seedJob.error = e.message; seedJob.running = false; });
    res.json({ started: true, job: publicSeed() });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

function publicSeed() {
  return {
    running: seedJob.running, done: seedJob.done, phase: seedJob.phase,
    pixelId: seedJob.pixelId, total: seedJob.total, sent: seedJob.sent,
    failed: seedJob.failed, skipped: seedJob.skipped, test: seedJob.test,
    startedAt: seedJob.startedAt, finishedAt: seedJob.finishedAt, error: seedJob.error,
  };
}
router.get('/api/admin/sales-report/seed-status', authenticateToken, requireAdmin, (req, res) => {
  res.json(publicSeed());
});

// Pixels reserva: toda Purchase/Lead/InitiateCheckout/AddToCart nova é espelhada.
function readMirrors() {
  try {
    const raw = appSettings.get('capi_mirror_pixels', '');
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr : [];
  } catch (e) { return []; }
}
router.get('/api/admin/sales-report/mirror', authenticateToken, requireAdmin, (req, res) => {
  const list = readMirrors().map((m) => ({
    id: m.id, name: m.name || '', enabled: m.enabled !== false,
    tokenTail: m.token ? String(m.token).slice(-6) : '',
  }));
  res.json({ pixels: list });
});
router.post('/api/admin/sales-report/mirror', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const incoming = Array.isArray(req.body && req.body.pixels) ? req.body.pixels : [];
    const prev = readMirrors();
    const prevById = {};
    for (const m of prev) prevById[String(m.id)] = m;
    const next = [];
    for (const m of incoming) {
      const id = String(m.id || '').trim();
      if (!/^\d{8,25}$/.test(id)) continue;
      let token = String(m.token || '').trim();
      if (!token || token.startsWith('••')) token = (prevById[id] && prevById[id].token) || '';
      if (token.length < 20) continue;
      next.push({ id, token, name: String(m.name || '').slice(0, 80), enabled: m.enabled !== false });
    }
    await appSettings.set('capi_mirror_pixels', JSON.stringify(next));
    res.json({ saved: next.length });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

module.exports = router;
