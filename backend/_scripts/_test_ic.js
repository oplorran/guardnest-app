'use strict';
require('dotenv').config({ path: require('path').resolve(__dirname, '..', '..', '.env') });
const pool = require('../src/database');

(async () => {
  // 1. Verificar eventos InitiateCheckout recentes do capi_event_logs
  console.log('=== ÚLTIMOS InitiateCheckout no capi_event_logs ===');
  const ic = await pool.query(
    `SELECT id, event_name, event_id, content_name, fb_success, fb_events_received, blocked_reason, fbc, fbp, visitor_id, created_at
       FROM capi_event_logs
      WHERE event_name = 'InitiateCheckout'
      ORDER BY created_at DESC
      LIMIT 20`
  );
  console.table(ic.rows);

  // 2. Verificar se há IC do domínio gramspy.online via event_id prefix
  // O event_id é gerado pelo browser como "ic_<timestamp>_<random>"
  console.log('\n=== Buscar ICs que podem ser do afiliado (últimas 24h) ===');
  const ic24 = await pool.query(
    `SELECT id, event_name, event_id, fb_success, fb_events_received, blocked_reason, visitor_id, created_at
       FROM capi_event_logs
      WHERE event_name = 'InitiateCheckout'
        AND created_at > NOW() - INTERVAL '7 days'
      ORDER BY created_at DESC
      LIMIT 50`
  );
  console.log(`Total ICs últimos 7 dias: ${ic24.rows.length}`);
  if (ic24.rows.length) console.table(ic24.rows.slice(0, 20));

  // 3. Verificar quais colunas existem — tem host/referrer?
  console.log('\n=== Colunas de capi_event_logs ===');
  const cols = await pool.query(
    `SELECT column_name, data_type FROM information_schema.columns WHERE table_name='capi_event_logs' ORDER BY ordinal_position`
  );
  cols.rows.forEach(r => console.log(`  ${r.column_name} (${r.data_type})`));

  // 4. Verificar se o capiHandler (public.js) grava InitiateCheckout em algum log
  // Checar /api/capi/event — esse é o do WhatsApp
  console.log('\n=== WhatsApp funnel ICs (via evento viewer) ===');
  const whatsIC = await pool.query(
    `SELECT id, event_name, fb_success, fb_events_received, blocked_reason, created_at
       FROM capi_event_logs
      WHERE event_name = 'InitiateCheckout'
        AND event_id LIKE '%InitiateCheckout%'
      ORDER BY created_at DESC
      LIMIT 10`
  );
  if (whatsIC.rows.length) console.table(whatsIC.rows);
  else console.log('Nenhum via event_id padrao.');

  // 5. Teste direto: simular o que pixelDoProduto faz para resolver o pixel
  console.log('\n=== Simulação pixelDoProduto ===');
  const pp = require('../src/services/afiliado-produto-pixel');
  const EMAIL = 'viniciuscorreiaperini@gmail.com';

  // PPPBFSK2 = GramScope (funil insta-stalker)
  const r1 = await pp.pixelDoProduto(EMAIL, 'PPPBFSK2', 'GramScope', '');
  console.log('PPPBFSK2 (GramScope):', r1 ? `host=${r1.host}, pixel=${r1.pixel_id}` : 'SEM MATCH');

  // PPPBFSJS = Hub AI
  const r2 = await pp.pixelDoProduto(EMAIL, 'PPPBFSJS', 'Hub AI', '');
  console.log('PPPBFSJS (Hub AI):', r2 ? `host=${r2.host}, pixel=${r2.pixel_id}` : 'SEM MATCH');

  // PPPBFSK0 = CashClub
  const r3 = await pp.pixelDoProduto(EMAIL, 'PPPBFSK0', 'CashClub', '');
  console.log('PPPBFSK0 (CashClub):', r3 ? `host=${r3.host}, pixel=${r3.pixel_id}` : 'SEM MATCH');

  // 6. Verificar se /api/insta/config retorna o pixel correto para gramspy.online
  console.log('\n=== Config do funil (insta) ===');
  const env_pix = process.env.INSTA_PIXEL_ID_EN || '(não definido)';
  console.log('INSTA_PIXEL_ID_EN env:', env_pix);

  pool.end();
})();
