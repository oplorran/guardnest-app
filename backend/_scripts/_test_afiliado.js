'use strict';
require('dotenv').config({ path: require('path').resolve(__dirname, '..', '..', '.env') });
const pool = require('../src/database');

const EMAIL = 'viniciuscorreiaperini@gmail.com';

(async () => {
  // 1. Domínios do afiliado
  console.log('=== DOMÍNIOS ===');
  const dom = await pool.query(
    `SELECT host, status, pixel_id, pixel_token, tiktok_pixel_id, tiktok_access_token, atualizado_em
       FROM afiliado_dominio WHERE email = $1 ORDER BY atualizado_em`,
    [EMAIL]
  );
  console.table(dom.rows);

  // 2. Mapa produto→pixel
  console.log('\n=== MAPA PRODUTO → PIXEL ===');
  const mapa = await pool.query(
    `SELECT pp.produto_codigo, pp.host, d.pixel_id, d.pixel_token IS NOT NULL AS tem_token
       FROM afiliado_produto_pixel pp
       JOIN afiliado_dominio d ON d.email = pp.email AND d.host = pp.host
      WHERE pp.email = $1
      ORDER BY pp.host, pp.produto_codigo`,
    [EMAIL]
  );
  console.table(mapa.rows);

  // 3. Leads recentes desse afiliado
  console.log('\n=== LEADS RECENTES ===');
  const leads = await pool.query(
    `SELECT id, funnel_source, fbp, fbc, visitor_id, ip_address IS NOT NULL AS tem_ip, user_agent IS NOT NULL AS tem_ua, created_at
       FROM leads WHERE email = $1 ORDER BY created_at DESC LIMIT 10`,
    [EMAIL]
  );
  console.table(leads.rows);

  // 4. Eventos CAPI recentes (capi_event_logs não tem email/pixel — buscar por visitor_id dos leads)
  console.log('\n=== CAPI EVENT LOGS (via visitor_id dos leads) ===');
  const vids = leads.rows.map(l => l.visitor_id).filter(Boolean);
  if (vids.length) {
    const ev = await pool.query(
      `SELECT id, event_name, event_id, content_name, fb_success, fb_events_received, blocked_reason, created_at
         FROM capi_event_logs
        WHERE visitor_id = ANY($1::text[])
        ORDER BY created_at DESC LIMIT 20`,
      [vids]
    );
    console.table(ev.rows);
  } else {
    console.log('Sem visitor_ids nos leads para buscar eventos.');
  }

  // 5. CAPI purchase logs
  console.log('\n=== CAPI PURCHASE LOGS ===');
  const pids = dom.rows.map(d => d.pixel_id).filter(Boolean);
  if (pids.length) {
    const pl = await pool.query(
      `SELECT id, transaction_id, product, pixel_id, event_source_url, capi_success, fb_events_received, match_method, created_at
         FROM capi_purchase_logs
        WHERE pixel_id = ANY($1::text[])
        ORDER BY created_at DESC LIMIT 20`,
      [pids]
    );
    console.table(pl.rows);
  } else {
    console.log('Sem pixel_ids para buscar.');
  }

  // 6. Transações recentes desse afiliado (via src PPA%)
  console.log('\n=== TRANSAÇÕES COM SRC DO AFILIADO ===');
  try {
    const srcRes = await pool.query(
      `SELECT DISTINCT raw_data->'metadata'->>'src' AS src
         FROM transactions
        WHERE raw_data->'metadata'->>'src' LIKE 'PPA%'
          AND raw_data->'metadata'->>'src' IN (
            SELECT produto_codigo FROM paggins_afiliado_produtos WHERE email = $1
          )
        LIMIT 10`,
      [EMAIL]
    );
    if (srcRes.rows.length) console.log('SRCs:', srcRes.rows.map(r => r.src));
    else console.log('Nenhum src encontrado via paggins_afiliado_produtos.');
  } catch (e) {
    console.log('Erro:', e.message.slice(0, 80));
  }
  try {
    const aff = await pool.query(
      `SELECT * FROM paggins_afiliado_produtos WHERE email = $1 LIMIT 10`,
      [EMAIL]
    );
    if (aff.rows.length) {
      console.log('\npaggins_afiliado_produtos:');
      console.table(aff.rows);
    }
  } catch (e) { /* ignorar */ }

  // 7. Verificar verificação Meta (dns txt)
  console.log('\n=== STATUS DNS/VERIFICAÇÃO ===');
  for (const d of dom.rows) {
    console.log(`${d.host}: status=${d.status}, pixel=${d.pixel_id}, token=${d.pixel_token ? 'SIM ('+d.pixel_token.slice(0,10)+'...)' : 'NÃO'}`);
  }

  pool.end();
})();
