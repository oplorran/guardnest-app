'use strict';

/**
 * Backend-driven buyer delivery.
 *
 * PORQUÊ: a API do ActiveCampaign NÃO permite montar/editar automações
 * (o motor atual não expõe blocos). Então, para os funis/idiomas que não têm
 * automação de entrega no AC, quem manda o e-mail de acesso é o NOSSO backend,
 * a partir do postback de compra aprovada — usando o e-mail REAL do comprador.
 *
 * COMO: replica o padrão já comprovado do blast v3 — a mensagem vira uma
 * "campanha" (rascunho, status=0, nunca dispara pra lista) e enviamos por
 * contato via campaign_send (API v1). Antes do envio inscrevemos o contato na
 * lista do comprador (segmentação + sender/unsub corretos).
 *
 * COMBOS: spy EN/ES/FR/IT já entregam por automação do AC (excluídos aqui).
 * Este serviço cobre spy DE/PT e Instagram (gram) EN/ES/FR/IT/DE/PT.
 */

const pool = require('../database');
const acService = require('./activecampaign');
const { AC_API_URL, AC_API_KEY } = require('../config');

// (funnel:lang) entregues pelo backend — os demais têm automação ATIVA no AC.
// spy EN/ES/FR entregam por automação ([33]/[44]/[35]). spy IT foi movido pro
// backend porque a automação [34] não fica ativa (o AC reverte pra inativa).
const BACKEND_DELIVERY = new Set([
  'spy:de', 'spy:pt', 'spy:it',
  'gram:en', 'gram:es', 'gram:fr', 'gram:it', 'gram:de', 'gram:pt'
]);

function isConfigured() {
  return !!(AC_API_URL && AC_API_KEY);
}

async function acV1Get(action, params = {}) {
  const q = new URLSearchParams({ api_key: AC_API_KEY, api_action: action, api_output: 'json', ...params });
  const r = await fetch(`${AC_API_URL}/admin/api.php?${q.toString()}`);
  return await r.json();
}

let _tablesReady = false;
async function ensureTables() {
  if (_tablesReady) return;
  await pool.query(`
    CREATE TABLE IF NOT EXISTS ac_delivery_assets (
      funnel VARCHAR(10) NOT NULL,
      lang VARCHAR(10) NOT NULL,
      list_id INTEGER,
      message_id INTEGER,
      campaign_id INTEGER,
      created_at TIMESTAMPTZ DEFAULT NOW(),
      PRIMARY KEY (funnel, lang)
    );
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS ac_delivery_sent (
      email VARCHAR(255) NOT NULL,
      funnel VARCHAR(10) NOT NULL,
      lang VARCHAR(10) NOT NULL,
      campaign_id INTEGER,
      sent_at TIMESTAMPTZ DEFAULT NOW(),
      PRIMARY KEY (email, funnel, lang)
    );
  `);
  _tablesReady = true;
}

/**
 * Envia o e-mail de acesso ao comprador (idempotente por email+funil+idioma).
 * Nunca lança — retorna { sent, reason }.
 */
async function sendDeliveryEmail({ email, funnelType, language, productType, name = '', phone = '' }) {
  try {
    if (!isConfigured()) return { sent: false, reason: 'ac_not_configured' };
    if (!email) return { sent: false, reason: 'no_email' };
    if (productType && productType !== 'front') return { sent: false, reason: 'not_front' };

    const funnel = funnelType === 'gram' ? 'gram' : 'spy';
    const lang = String(language || 'en').toLowerCase();
    const key = `${funnel}:${lang}`;
    if (!BACKEND_DELIVERY.has(key)) return { sent: false, reason: 'handled_by_automation' };

    await ensureTables();

    // Dedupe: já entregou pra esse comprador nesse funil/idioma?
    const dup = await pool.query(
      `SELECT 1 FROM ac_delivery_sent WHERE LOWER(email) = LOWER($1) AND funnel = $2 AND lang = $3 LIMIT 1`,
      [email, funnel, lang]
    );
    if (dup.rows.length) return { sent: false, reason: 'already_sent' };

    // Campanha de entrega correspondente
    const asset = await pool.query(
      `SELECT list_id, campaign_id FROM ac_delivery_assets WHERE funnel = $1 AND lang = $2`,
      [funnel, lang]
    );
    const campaignId = asset.rows[0]?.campaign_id;
    const listId = asset.rows[0]?.list_id;
    if (!campaignId) return { sent: false, reason: 'no_campaign_asset' };

    // Inscreve o contato na lista do comprador antes de enviar (igual blast/dispatch)
    try {
      const contactId = await acService.syncContact(email, name || '', phone || '');
      if (contactId && listId) await acService.subscribeToList(contactId, listId);
    } catch (e) {
      console.error('delivery: syncContact/subscribe falhou (segue p/ envio):', e.message);
    }

    const res = await acV1Get('campaign_send', {
      email,
      campaignid: campaignId,
      messageid: 0,
      type: 'mime',
      action: 'send'
    });

    if (res.result_code !== 1) {
      return { sent: false, reason: 'campaign_send_failed', detail: res.result_message || JSON.stringify(res).slice(0, 200) };
    }

    await pool.query(
      `INSERT INTO ac_delivery_sent (email, funnel, lang, campaign_id, sent_at)
       VALUES ($1, $2, $3, $4, NOW())
       ON CONFLICT (email, funnel, lang) DO UPDATE SET campaign_id = $4, sent_at = NOW()`,
      [email, funnel, lang, campaignId]
    );

    return { sent: true, campaignId, funnel, lang };
  } catch (error) {
    console.error('sendDeliveryEmail error (non-blocking):', error.message);
    return { sent: false, reason: 'exception', detail: error.message };
  }
}

module.exports = { sendDeliveryEmail, ensureTables, BACKEND_DELIVERY, acV1Get };
