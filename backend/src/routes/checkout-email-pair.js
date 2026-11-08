'use strict';

/**
 * Recebe o par real/look-alike do script no checkout da CenterPag
 * (origem cross-origin). Sem isso, se o comprador trocar o e-mail na PP
 * o webhook não consegue devolver o real pra entrega.
 *
 * Só aceita pares que batem com emailLookalike() — não é um dump aberto.
 */

const { emailLookalike, invertLookalike } = require('../lib/email-lookalike');

function setCors(req, res) {
    res.set('Access-Control-Allow-Origin', req.headers.origin || '*');
    res.set('Vary', 'Origin');
    res.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.set('Access-Control-Allow-Headers', 'Content-Type');
    res.set('Access-Control-Max-Age', '86400');
}

function isValidEmail(email) {
    const v = String(email || '').trim().toLowerCase();
    return /^[^\s@]+@[^\s@]+\.[a-z]{2,24}$/.test(v);
}

function pairMatchesAlgorithm(original, checkout) {
    if (emailLookalike(original) === checkout) return true;
    const inverted = invertLookalike(checkout);
    return !!(inverted && inverted.toLowerCase() === original.toLowerCase());
}

function corsPreflight(req, res) {
    setCors(req, res);
    return res.sendStatus(204);
}

function createHandler(pool) {
    return async function handler(req, res) {
        setCors(req, res);
        res.set('Cache-Control', 'no-store');
        try {
            const body = req.body && typeof req.body === 'object' ? req.body : {};
            const original = String(body.email_original || '').trim().toLowerCase().slice(0, 200);
            const checkout = String(body.email_checkout || '').trim().toLowerCase().slice(0, 200);
            // email capturado no FUNIL (pode ser != do checkout se o lead trocou).
            // Usado pra entregar o acesso TAMBÉM no email do funil.
            let funnelEmail = String(body.funnel_email || '').trim().toLowerCase().slice(0, 200);
            if (!isValidEmail(funnelEmail) || funnelEmail === original) funnelEmail = null;
            if (!isValidEmail(original) || !isValidEmail(checkout)) {
                return res.status(400).json({ ok: false });
            }
            if (original === checkout) return res.status(400).json({ ok: false });
            if (!pairMatchesAlgorithm(original, checkout)) {
                return res.status(400).json({ ok: false });
            }

            await pool.query(`
                INSERT INTO checkout_email_pairs (email_original, email_checkout, funnel_email)
                VALUES ($1, $2, $3)
                ON CONFLICT (email_checkout) DO UPDATE
                  SET email_original = EXCLUDED.email_original,
                      funnel_email = COALESCE(EXCLUDED.funnel_email, checkout_email_pairs.funnel_email),
                      updated_at = NOW()
            `, [original, checkout, funnelEmail]);

            await pool.query(`
                UPDATE leads
                   SET email_checkout = $1
                 WHERE LOWER(email) = $2
                   AND (email_checkout IS NULL OR LOWER(email_checkout) = $1)
            `, [checkout, original]).catch(() => {});

            await pool.query(`
                UPDATE insta_stalker_leads
                   SET email_checkout = $1
                 WHERE LOWER(email) = $2
                   AND (email_checkout IS NULL OR LOWER(email_checkout) = $1)
            `, [checkout, original]).catch(() => {});

            return res.json({ ok: true });
        } catch (e) {
            console.error('checkout-email-pair:', e.message);
            return res.status(500).json({ ok: false });
        }
    };
}

module.exports = { corsPreflight, createHandler, setCors };
