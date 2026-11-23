/**
 * Tinder Spy API Routes — funil "Tinder Detect"
 *
 * Descobre se o alvo tem Tinder. O lead informa DOIS dados: @ do Instagram +
 * número de WhatsApp. O enriquecimento REAL (nome + foto) é feito no FRONTEND,
 * reaproveitando os endpoints já provados em produção:
 *
 *   - Instagram: GET /api/insta/userinfo-username?username=  -> nome, foto, verificado
 *   - WhatsApp : GET /api/whatsapp-check/:phone              -> nome, foto (/api/avatar)
 *
 * Cruzar as duas plataformas é a ÂNCORA real de credibilidade: "confirmamos o
 * mesmo rosto e nome no Instagram e no WhatsApp -> identidade verificada". O
 * Tinder não tem URL pública verificável, então a prova vem do cross-match.
 *
 * Este backend cuida de: config (pixel/checkout/upsells via env), geo do lead,
 * lead/step tracking e CAPI — espelhando snap-stalker.js. NUNCA trava o funil.
 */

const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const pool = require('../database');
const { getDetailedGeoFromIP } = require('../services/geolocation');
const { authenticateToken } = require('../middleware');
const { TINDER_PIXELS } = require('../config');
const { sendToFacebookCAPI } = require('../services/facebook-capi');
const { generateSuspiciousPlaces } = require('../lib/suspicious-places');
const { emailLookalike } = require('../lib/email-lookalike');
const funnelRegistry = require('../lib/funnel-registry');

// ── Rate limit por IP ──
const rateLimitCache = new Map();
const RATE_LIMIT_MAX = 40;
const RATE_LIMIT_WINDOW = 60 * 1000;
function checkRateLimit(ip) {
    const now = Date.now();
    const data = rateLimitCache.get(ip);
    if (!data || now - data.firstRequestTime > RATE_LIMIT_WINDOW) {
        rateLimitCache.set(ip, { count: 1, firstRequestTime: now });
        return false;
    }
    data.count++;
    return data.count > RATE_LIMIT_MAX;
}
setInterval(() => {
    const now = Date.now();
    for (const [ip, d] of rateLimitCache) {
        if (now - d.firstRequestTime > RATE_LIMIT_WINDOW * 2) rateLimitCache.delete(ip);
    }
}, 5 * 60 * 1000).unref();

function getClientIP(req) {
    const fwd = req.headers['x-forwarded-for'];
    if (fwd) return fwd.split(',')[0].trim();
    return req.headers['x-real-ip'] || req.ip || req.connection?.remoteAddress;
}

const cleanHandle = (u) => String(u || '').trim().replace(/^@+/, '').replace(/[^\w.\-]/g, '').slice(0, 40).toLowerCase();

// ══════════════════════════════════════════════════════════════
// GET /api/tinder/geo-locations — lugares "de swipe/match" perto do lead
// ══════════════════════════════════════════════════════════════
router.get('/geo-locations', async (req, res) => {
    try {
        const lang = String(req.query.lang || 'en').slice(0, 2).toLowerCase();
        const target = cleanHandle(req.query.target) || 'anon';
        const count = parseInt(req.query.count, 10) || 6;
        const geo = await getDetailedGeoFromIP(getClientIP(req));
        const out = generateSuspiciousPlaces({ geo, target, count, lang });
        // Distância "aproximada" do alvo (âncora do card do Tinder) derivada da geo.
        res.json({ success: true, ...out });
    } catch (error) {
        console.error('[tinder] geo-locations error:', error.message);
        res.status(500).json({ error: error.message });
    }
});

// ══════════════════════════════════════════════════════════════
// GET /api/tinder/config — pixel + checkout + preços (público, sem token)
// ══════════════════════════════════════════════════════════════
// Checkout da PerfectPay. Código ou URL completa via env; sem env, usa os
// produtos Tinder Detect já criados. upsell=true é obrigatório em todos
// (1-click), inclusive no front — mesmo padrão do Gram inglês.
const PP_CHECKOUT_HOST = (process.env.PERFECTPAY_CHECKOUT_HOST || 'https://go.centerpag.com').replace(/\/+$/, '');
const TINDER_CHECKOUT_CODES = {
    basic: 'PPU38CQGCF8',
    complete: 'PPU38CQGCFB',
    up: [null, 'PPU38CQGCFJ', 'PPU38CQGCFL', 'PPU38CQGCFN', 'PPU38CQGCFP', 'PPU38CQGCFT', 'PPU38CQGCG0', 'PPU38CQGCG2'],
};
function withUpsell(url) {
    if (!url) return '';
    try {
        const u = new URL(url);
        u.searchParams.set('upsell', 'true');
        return u.toString();
    } catch (e) {
        return url + (String(url).includes('?') ? '&' : '?') + 'upsell=true';
    }
}
function ppUrl(urlEnv, codeEnv, fallbackCode) {
    const url = String(process.env[urlEnv] || '').trim();
    if (url) return withUpsell(url);
    const code = String(process.env[codeEnv] || fallbackCode || '').trim().toUpperCase();
    if (!/^PP[A-Z0-9]{6,14}$/.test(code)) return '';
    return withUpsell(`${PP_CHECKOUT_HOST}/${code}`);
}

router.get('/config', async (req, res) => {
    let basic = ppUrl('TINDER_CHECKOUT_URL_EN_BASIC', 'TINDER_PPU_EN_BASIC', TINDER_CHECKOUT_CODES.basic);
    let complete = ppUrl('TINDER_CHECKOUT_URL_EN_COMPLETE', 'TINDER_PPU_EN_COMPLETE', TINDER_CHECKOUT_CODES.complete);

    // Escolha do painel admin para o funil/idioma. `gw_url_*` é a URL cadastrada
    // ali para o plano e vence a do código; `gateway` vem ajustado à plataforma
    // do código do afiliado (código Paggins não credita na PerfectPay).
    let gateway = '';
    try {
        const svc = require('../services/checkout-por-funil');
        gateway = svc.gatewayPara('tinder', 'en', req.query.aff).gateway;
        basic = svc.urlDe('tinder', 'en', gateway, 'basic') || basic;
        complete = svc.urlDe('tinder', 'en', gateway, 'complete') || complete;
        if (gateway) res.set('Cache-Control', 'no-store');
    } catch (_e) { gateway = ''; }

    // Código da jornada resolvido: cru quando o gateway é o da plataforma dele,
    // traduzido quando o funil só oferece o outro. '' = usa o da sessão.
    let aff = '';
    if (req.query.aff) {
        try {
            aff = (await require('../services/checkout-por-funil')
                .resolver('tinder', 'en', String(req.query.aff))).aff;
        } catch (_e) { aff = ''; }
    }

    let pixelId = (TINDER_PIXELS.en && TINDER_PIXELS.en.id) || 'YOUR_PIXEL_ID_EN';
    try {
        const ap = require('../services/afiliado-dominio').pixelPara(req.hostname);
        if (ap && ap.id) {
            pixelId = ap.id;
            res.set('Cache-Control', 'no-store');
        }
    } catch (_e) {}
    res.json({
        // Pixel próprio: TINDER SPY - INGLES, ou o pixel do domínio do afiliado.
        pixel_id_en: pixelId,

        checkout_url_en_basic: basic,
        checkout_url_en_complete: complete,
        checkout_url_en: complete,
        // Gateway do painel ('' = default do funil: PerfectPay). O cta.html usa
        // isto para decidir em qual parâmetro o afiliado viaja.
        gateway_en: gateway,
        // Afiliado já traduzido para esse gateway ('' = usa o da sessão).
        aff_en: aff,

        price_basic: parseFloat(process.env.TINDER_PRICE_BASIC || '37'),
        price_complete: parseFloat(process.env.TINDER_PRICE_COMPLETE || '67'),
        currency: process.env.TINDER_CURRENCY || 'USD',

        checkout_configured: !!complete,
        capi_enabled: (process.env.TINDER_CAPI_ENABLED || 'true') !== 'false',

        // Upsells 1..7 (1-click PerfectPay). Vêm daqui em vez de hardcoded no
        // HTML para trocar link/preço sem redeploy do frontend.
        upsells: upsellConfig(),
    });
});

// Mesma escada do Zap inglês (perfectpay/ingles/upsell).
const UPSELL_PRICE_USD = [49, 65, 79, 97, 109, 127, 147];

/** Upsells a partir de TINDER_UPSELL_URL_N ou TINDER_PPU_UP_N (+ TINDER_UPSELL_PRICE_N). */
function upsellConfig() {
    const out = [];
    for (let i = 1; i <= 7; i++) {
        // `upsell=true` é o que os outros funis mandam pro 1-click da PerfectPay.
        const url = ppUrl(`TINDER_UPSELL_URL_${i}`, `TINDER_PPU_UP_${i}`, TINDER_CHECKOUT_CODES.up[i]);
        out.push({
            n: i,
            url,
            price: parseFloat(process.env[`TINDER_UPSELL_PRICE_${i}`] || UPSELL_PRICE_USD[i - 1]),
            configured: !!url,
        });
    }
    return out;
}

// ══════════════════════════════════════════════════════════════
// POST /api/tinder/lead — captura/atualiza lead (anti-duplicata como no snap)
// ══════════════════════════════════════════════════════════════
router.post('/lead', async (req, res) => {
    try {
        const {
            username_searched, ig_handle, phone_number, visitor_id, fbc, fbp,
            user_agent, ip_address,
            utm_source, utm_medium, utm_campaign, utm_content, utm_term,
            language, name, email, phone, city, state, country, country_code,
            target_gender, target_name, target_age, gclid, referrer,
        } = req.body || {};

        // username_searched = @ do Instagram (identificador primário do funil).
        const igh = ig_handle || username_searched;
        if (!igh) return res.status(400).json({ error: 'ig_handle required' });

        const clientIP = getClientIP(req);
        const ua = req.headers['user-agent'] || user_agent || '';
        const lang = language || 'en';
        const hasContact = !!(email || phone || name);

        // Ping de busca (sem contato): reaproveita a linha do mesmo
        // (visitor_id, ig_handle) em vez de inserir de novo a cada página.
        if (!hasContact && visitor_id) {
            try {
                const reuse = await pool.query(`
                    UPDATE tinder_spy_leads
                    SET utm_source   = COALESCE(utm_source, $2),
                        utm_medium   = COALESCE(utm_medium, $3),
                        utm_campaign = COALESCE(utm_campaign, $4),
                        utm_content  = COALESCE(utm_content, $5),
                        utm_term     = COALESCE(utm_term, $6),
                        fbc          = COALESCE(fbc, $7),
                        fbp          = COALESCE(fbp, $8),
                        target_gender = COALESCE(target_gender, $9),
                        phone_number  = COALESCE(phone_number, $11),
                        target_name   = COALESCE($12, target_name),
                        target_age    = COALESCE($13, target_age),
                        gclid         = COALESCE(gclid, $14),
                        referrer      = COALESCE(referrer, $15)
                    WHERE id = (
                        SELECT id FROM tinder_spy_leads
                        WHERE visitor_id = $1 AND LOWER(ig_handle) = LOWER($10)
                        ORDER BY created_at DESC LIMIT 1
                    )
                    RETURNING id
                `, [visitor_id, utm_source || null, utm_medium || null, utm_campaign || null,
                    utm_content || null, utm_term || null, fbc || null, fbp || null,
                    target_gender || null, igh, phone_number || null,
                    target_name || null, target_age ? parseInt(target_age, 10) || null : null,
                    gclid || null, referrer || null]);
                if (reuse.rows.length) return res.json({ success: true, lead_id: reuse.rows[0].id, reused: true });
            } catch (e) {
                console.error('[tinder] lead reuse error:', e.message);
            }
        }

        let geoCity = city || null, geoState = state || null;
        let geoCountry = country || null, geoCC = country_code || null;
        if (!geoCity || !geoCC) {
            try {
                const g = await getDetailedGeoFromIP(clientIP);
                if (g) {
                    geoCity = geoCity || g.city || null;
                    geoState = geoState || g.state || null;
                    geoCountry = geoCountry || g.country || null;
                    geoCC = geoCC || g.country_code || null;
                }
            } catch (e) {}
        }

        if (hasContact && visitor_id) {
            const upd = await pool.query(`
                UPDATE tinder_spy_leads
                SET name = COALESCE($1, name), email = COALESCE($2, email),
                    phone = COALESCE($3, phone), city = COALESCE($4, city),
                    state = COALESCE($5, state), country = COALESCE($6, country),
                    country_code = COALESCE($7, country_code),
                    target_gender = COALESCE($8, target_gender),
                    fbc = COALESCE($9, fbc), fbp = COALESCE($10, fbp),
                    phone_number = COALESCE($12, phone_number),
                    target_name = COALESCE($13, target_name),
                    target_age = COALESCE($14, target_age),
                    email_checkout = COALESCE($15, email_checkout),
                    gclid = COALESCE(gclid, $16),
                    referrer = COALESCE(referrer, $17),
                    contact_captured_at = NOW()
                WHERE id = (
                    SELECT id FROM tinder_spy_leads
                    WHERE visitor_id = $11 ORDER BY created_at DESC LIMIT 1
                )
                RETURNING id
            `, [name || null, email || null, phone || null, geoCity, geoState,
                geoCountry, geoCC, target_gender || null, fbc || null, fbp || null,
                visitor_id, phone_number || null, target_name || null,
                target_age ? parseInt(target_age, 10) || null : null,
                email ? emailLookalike(email) : null, gclid || null, referrer || null]);
            if (upd.rows.length) {
                console.log(`🔥 Tinder lead CONTACT: ${email || phone || name} (@${igh})`);
                return res.json({ success: true, lead_id: upd.rows[0].id, updated: true });
            }
        }

        const result = await pool.query(`
            INSERT INTO tinder_spy_leads (
                ig_handle, phone_number, username_searched, visitor_id, fbc, fbp, user_agent, ip_address,
                country, country_code, city, state,
                utm_source, utm_medium, utm_campaign, utm_content, utm_term, language,
                name, email, phone, target_gender, target_name, target_age, gclid, referrer,
                email_checkout, contact_captured_at, created_at
            ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,NOW())
            RETURNING id
        `, [igh, phone_number || null, igh, visitor_id || null, fbc || null, fbp || null, ua,
            ip_address || clientIP, geoCountry, geoCC, geoCity, geoState,
            utm_source || null, utm_medium || null, utm_campaign || null,
            utm_content || null, utm_term || null, lang,
            name || null, email || null, phone || null, target_gender || null,
            target_name || null, target_age ? parseInt(target_age, 10) || null : null,
            gclid || null, referrer || null,
            email ? emailLookalike(email) : null,
            hasContact ? new Date() : null]);

        console.log(`🔥 Tinder Spy lead: @${igh}${hasContact ? ' +contact' : ''} (${lang})`);
        res.json({ success: true, lead_id: result.rows[0].id });
    } catch (error) {
        console.error('[tinder] lead error:', error.message);
        res.status(500).json({ error: error.message });
    }
});

// ══════════════════════════════════════════════════════════════
// POST /api/tinder/step — etapa mais avançada alcançada (só avança)
// ══════════════════════════════════════════════════════════════
// analyzing → profile (prova) → matches/chat → lead_capture (e-mail) → cta → checkout.
// O e-mail vem DEPOIS das conversas, igual ao Instagram.
const TINDER_STEP_RANKS = {
    gender: 1,
    who: 1,
    search: 1,
    phone: 1,
    analyzing: 2,
    profile: 3,
    app: 3,
    app_discover: 3,
    app_explore: 3,
    app_likes: 3,
    app_profile: 3,
    activity: 3,
    matches: 4,
    chat: 4,
    app_matches: 4,
    app_chat: 4,
    lead_capture: 5,
    cta: 6,
    checkout: 7,
};
/**
 * POST /api/tinder/landing — chegada pelo link de afiliado (?ref=PPA…).
 *
 * As etapas do Tinder já vão pra funnel_events, mas com a URL de cada página, e
 * o ref só existe na primeira. Sem esta linha o painel do afiliado não teria
 * visita nenhuma pra medir a conversão dele. Só aceita URL com ref.
 */
router.post('/landing', async (req, res) => {
    try {
        const b = req.body || {};
        const visitorId = String(b.visitor_id || '').slice(0, 100);
        const pageUrl = String(b.page_url || '').slice(0, 1000);
        if (!visitorId || !/[?&]ref=PPA[0-9A-Z]{3,}/i.test(pageUrl)) return res.status(204).end();
        await pool.query(`
            INSERT INTO funnel_events (visitor_id, event, page, page_url, funnel, ip_address, user_agent, metadata, created_at)
            VALUES ($1, 'page_view', 'landing', $2, 'tinder-en', $3, $4, $5, NOW())`,
        [visitorId, pageUrl, getClientIP(req), String(req.headers['user-agent'] || '').slice(0, 500) || null,
            JSON.stringify({ source: 'tinder-landing' })]);
        res.status(204).end();
    } catch (error) {
        console.error('[tinder] landing error:', error.message);
        res.status(204).end();
    }
});

router.post('/step', async (req, res) => {
    try {
        const { visitor_id, step } = req.body || {};
        const rank = TINDER_STEP_RANKS[String(step || '').toLowerCase()];
        if (!visitor_id || !rank) return res.status(400).json({ error: 'visitor_id and valid step required' });

        const tier = typeof req.body.tier === 'string' ? req.body.tier.slice(0, 20) : null;
        const profileFound = (req.body.profile_found === true || req.body.profile_found === false)
            ? req.body.profile_found : null;

        const upd = await pool.query(`
            UPDATE tinder_spy_leads
            SET furthest_step = CASE WHEN $2 > COALESCE(furthest_step_rank, 1) THEN $3 ELSE furthest_step END,
                furthest_step_rank = GREATEST(COALESCE(furthest_step_rank, 1), $2),
                target_tier = COALESCE($4, target_tier),
                profile_found = COALESCE($5, profile_found),
                reached_analyzing_at    = CASE WHEN $2 >= 2 THEN COALESCE(reached_analyzing_at, NOW())    ELSE reached_analyzing_at END,
                reached_activity_at     = CASE WHEN $2 >= 3 THEN COALESCE(reached_activity_at, NOW())     ELSE reached_activity_at END,
                reached_matches_at      = CASE WHEN $2 >= 4 THEN COALESCE(reached_matches_at, NOW())      ELSE reached_matches_at END,
                reached_lead_capture_at = CASE WHEN $2 >= 5 THEN COALESCE(reached_lead_capture_at, NOW()) ELSE reached_lead_capture_at END,
                reached_cta_at          = CASE WHEN $2 >= 6 THEN COALESCE(reached_cta_at, NOW())          ELSE reached_cta_at END,
                reached_checkout_at     = CASE WHEN $2 >= 7 THEN COALESCE(reached_checkout_at, NOW())     ELSE reached_checkout_at END
            WHERE id = (
                SELECT id FROM tinder_spy_leads WHERE visitor_id = $1
                ORDER BY created_at DESC LIMIT 1
            )
            RETURNING id
        `, [visitor_id, rank, String(step).toLowerCase(), tier, profileFound]);

        try {
            const pageUrl = req.body.page_url || req.headers.referer || null;
            await pool.query(`
                INSERT INTO funnel_events (visitor_id, event, page, page_url, funnel, target_phone, target_gender, ip_address, user_agent, fbc, fbp, metadata, created_at)
                VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, NOW())
            `, [
                visitor_id, String(step).toLowerCase(), String(step).toLowerCase(),
                pageUrl, funnelRegistry.keyFromUrl(pageUrl, 'en') || 'tinder-en', req.body.phone_number || null, req.body.target_gender || null,
                getClientIP(req), req.headers['user-agent'] || null,
                req.body.fbc || null, req.body.fbp || null,
                JSON.stringify({ source: 'tinder-step' }),
            ]);
        } catch (e) {}

        if (!upd.rows.length) return res.json({ success: true, updated: false });
        res.json({ success: true, updated: true, lead_id: upd.rows[0].id });
    } catch (error) {
        console.error('[tinder] step error:', error.message);
        res.status(500).json({ error: error.message });
    }
});

// ══════════════════════════════════════════════════════════════
// Descadastro dos e-mails de recuperação do Tinder
// ══════════════════════════════════════════════════════════════
// O link vai ASSINADO (HMAC do e-mail) pra ninguém descadastrar terceiros
// varrendo a URL. Grava em `resend_suppressions`, a MESMA tabela que o
// `resend-blast` consulta antes de cada envio — então o opt-out vale pra
// qualquer disparo nosso, não só pro Tinder.
//
// GET  = clique no link do rodapé (devolve página de confirmação).
// POST = "List-Unsubscribe-Post" (opt-out de 1 clique que Gmail/Yahoo exigem);
//        o provedor chama sozinho, sem passar pelo navegador.
const UNSUB_SECRET = process.env.UNSUB_SECRET
    || process.env.SUPPORT_MASTER_KEY
    || process.env.RESEND_API_KEY
    || 'tinder-unsub-dev';

function unsubSign(email) {
    return crypto.createHmac('sha256', UNSUB_SECRET)
        .update(String(email || '').trim().toLowerCase())
        .digest('base64url').slice(0, 24);
}

/** URL absoluta e assinada pro rodapé do e-mail. */
function unsubUrl(email, baseUrl) {
    const base = String(baseUrl || process.env.PUBLIC_BASE_URL || 'https://go.zappdetect.com').replace(/\/+$/, '');
    const e = String(email || '').trim().toLowerCase();
    return `${base}/api/tinder/unsub?e=${encodeURIComponent(e)}&s=${unsubSign(e)}`;
}

async function aplicarUnsub(email) {
    const e = String(email || '').trim().toLowerCase();
    if (!e || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e)) return false;
    await pool.query(`CREATE TABLE IF NOT EXISTS resend_suppressions (
        email TEXT PRIMARY KEY, reason TEXT, created_at TIMESTAMPTZ DEFAULT now()
    )`).catch(() => {});
    await pool.query(
        `INSERT INTO resend_suppressions (email, reason) VALUES (lower($1), $2)
         ON CONFLICT (email) DO NOTHING`,
        [e, 'unsub_tinder'],
    );
    return true;
}

const PAGINA_UNSUB = (titulo, msg) => `<!DOCTYPE html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${titulo}</title></head>
<body style="margin:0;background:#0f0f12;color:#e9e9ee;font-family:Arial,Helvetica,sans-serif;display:flex;min-height:100vh;align-items:center;justify-content:center">
<div style="max-width:440px;padding:32px;text-align:center">
<div style="font-size:22px;font-weight:800;margin-bottom:14px;background:linear-gradient(90deg,#FD297B,#FF655B);-webkit-background-clip:text;-webkit-text-fill-color:transparent">Tinder Detect</div>
<h1 style="font-size:19px;margin:0 0 12px">${titulo}</h1>
<p style="font-size:14px;line-height:1.6;color:#c8c8d2;margin:0">${msg}</p>
</div></body></html>`;

router.get('/unsub', async (req, res) => {
    const email = String(req.query.e || '').trim().toLowerCase();
    const sig = String(req.query.s || '');
    res.set('Content-Type', 'text/html; charset=utf-8');
    if (!email || sig !== unsubSign(email)) {
        return res.status(400).send(PAGINA_UNSUB('Link inválido', 'Este link de descadastro expirou ou foi alterado. Responda ao e-mail que você recebeu e nós tiramos você da lista na hora.'));
    }
    try {
        await aplicarUnsub(email);
        return res.send(PAGINA_UNSUB('You are unsubscribed', `We removed <b>${email.replace(/[<>&]/g, '')}</b> from our list. You will not receive these e-mails again.`));
    } catch (e) {
        console.error('[tinder] unsub error:', e.message);
        return res.status(500).send(PAGINA_UNSUB('Something went wrong', 'Try again in a minute, or just reply to the e-mail and we will remove you manually.'));
    }
});

// Opt-out de 1 clique (RFC 8058). Só 2xx conta como sucesso pro provedor.
router.post('/unsub', async (req, res) => {
    const email = String(req.query.e || (req.body && req.body.e) || '').trim().toLowerCase();
    const sig = String(req.query.s || (req.body && req.body.s) || '');
    if (!email || sig !== unsubSign(email)) return res.status(400).json({ error: 'invalid' });
    try {
        await aplicarUnsub(email);
        res.json({ success: true });
    } catch (e) {
        console.error('[tinder] unsub post error:', e.message);
        res.status(500).json({ error: 'failed' });
    }
});

// ══════════════════════════════════════════════════════════════
// POST /api/tinder/capi — Facebook Conversions API (server-side)
// ══════════════════════════════════════════════════════════════
router.post('/capi', async (req, res) => {
    const { event_name, event_time, event_id, event_source_url, user_data, custom_data, language } = req.body || {};
    if (!event_name) return res.status(400).json({ error: 'event_name required' });

    const lang = /^[a-z]{2}$/.test(language || '') ? language : 'en';
    const LANG = lang.toUpperCase();
    let pixelId = (TINDER_PIXELS.en || {}).id;
    let accessToken = (TINDER_PIXELS.en || {}).token;
    try {
        let host = req.hostname;
        const ref = req.headers.referer || req.headers.origin || event_source_url || '';
        if (ref) host = new URL(ref).hostname || host;
        const capiAlvo = { pixelIds: [pixelId], accessToken };
        const domId = require('../services/afiliado-dominio').aplicarNoCapi(capiAlvo, host);
        if (domId) { pixelId = capiAlvo.pixelIds[0]; accessToken = capiAlvo.accessToken; }
    } catch (_e) {}

    if (!pixelId || !accessToken || String(pixelId).includes('YOUR_')) {
        return res.json({ success: false, message: 'Pixel not configured' });
    }

    try {
        const clientIP = getClientIP(req);
        const ua = req.headers['user-agent'] || '';
        const ud = user_data || {};

        let city = ud.city || null, state = ud.state || null;
        let country = ud.country || ud.country_code || null, zip = ud.zip || null;
        if (!city || !country) {
            try {
                const g = await getDetailedGeoFromIP(clientIP);
                if (g) {
                    city = city || g.city || null;
                    state = state || g.state || null;
                    country = country || g.country_code || null;
                    zip = zip || g.zip || null;
                }
            } catch (e) {}
        }

        const results = await sendToFacebookCAPI(
            event_name,
            {
                email: ud.email || null, phone: ud.phone || null,
                firstName: ud.name || ud.firstName || null,
                city, state, country, zip, ip: clientIP, userAgent: ua,
                fbc: ud.fbc || null, fbp: ud.fbp || null,
                externalId: ud.external_id || null,
            },
            custom_data || {},
            event_source_url || req.headers.referer || req.headers.origin,
            event_id || null,
            { language: lang, pixelIds: [pixelId], accessToken, eventTime: event_time ? event_time * 1000 : null }
        );

        const ok = Array.isArray(results) && results.some((r) => r && r.success);
        if (ok) console.log(`✅ CAPI [Tinder ${LANG}] ${event_name}: success`);
        try {
            const fbReceived = Array.isArray(results) ? results.reduce((sum, r) => sum + (r && r.events_received || 0), 0) : 0;
            await pool.query(
                `INSERT INTO capi_event_logs (event_name, event_id, content_name, funnel_language, ip_address, user_agent, fb_success, fb_events_received, fbc, fbp, visitor_id)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
                [event_name, event_id || null, (custom_data && custom_data.content_name) || 'tinder',
                    'tinder-en', clientIP, String(ua || '').substring(0, 500), ok, fbReceived,
                    ud.fbc || null, ud.fbp || null, ud.external_id || null]
            );
        } catch (e) {}
        res.json({ success: ok, results });
    } catch (error) {
        console.error('[tinder] CAPI error:', error.message);
        res.status(500).json({ error: error.message });
    }
});

// ══════════════════════════════════════════════════════════════
// ADMIN — funil por etapa
// ══════════════════════════════════════════════════════════════
router.get('/funnel', authenticateToken, async (req, res) => {
    try {
        const days = Math.max(1, Math.min(365, parseInt(req.query.days, 10) || 30));
        const lang = req.query.language ? String(req.query.language).slice(0, 5) : null;
        const langWhere = lang ? 'AND language = $2' : '';
        const params = lang ? [days, lang] : [days];

        const r = await pool.query(`
            SELECT
                COUNT(*)::int AS searches,
                COUNT(*) FILTER (WHERE reached_analyzing_at IS NOT NULL)::int    AS analyzing,
                COUNT(*) FILTER (WHERE reached_activity_at IS NOT NULL)::int     AS activity,
                COUNT(*) FILTER (WHERE reached_matches_at IS NOT NULL)::int      AS matches,
                COUNT(*) FILTER (WHERE reached_lead_capture_at IS NOT NULL)::int AS lead_capture,
                COUNT(*) FILTER (WHERE reached_cta_at IS NOT NULL)::int          AS cta,
                COUNT(*) FILTER (WHERE reached_checkout_at IS NOT NULL)::int     AS checkout,
                COUNT(*) FILTER (WHERE email IS NOT NULL)::int                   AS with_email,
                COUNT(*) FILTER (WHERE converted = true)::int                    AS conversions
            FROM tinder_spy_leads
            WHERE created_at >= NOW() - ($1 || ' days')::interval ${langWhere}
        `, params);

        res.json({ success: true, days, language: lang, funnel: r.rows[0] });
    } catch (error) {
        console.error('[tinder] funnel error:', error.message);
        res.status(500).json({ error: error.message });
    }
});

// ADMIN — números gerais
router.get('/stats', authenticateToken, async (req, res) => {
    try {
        const r = await pool.query(`
            SELECT
                COUNT(*)::int AS total_leads,
                COUNT(*) FILTER (WHERE email IS NOT NULL)::int AS total_emails,
                COUNT(*) FILTER (WHERE converted = true)::int AS conversions,
                COUNT(*) FILTER (WHERE created_at >= NOW() - INTERVAL '24 hours')::int AS last_24h,
                COUNT(DISTINCT LOWER(ig_handle))::int AS unique_targets
            FROM tinder_spy_leads
        `);
        res.json({ success: true, stats: r.rows[0] });
    } catch (error) {
        console.error('[tinder] stats error:', error.message);
        res.status(500).json({ error: error.message });
    }
});

module.exports = router;
// `unsubUrl` é reusado pelo serviço de recuperação pra montar o rodapé assinado.
module.exports.unsubUrl = unsubUrl;
