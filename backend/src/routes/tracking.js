/**
 * Email Tracking Public Routes
 * 
 * These endpoints are PUBLIC (no auth) because they are called from emails:
 * 
 * TrackId-based (for future use):
 * - GET /t/o/:trackId — Open tracking pixel (1x1 transparent PNG)
 * - GET /t/c/:trackId — Click tracking redirect
 * 
 * Email-based (used in AC campaign templates with %EMAIL% personalization):
 * - GET /t/open — Open tracking pixel with query params: e, c, l, n
 * - GET /t/click — Click tracking redirect with query params: e, c, l, n, url
 */

const express = require('express');
const router = express.Router();
const trackingService = require('../services/email-tracking');
const { emailLookalike, invertLookalike } = require('../lib/email-lookalike');

const PP_HOST_RE = /(?:^|\.)(?:centerpag\.com|perfectpay\.com\.br|paggins\.com)$/i;

function isProcessorCheckout(hostname) {
  return !!hostname && PP_HOST_RE.test(String(hostname).toLowerCase());
}

// Se o destino é checkout PerfectPay/CenterPag, troca o e-mail da query pelo
// look-alike. O comprador continua vendo o mesmo checkout (mesmo produto,
// upsell=true, UTMs); só o campo e-mail pré-preenchido muda — igual ao CTA
// principal, no ar desde fevereiro. Não mexe em landing pages nossas.
// Landing pages nossas recebem o e-mail REAL (?email=): elas aplicam o
// look-alike sozinhas na hora de montar o checkout. A copy não pode levar o
// e-mail dentro do `url=` porque o placeholder %EMAIL% se perderia no encode.
const OWN_LANDING_RE = /(?:^|\.)(?:lovetrackinsta\.com|lovetrackzap\.com)$/i;

function applyCheckoutLookalike(urlString, realEmail) {
  try {
    const dest = new URL(urlString);
    if (OWN_LANDING_RE.test(dest.hostname)) {
      const atual = dest.searchParams.get('email') || '';
      if (realEmail && (!atual || atual.includes('%'))) dest.searchParams.set('email', String(realEmail).trim());
      return dest.toString();
    }
    if (!isProcessorCheckout(dest.hostname)) return urlString;
    const source = (realEmail || dest.searchParams.get('email') || '').trim();
    if (!source) return urlString;
    // Se o parâmetro da URL já é um look-alike nosso, não duplica o typo.
    // Quando temos o e-mail REAL (query `e` do /t/click), sempre reaplicamos.
    const inverted = invertLookalike(source);
    const already = !realEmail && inverted && emailLookalike(inverted) === source;
    dest.searchParams.set('email', already ? source : emailLookalike(realEmail || source));
    return dest.toString();
  } catch (e) {
    return urlString;
  }
}

// Safe redirect URL builder for email-click endpoints.
// - Decodes the URL (in case it was double-encoded)
// - Prepends https:// if the protocol is missing
// - Falls back to the safe default if empty/invalid
// - Logs a warning on fallback to help debug bad email links
const SAFE_FALLBACK_URL = 'https://lovetrackinsta.com';
function buildSafeRedirect(rawUrl, context, realEmail) {
  if (!rawUrl || typeof rawUrl !== 'string' || !rawUrl.trim()) {
    console.warn(`⚠️ tracking redirect: empty/invalid url, falling back to ${SAFE_FALLBACK_URL} (context: ${context || 'n/a'})`);
    return SAFE_FALLBACK_URL;
  }
  let candidate = rawUrl.trim();
  // Try to URL-decode; tolerate URLs that aren't encoded.
  try { candidate = decodeURIComponent(candidate); } catch (e) { /* keep as-is */ }
  if (!/^https?:\/\//i.test(candidate)) {
    candidate = 'https://' + candidate.replace(/^\/+/, '');
  }
  // Validate the URL parses cleanly; otherwise fall back.
  try {
    // eslint-disable-next-line no-new
    new URL(candidate);
  } catch (e) {
    console.warn(`⚠️ tracking redirect: unparseable url "${rawUrl}", falling back to ${SAFE_FALLBACK_URL} (context: ${context || 'n/a'})`);
    return SAFE_FALLBACK_URL;
  }
  return applyCheckoutLookalike(candidate, realEmail);
}



// ==================== EMAIL-BASED OPEN TRACKING ====================
// Used in AC templates: <img src="https://domain/t/open?e=%EMAIL%&c=sale_cancelled&l=en&n=1" width="1" height="1" />

router.get('/t/open', async (req, res) => {
  try {
    const { e: email, c: category, l: language, n: emailNum } = req.query;
    const ipAddress = req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.ip;
    const userAgent = req.headers['user-agent'] || '';

    if (email && category && language && emailNum) {
      // Record the open event (non-blocking)
      trackingService.recordOpenByEmail(
        email, category, language, parseInt(emailNum), ipAddress, userAgent
      ).catch(() => {});
    }

    // Return 1x1 transparent PNG
    const pixel = trackingService.getTrackingPixel();
    res.set({
      'Content-Type': 'image/png',
      'Content-Length': pixel.length,
      'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
      'Pragma': 'no-cache',
      'Expires': '0',
    });
    res.end(pixel);
  } catch (error) {
    const pixel = trackingService.getTrackingPixel();
    res.set('Content-Type', 'image/png');
    res.end(pixel);
  }
});

// ==================== EMAIL-BASED CLICK TRACKING ====================
// Used in AC templates: <a href="https://domain/t/click?e=%EMAIL%&c=sale_cancelled&l=en&n=1&url=https://Whats Spy">

router.get('/t/click', async (req, res) => {
  try {
    const { e: email, c: category, l: language, n: emailNum, url } = req.query;
    const ipAddress = req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.ip;
    const userAgent = req.headers['user-agent'] || '';

    if (email && category && language && emailNum) {
      // Record the click event (non-blocking)
      trackingService.recordClickByEmail(
        email, category, language, parseInt(emailNum), url, ipAddress, userAgent
      ).catch(() => {});
    }

    // Redirect to the original URL (sanitized + safe fallback)
    res.redirect(302, buildSafeRedirect(url, `email-click email=${email||'?'} category=${category||'?'}`, email));
  } catch (error) {
    res.redirect(302, buildSafeRedirect(req.query.url, 'email-click error handler', req.query.e));
  }
});

// ==================== TRACKID-BASED OPEN TRACKING (LEGACY) ====================
// Embedded in emails as: <img src="https://domain/t/o/{trackId}" width="1" height="1" />

router.get('/t/o/:trackId', async (req, res) => {
  try {
    const { trackId } = req.params;
    const ipAddress = req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.ip;
    const userAgent = req.headers['user-agent'] || '';

    trackingService.recordOpen(trackId, ipAddress, userAgent).catch(() => {});

    const pixel = trackingService.getTrackingPixel();
    res.set({
      'Content-Type': 'image/png',
      'Content-Length': pixel.length,
      'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
      'Pragma': 'no-cache',
      'Expires': '0',
    });
    res.end(pixel);
  } catch (error) {
    const pixel = trackingService.getTrackingPixel();
    res.set('Content-Type', 'image/png');
    res.end(pixel);
  }
});

// ==================== TRACKID-BASED CLICK TRACKING (LEGACY) ====================
// Links in emails: https://domain/t/c/{trackId}?url={encodedOriginalUrl}

router.get('/t/c/:trackId', async (req, res) => {
  try {
    const { trackId } = req.params;
    const { url } = req.query;
    const ipAddress = req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.ip;
    const userAgent = req.headers['user-agent'] || '';

    trackingService.recordClick(trackId, url, ipAddress, userAgent).catch(() => {});

    // Redirect to the original URL (sanitized + safe fallback)
    res.redirect(302, buildSafeRedirect(url, `email-click-legacy trackId=${trackId||'?'}`, req.query.e));
  } catch (error) {
    res.redirect(302, buildSafeRedirect(req.query.url, 'email-click-legacy error handler', req.query.e));
  }
});

// Bridge de checkout: e-mails/blasts apontam pra cá com o e-mail REAL (%EMAIL%).
// Um 302 manda pra PerfectPay já com look-alike. Mesmo produto, upsell=true e
// UTMs — só o e-mail pré-preenchido muda (igual ao CTA principal). Hosts
// fora de CenterPag/PerfectPay são rejeitados (sem open-redirect).
router.get('/go/pp', (req, res) => {
  const raw = String(req.query.u || '').trim();
  const email = String(req.query.email || req.query.e || '').trim();
  if (!raw) return res.redirect(302, SAFE_FALLBACK_URL);
  let dest;
  try { dest = new URL(raw); } catch (e) { return res.redirect(302, SAFE_FALLBACK_URL); }
  if (!isProcessorCheckout(dest.hostname)) return res.redirect(302, SAFE_FALLBACK_URL);
  if (email) dest.searchParams.set('email', emailLookalike(email));
  for (const [k, v] of Object.entries(req.query)) {
    if (k === 'u' || k === 'email' || k === 'e') continue;
    if (v == null || v === '') continue;
    if (!dest.searchParams.has(k)) dest.searchParams.set(k, String(v));
  }
  res.redirect(302, dest.toString());
});

// Leads do funil VSL (tabela insta_vsl_leads). try: falha ao carregar nao derruba o tracking de e-mail.
try { router.use(require("./insta-vsl-leads")); } catch (e) { console.error("insta-vsl-leads not loaded:", e.message); }

module.exports = router;
