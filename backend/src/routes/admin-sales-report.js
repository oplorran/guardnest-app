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

module.exports = router;
