/**
 * Language resolution for the unified credit-upsell URL (/credits/upsell/:step).
 *
 * A single URL set serves all six languages. The 7 upsell products are shared
 * across languages, so the chain (cu1→cu7) can only point at one URL — this
 * resolver decides which translation to render per request and persists it in a
 * cookie so every hop stays consistent.
 *
 * Priority (most authoritative first):
 *   1) ?lang=  — explicit override / manual QA (normally absent in production)
 *   2) email → zapspy_users.locale — the language the buyer PICKED at console
 *      signup (shared Postgres). Strongest real-world signal.
 *   3) cookie cu_lang — already resolved on an earlier hop of this chain
 *   4) geo-IP (offline geoip-lite, <1ms) — country → language
 *   5) Accept-Language — browser locale
 *   6) 'en' — default
 */
const pool = require('../database');
const { getCountryLocal } = require('../services/geolocation');

const SUPPORTED = ['en', 'es', 'pt', 'fr', 'it', 'de'];
const DEFAULT_LANG = 'en';

// ISO 3166-1 alpha-2 → one of our supported languages. Anything not mapped
// falls through to the next signal (and ultimately English).
const COUNTRY_LANG = {
  BR: 'pt', PT: 'pt', AO: 'pt', MZ: 'pt', CV: 'pt',
  ES: 'es', MX: 'es', AR: 'es', CO: 'es', CL: 'es', PE: 'es', VE: 'es',
  EC: 'es', GT: 'es', CU: 'es', BO: 'es', DO: 'es', HN: 'es', PY: 'es',
  SV: 'es', NI: 'es', CR: 'es', PA: 'es', UY: 'es', PR: 'es',
  FR: 'fr', MC: 'fr', LU: 'fr',
  IT: 'it', SM: 'it', VA: 'it',
  DE: 'de', AT: 'de', LI: 'de',
};

function norm(v) {
  if (!v) return null;
  const base = String(v).toLowerCase().trim().split(/[-_]/)[0];
  return SUPPORTED.includes(base) ? base : null;
}

function langFromCountry(code) {
  if (!code) return null;
  return COUNTRY_LANG[String(code).toUpperCase()] || null;
}

function clientIp(req) {
  const xff = req.headers['x-forwarded-for'];
  return (xff && xff.split(',')[0].trim()) || req.ip || null;
}

// email → the locale the user chose in the console. Guarded with a short race
// timeout so a slow DB never stalls the upsell render (falls through instead).
async function langFromEmail(email) {
  if (!email || !process.env.DATABASE_URL) return null;
  const clean = String(email).trim().toLowerCase();
  if (clean.indexOf('@') < 1) return null;
  try {
    const run = pool.queryRetry
      ? pool.queryRetry('SELECT locale FROM zapspy_users WHERE lower(email) = $1 LIMIT 1', [clean])
      : pool.query('SELECT locale FROM zapspy_users WHERE lower(email) = $1 LIMIT 1', [clean]);
    const result = await Promise.race([
      run,
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 1500)),
    ]);
    return result && result.rows && result.rows[0] ? norm(result.rows[0].locale) : null;
  } catch (e) {
    return null;
  }
}

/**
 * Resolve the display language for a credit-upsell request.
 * @returns {Promise<{lang:string, source:string}>}
 */
async function resolveUpsellLang(req) {
  const paramLang = norm(req.query.lang || req.query.locale);
  if (paramLang) return { lang: paramLang, source: 'param' };

  const email =
    req.query.email || req.query.e || (req.cookies && req.cookies.cu_email);
  const emailLang = await langFromEmail(email);
  if (emailLang) return { lang: emailLang, source: 'email' };

  const cookieLang = norm(req.cookies && req.cookies.cu_lang);
  if (cookieLang) return { lang: cookieLang, source: 'cookie' };

  const geoLang = langFromCountry(getCountryLocal(clientIp(req)));
  if (geoLang) return { lang: geoLang, source: 'geo' };

  const alLang = norm((req.headers['accept-language'] || '').split(',')[0]);
  if (alLang) return { lang: alLang, source: 'accept-language' };

  return { lang: DEFAULT_LANG, source: 'default' };
}

module.exports = { SUPPORTED, DEFAULT_LANG, resolveUpsellLang, norm };
