'use strict';

/**
 * Signed ACCESS token for the post-purchase access e-mail.
 *
 * The console's /register page verifies this (see zapspy-app claim-token.ts,
 * `verifyAccessToken`) to LOCK the buyer's e-mail to the purchase address and
 * persist the PerfectPay sale_code on the account — closing the buyer↔account
 * gap (pp_sale_code was always null) and killing the "bought, no account"
 * mismatch caused by mistyped e-mails.
 *
 * Both services sign/verify with a SHARED secret: CLAIM_TOKEN_SECRET (set
 * identically on the funnel + the console). Falls back to JWT_SECRET so a
 * single-service setup still works. `purpose:"access"` matches the console.
 *
 * FAIL-OPEN by design: if no secret is configured or signing throws, returns
 * null so the caller keeps the current plaintext (?email/?lang) access link.
 * The access e-mail must NEVER break because of token signing.
 */

const jwt = require('jsonwebtoken');

const PURPOSE = 'access';
const DEFAULT_TTL_SECONDS = 60 * 60 * 24 * 90; // 90 days

function getSecret() {
  return process.env.CLAIM_TOKEN_SECRET || process.env.JWT_SECRET || '';
}

function accessTokenEnabled() {
  return !!getSecret();
}

/**
 * @param {{ email: string, saleCode?: string, funnel?: string, lang?: string }} input
 * @returns {string|null} signed JWT, or null if signing is unavailable
 */
function signAccessToken(input, ttlSeconds = DEFAULT_TTL_SECONDS) {
  const secret = getSecret();
  const email = String(input && input.email || '').trim().toLowerCase();
  if (!secret || !email) return null;
  try {
    return jwt.sign(
      {
        purpose: PURPOSE,
        email,
        saleCode: input.saleCode ? String(input.saleCode).slice(0, 120) : undefined,
        funnel: input.funnel ? String(input.funnel).slice(0, 20) : undefined,
        lang: input.lang ? String(input.lang).slice(0, 8) : undefined,
      },
      secret,
      { algorithm: 'HS256', expiresIn: ttlSeconds },
    );
  } catch (_e) {
    return null;
  }
}

module.exports = { signAccessToken, accessTokenEnabled };
