/**
 * Unified, self-detecting credit-upsell chain.
 *
 *   /credits/upsell/cu1 … /cu7 … /thankyou
 *
 * One URL set for all six languages. The language is resolved per request
 * (see ../lib/upsell-lang) and the matching pre-generated page is served, so
 * there is NO client-side translation flash. The resolved language is stored in
 * a cookie so the rest of the chain (cu2..cu7) stays in the same language even
 * where the email/param is no longer present.
 *
 * The old /credits-{lang}/upsell/... static URLs stay live for backward compat
 * (already-configured PerfectPay links keep working).
 */
const express = require('express');
const fs = require('fs');
const path = require('path');
const { resolveUpsellLang, SUPPORTED } = require('../lib/upsell-lang');

const router = express.Router();
const CREDITS_DIR = path.join(__dirname, '..', '..', 'public', 'credits');
const STEPS = new Set(['cu1', 'cu2', 'cu3', 'cu4', 'cu5', 'cu6', 'cu7', 'thankyou']);
const COOKIE_MAXAGE = 30 * 60 * 1000; // 30 min — covers a full upsell flow

// The 4 chain assets are referenced relative to the physical /credits-{lang}/
// folder ("../ledger.css"). Under the unified /credits/upsell/ path those would
// resolve to the wrong place, so rewrite them to absolute language paths. The
// ../cuN/ navigation stays relative (correct once we canonicalize a trailing
// slash), and fc.js is already an absolute /{lang}/js path in the file.
function localizeAssets(html, lang) {
  const base = `/credits-${lang}/upsell/`;
  return html
    .replace(/\.\.\/ledger\.css/g, base + 'ledger.css')
    .replace(/\.\.\/polyfills\.js/g, base + 'polyfills.js')
    .replace(/\.\.\/ledger-mode\.js/g, base + 'ledger-mode.js')
    .replace(/\.\.\/upsell-tracking\.js/g, base + 'upsell-tracking.js');
}

function readPage(lang, step) {
  const file = path.join(CREDITS_DIR, lang, 'upsell', step, 'index.html');
  try {
    return fs.readFileSync(file, 'utf8');
  } catch (e) {
    return null;
  }
}

// As páginas de crédito não-EN são legado (geradas antes do Upsell Rescue existir)
// e o gerador atual só produz EN, então não as regenera. Sem o script, o comprador
// europeu (it/es/fr/de/pt) não é resgatado quando o Paggins encerra o funil cedo.
// Injetamos o script em tempo de request pra toda página que não o tenha — cobre
// o legado sem tocar nos arquivos nem no layout.
const RESCUE_TAG = '<script src="/js/upsell-rescue.js?v=2"></script>';
function ensureRescue(html) {
  if (!html || html.indexOf('upsell-rescue.js') !== -1) return html;
  return html.indexOf('</body>') !== -1
    ? html.replace('</body>', RESCUE_TAG + '\n</body>')
    : html + RESCUE_TAG;
}

router.get('/credits/upsell/:step', async (req, res) => {
  const step = String(req.params.step || '').toLowerCase();
  if (!STEPS.has(step)) return res.status(404).send('Not found');

  // Canonical trailing slash so the relative "../cuN/" chain navigation stays
  // inside /credits/upsell/ instead of collapsing to /credits/.
  const pathOnly = req.originalUrl.split('?')[0];
  if (!pathOnly.endsWith('/')) {
    const qs = req.originalUrl.includes('?') ? '?' + req.originalUrl.split('?').slice(1).join('?') : '';
    return res.redirect(302, pathOnly + '/' + qs);
  }

  let resolved;
  try {
    resolved = await resolveUpsellLang(req);
  } catch (e) {
    resolved = { lang: 'en', source: 'error' };
  }
  // As páginas de crédito não-EN são LEGADO PerfectPay (links centerpag.com), um
  // checkout que não vende há 30+ dias: 100% das vendas de crédito (1909/30d) são
  // Paggins, e as não-EN tiveram 0. Servi-las manda o comprador europeu pra um
  // checkout morto, sem cobertura do Upsell Rescue (que lê webhooks Paggins).
  // Até existirem páginas Paggins traduzidas, servimos sempre a EN (Paggins +
  // rescue), que funciona — o comprador já veio de um funil gram/zap em inglês.
  // Reversível: trocar para `SUPPORTED.includes(resolved.lang) ? resolved.lang : 'en'`.
  const CREDIT_PAGGINS_LANGS = (process.env.CREDIT_UPSELL_LANGS || 'en')
    .split(',').map(s => s.trim()).filter(Boolean);
  let lang = CREDIT_PAGGINS_LANGS.includes(resolved.lang) ? resolved.lang : 'en';

  let html = readPage(lang, step);
  if (html === null && lang !== 'en') {
    lang = 'en';
    html = readPage('en', step);
  }
  if (html === null) return res.status(404).send('Not found');

  // Persist language (and email, if present) for the rest of the chain.
  res.cookie('cu_lang', lang, { maxAge: COOKIE_MAXAGE, sameSite: 'lax' });
  const em = req.query.email || req.query.e;
  if (em) {
    res.cookie('cu_email', String(em).slice(0, 200), { maxAge: COOKIE_MAXAGE, sameSite: 'lax' });
  }

  res.set('Cache-Control', 'no-store');
  res.type('html').send(ensureRescue(localizeAssets(html, lang)));
});

module.exports = router;
