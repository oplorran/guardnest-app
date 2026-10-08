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

// Lista de pixels com nº de compradores (para o seletor do painel)
router.get('/api/admin/sales-report/audience-pixels', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const q = `
      SELECT pixel_id, MAX(pixel_name) AS pixel_name, COUNT(DISTINCT lower(trim(email))) AS buyers
      FROM capi_purchase_logs
      WHERE pixel_id IS NOT NULL AND pixel_id <> '' AND email IS NOT NULL AND email <> ''
      GROUP BY pixel_id
      ORDER BY buyers DESC`;
    const { rows } = await pool.query(q);
    const pixels = rows.map((r) => ({
      pixel_id: r.pixel_id,
      pixel_name: r.pixel_name || r.pixel_id,
      buyers: Number(r.buyers) || 0,
    }));
    const totalBuyers = (await pool.query(
      `SELECT COUNT(DISTINCT lower(trim(email))) AS c FROM capi_purchase_logs WHERE email IS NOT NULL AND email <> ''`
    )).rows[0].c;
    res.json({ pixels, totalBuyers: Number(totalBuyers) || 0 });
  } catch (error) {
    console.error('[sales-report/audience-pixels] error:', error);
    res.status(500).json({ error: 'Failed to list audience pixels' });
  }
});

// CSV de compradores (Custom Audience / Lookalike), ao vivo, por pixel ou todos.
// Enriquece telefone/país/nome com transactions + leads + insta_stalker_leads.
router.get('/api/admin/sales-report/audience.csv', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const pixel = String(req.query.pixel || 'all');
    const onlyPixel = pixel && pixel !== 'all';

    const q = `
      WITH buyers AS (
        SELECT DISTINCT lower(trim(email)) AS email
        FROM capi_purchase_logs
        WHERE email IS NOT NULL AND email <> ''
          AND ($1::boolean = false OR pixel_id = $2)
      ),
      tx AS (
        SELECT lower(trim(email)) AS email,
               MAX(NULLIF(phone,'')) AS phone,
               MAX(COALESCE(NULLIF(raw_data->'customer'->>'country',''),
                   CASE WHEN raw_data->>'País' LIKE 'countries.%' THEN NULL ELSE NULLIF(raw_data->>'País','') END)) AS country,
               MAX(COALESCE(NULLIF(raw_data->'customer'->>'full_name',''), NULLIF(name,''), NULLIF(raw_data->>'NomeCliente',''))) AS name
        FROM transactions WHERE email IS NOT NULL AND email <> '' GROUP BY 1
      ),
      ld AS (
        SELECT email, MAX(phone) AS phone, MAX(country) AS country, MAX(name) AS name FROM (
          SELECT lower(trim(email)) AS email, NULLIF(whatsapp,'') AS phone, COALESCE(NULLIF(country,''),NULLIF(country_code,'')) AS country, NULLIF(name,'') AS name FROM leads WHERE email IS NOT NULL AND email <> ''
          UNION ALL
          SELECT lower(trim(email_checkout)), NULLIF(whatsapp,''), COALESCE(NULLIF(country,''),NULLIF(country_code,'')), NULLIF(name,'') FROM leads WHERE email_checkout IS NOT NULL AND email_checkout <> ''
        ) x GROUP BY email
      ),
      ins AS (
        SELECT email, MAX(phone) AS phone, MAX(country) AS country, MAX(name) AS name FROM (
          SELECT lower(trim(email)) AS email, NULLIF(phone,'') AS phone, COALESCE(NULLIF(country,''),NULLIF(country_code,'')) AS country, NULLIF(name,'') AS name FROM insta_stalker_leads WHERE email IS NOT NULL AND email <> ''
          UNION ALL
          SELECT lower(trim(email_checkout)), NULLIF(phone,''), COALESCE(NULLIF(country,''),NULLIF(country_code,'')), NULLIF(name,'') FROM insta_stalker_leads WHERE email_checkout IS NOT NULL AND email_checkout <> ''
        ) x GROUP BY email
      )
      SELECT b.email,
        COALESCE(tx.phone, ld.phone, ins.phone, '') AS phone,
        COALESCE(tx.country, ld.country, ins.country, '') AS country_raw,
        COALESCE(tx.name, ld.name, ins.name, '') AS name
      FROM buyers b
      LEFT JOIN tx ON tx.email = b.email
      LEFT JOIN ld ON ld.email = b.email
      LEFT JOIN ins ON ins.email = b.email`;

    const { rows } = await pool.query(q, [onlyPixel, onlyPixel ? pixel : null]);

    const lines = ['email,phone,country,fn'];
    for (const r of rows) {
      const email = (r.email || '').toLowerCase().trim();
      if (!email || !email.includes('@')) continue;
      const iso = toISO(r.country_raw);
      const country = iso && /^[A-Z]{2}$/.test(iso) ? iso.toLowerCase() : '';
      lines.push([email, normPhone(r.phone), country, firstName(r.name)].map(csvCell).join(','));
    }

    const fname = `compradores-${onlyPixel ? pixel : 'todos'}-${new Date().toISOString().slice(0, 10)}.csv`;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${fname}"`);
    res.send('\ufeff' + lines.join('\n'));
  } catch (error) {
    console.error('[sales-report/audience.csv] error:', error);
    res.status(500).json({ error: 'Failed to build audience CSV' });
  }
});

module.exports = router;
