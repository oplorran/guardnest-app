'use strict';

/**
 * E-mail de acesso pós-compra.
 *
 * Dois caminhos:
 *   1. Resend (DELIVERY_VIA=resend|both) — provedor transacional, reputação
 *      própria. Cobre TODOS os funis, inclusive spy EN/ES/FR que hoje saem
 *      pela automação do AC. Só dispara se RESEND_API_KEY e RESEND_FROM
 *      estiverem no Railway.
 *   2. ActiveCampaign campaign_send — default. Só os combos em BACKEND_DELIVERY
 *      (gram todos + spy DE/PT/IT). spy EN/ES/FR continuam na automação 33/44/35.
 *
 * DELIVERY_VIA=postmark → Postmark primeiro (transacional dedicado, reputação
 *                        própria); se falhar, cai no AC. Recomendado pra proteger
 *                        o e-mail de acesso longe do domínio dos disparos frios.
 * DELIVERY_VIA=resend  → Resend primeiro; se falhar, cai no AC (quando houver
 *                        campanha). spy EN/ES/FR passam a sair daqui, então
 *                        pause as automações 33/44/35 pra não duplicar.
 * DELIVERY_VIA=both    → os dois (só use em teste).
 * DELIVERY_VIA=ac      → só AC (default, comportamento atual).
 */

const pool = require('../database');
const acService = require('./activecampaign');
const resendMailer = require('./resend-mailer');
const postmarkMailer = require('./postmark-mailer');
const content = require('./delivery-content');
const { AC_API_URL, AC_API_KEY } = require('../config');
const { BACKEND_DELIVERY } = content;

function deliveryVia() {
  const v = String(process.env.DELIVERY_VIA || 'ac').toLowerCase();
  return ['resend', 'postmark', 'both'].includes(v) ? v : 'ac';
}

function acConfigured() {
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

async function markSent(email, funnel, lang, campaignId) {
  await pool.query(
    `INSERT INTO ac_delivery_sent (email, funnel, lang, campaign_id, sent_at)
     VALUES ($1, $2, $3, $4, NOW())
     ON CONFLICT (email, funnel, lang) DO UPDATE SET campaign_id = $4, sent_at = NOW()`,
    [email, funnel, lang, campaignId]
  );
}

// Remetente do e-mail de ACESSO, separado do RESEND_FROM de propósito.
//
// O RESEND_FROM é o padrão de tudo que sai pelo Resend, e "tudo" virou muita
// coisa: em 3 dias o acesso@xaimonitor.com mandou 1.577 e-mails, dos quais só
// 317 eram acesso ("Your access is ready"). O resto era relatório de análise
// pronto, recusa de pagamento, nudge de crédito, "new batch of files" e a Lia
// do CRM. Foi essa mistura que colocou o domínio na DBL, e é ela que impede
// trocar o RESEND_FROM: mover o padrão arrasta os ~500/dia de notificação e
// marketing junto pro domínio limpo, que é exatamente o que não se quer lá.
//
// Com env própria o acesso vai sozinho (~106/dia, volume de aquecimento sadio
// pra domínio novo) e o resto fica onde está. Sem DELIVERY_FROM definida cai
// no RESEND_FROM, então isto é no-op até alguém decidir a troca.
// O entregável sai do gramcloud.site; stalkerspy.xyz é o domínio do console desativado.
const REMETENTE_ACESSO = 'ZapSpy.ai <acesso@gramcloud.site>';
const DELIVERY_FROM = (() => {
  const v = (process.env.DELIVERY_FROM || '').trim();
  return v && !/@stalkerspy\.xyz>?$/i.test(v) ? v : REMETENTE_ACESSO;
})();

async function sendViaResend({ email, funnel, lang, name, saleCode }) {
  if (!resendMailer.isConfigured()) return { sent: false, reason: 'resend_not_configured' };
  const msg = content.renderForSend({ funnel, lang, email, name, saleCode });
  return resendMailer.sendResendEmail({
    to: email,
    subject: msg.subject,
    html: msg.html,
    text: msg.text,
    from: DELIVERY_FROM,
  });
}

async function sendViaPostmark({ email, funnel, lang, name, saleCode }) {
  if (!postmarkMailer.isConfigured()) return { sent: false, reason: 'postmark_not_configured' };
  const msg = content.renderForSend({ funnel, lang, email, name, saleCode });
  return postmarkMailer.sendPostmarkEmail({
    to: email,
    subject: msg.subject,
    html: msg.html,
    text: msg.text,
  });
}

async function sendViaAc({ email, funnel, lang, name, phone }) {
  if (!acConfigured()) return { sent: false, reason: 'ac_not_configured' };
  if (!BACKEND_DELIVERY.has(`${funnel}:${lang}`)) return { sent: false, reason: 'handled_by_automation' };

  const asset = await pool.query(
    `SELECT list_id, campaign_id FROM ac_delivery_assets WHERE funnel = $1 AND lang = $2`,
    [funnel, lang]
  );
  const campaignId = asset.rows[0]?.campaign_id;
  const listId = asset.rows[0]?.list_id;
  if (!campaignId) return { sent: false, reason: 'no_campaign_asset' };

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
  return { sent: true, via: 'ac', campaignId, funnel, lang };
}

async function sendDeliveryEmail({ email, funnelType, language, productType, name = '', phone = '', saleCode = '' }) {
  try {
    if (!email) return { sent: false, reason: 'no_email' };
    // Corrige typo óbvio (gmail.co/.con, gmial, yaho…) antes de QUALQUER coisa —
    // o acesso de um comprador que errou o e-mail no checkout nunca chegaria.
    try { email = require('../lib/email-typo').fixEmailTypo(email) || email; } catch (_e) {}
    if (productType && productType !== 'front') return { sent: false, reason: 'not_front' };

    // Blocklist global: não entrega e-mail de acesso a usuário bloqueado.
    try {
      const blocks = require('../lib/global-blocks');
      if (await blocks.isEmailBlocked(email)) return { sent: false, reason: 'blocked' };
    } catch (_e) { /* fail-open */ }

    const funnel = funnelType === 'gram' ? 'gram' : (funnelType === 'tinder' ? 'tinder' : 'spy');
    const lang = String(language || 'en').toLowerCase();
    const via = deliveryVia();

    await ensureTables();

    const dup = await pool.query(
      `SELECT 1 FROM ac_delivery_sent WHERE LOWER(email) = LOWER($1) AND funnel = $2 AND lang = $3 LIMIT 1`,
      [email, funnel, lang]
    );
    if (dup.rows.length) return { sent: false, reason: 'already_sent' };

    // 2º canal (minuto zero): WhatsApp de acesso pro comprador, em paralelo ao
    // e-mail. Fire-and-forget — nunca atrasa nem derruba a entrega por e-mail.
    try { setImmediate(() => { require('./access-whatsapp').sendAtPurchase(email, lang).catch(() => {}); }); } catch (_e) {}

    const wantPostmark = via === 'postmark';
    const wantResend = via === 'resend' || via === 'both';
    const wantAc = via === 'ac' || via === 'both' || via === 'resend' || via === 'postmark';

    // Postmark (transacional dedicado): tenta primeiro; se falhar, cai no AC.
    if (wantPostmark) {
      const r = await sendViaPostmark({ email, funnel, lang, name, saleCode });
      if (r.sent) {
        await markSent(email, funnel, lang, null);
        return { sent: true, via: 'postmark', funnel, lang, id: r.id };
      }
      console.error(`delivery postmark falhou (${email}): ${r.reason}${r.detail ? ' — ' + r.detail : ''}`);
      // segue pro AC se existir campanha
    }

    if (wantResend) {
      const r = await sendViaResend({ email, funnel, lang, name, saleCode });
      if (r.sent) {
        await markSent(email, funnel, lang, null);
        if (via !== 'both') return { sent: true, via: 'resend', funnel, lang, id: r.id };
      } else if (via === 'resend') {
        console.error(`delivery resend falhou (${email}): ${r.reason}${r.detail ? ' — ' + r.detail : ''}`);
        // cai no AC se existir campanha (gram / spy DE/PT/IT)
      }
    }

    if (wantAc) {
      const r = await sendViaAc({ email, funnel, lang, name, phone });
      if (r.sent) {
        await markSent(email, funnel, lang, r.campaignId);
        return { sent: true, via: r.via || 'ac', campaignId: r.campaignId, funnel, lang };
      }
      return r;
    }

    return { sent: false, reason: 'no_provider' };
  } catch (error) {
    console.error('sendDeliveryEmail error (non-blocking):', error.message);
    return { sent: false, reason: 'exception', detail: error.message };
  }
}

module.exports = { sendDeliveryEmail, ensureTables, BACKEND_DELIVERY, acV1Get, DELIVERY_FROM };
