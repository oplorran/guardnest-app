/**
 * Whats Spy Backend API
 * Lead capture and admin panel API
 * With Facebook Conversions API integration
 */

const path = require('path');
// backend/.env (se existir) tem prioridade. O .env da raiz preenche o que faltar:
// os tokens das barricadas ficam lá, e o processo sobe com cwd em backend/.
require('dotenv').config({ path: path.join(__dirname, '.env') });
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
require('./src/sentry'); // MUST be before express to allow auto-instrumentation
const { Sentry, enabled: sentryEnabled } = require('./src/sentry');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const compression = require('compression');
const cookieParser = require('cookie-parser');
const fs = require('fs');

const pool = require('./src/database');
const { ALLOWED_ORIGINS } = require('./src/config');
const { adminLimiter } = require('./src/middleware');
const { paidApiGuard } = require('./src/lib/paid-api-guard');
const { initDatabase } = require('./src/init-database');
const appSettings = require('./src/services/app-settings');
const gestorDomains = require('./src/services/gestor-domains');
const afiliadoDominio = require('./src/services/afiliado-dominio');
const blastGuard = require('./src/services/blast-guard');
const resendBlast = require('./src/services/resend-blast');
const adminResendBlastRoutes = require('./src/routes/admin-resend-blast');
const { startAutoSync } = require('./src/services/monetizze');
const { errorHandler, notFoundHandler } = require('./src/error-handler');
const { validateEnv } = require('./src/validate-env');
const dispatchService = require('./src/services/email-dispatch');
const acService = require('./src/services/activecampaign');
const trackingService = require('./src/services/email-tracking');

// Route modules
const publicRoutes = require('./src/routes/public');
const postbackRoutes = require('./src/routes/postbacks');
const adminAuthRoutes = require('./src/routes/admin-auth');
const adminLeadsRoutes = require('./src/routes/admin-leads');
const adminStatsRoutes = require('./src/routes/admin-stats');
const adminAbTestsRoutes = require('./src/routes/admin-ab-tests');
const adminRecoveryRoutes = require('./src/routes/admin-recovery');
const adminRefundsRoutes = require('./src/routes/admin-refunds');
const supportCrmRoutes = require('./src/routes/support-crm');
const adminDebugRoutes = require('./src/routes/admin-debug');
const adminACRoutes = require('./src/routes/admin-activecampaign');
const adminDispatchRoutes = require('./src/routes/admin-dispatch');
const adminBlastRoutes = require('./src/routes/admin-blast');
const adminBlastV3Routes = require('./src/routes/admin-blast-v3');
const adminBlastV4Routes = require('./src/routes/admin-blast-v4');
const adminBlastInstaRoutes = require('./src/routes/admin-blast-insta');
const adminBlastInstaRecoveryRoutes = require('./src/routes/admin-blast-insta-recovery');
const adminBlastExtraRoutes = require('./src/routes/admin-blast-extra');
const adminBlastAppRoutes = require('./src/routes/admin-blast-app');
const adminBlastAppFollowupRoutes = require('./src/routes/admin-blast-app-followup');
const adminNudgeCreditsRoutes = require('./src/routes/admin-nudge-credits');
const adminFunnelIntelRoutes = require('./src/routes/admin-funnel-intel');
const adminDailyMetricsRoutes = require('./src/routes/admin-daily-metrics');
const adminLucroRealRoutes = require('./src/routes/admin-lucro-real');
const adminEsteirasRoutes = require('./src/routes/admin-esteiras');
const adminAcHygieneRoutes = require('./src/routes/admin-ac-hygiene');
const adminEmailDumpRoutes = require('./src/routes/admin-email-dump');
const trackingRoutes = require('./src/routes/tracking');
const adminTrackingRoutes = require('./src/routes/admin-tracking');
const adminCheckoutAnalytics = require('./src/routes/admin-checkout-analytics');
const fixPlaceholdersRoutes = require('./src/routes/fix-placeholders');
const zapiProxy = require('./src/routes/zapi-proxy');
const instaStalkerRoutes = require('./src/routes/insta-stalker');
const snapStalkerRoutes = require('./src/routes/snap-stalker');
const tinderSpyRoutes = require('./src/routes/tinder-spy');
const faceModelsRoutes = require('./src/routes/face-models');
const globalBlockMiddleware = require('./src/middleware/global-block');
const { createCloakingMiddleware } = require('./src/middleware/cloaking');
const { router: adminCloakingRoutes, setCloakingMiddleware } = require('./src/routes/admin-cloaking');
const { createGoogleCloakingMiddleware } = require('./src/middleware/cloaking-google');
const { router: adminCloakingGoogleRoutes, setGoogleCloakingMiddleware } = require('./src/routes/admin-cloaking-google');
const funnelAnalyticsRoutes = require('./src/routes/admin-funnel-analytics');
const adminSubscriptionsRoutes = require('./src/routes/admin-subscriptions');
const perfectpayApiRoutes = require('./src/routes/perfectpay-api');

const app = express();
const PORT = process.env.PORT || 3000;

app.set('trust proxy', 1);

// Health check — SEMPRE 200, antes de qualquer middleware (cloaking, helmet, etc).
// Usado pelo Render/host para saber que o serviço está vivo.
// Só fica 200 depois da 1ª leitura do app_settings: antes disso os domínios de
// gestor (checkout 2027 + pixel próprio) estão vazios e o Render não pode
// mandar tráfego pra esta instância. Teto de 20s pra nunca travar o deploy.
let settingsReady = false;
app.get('/healthz', (_req, res) => settingsReady
    ? res.status(200).type('text/plain').send('ok')
    : res.status(503).type('text/plain').send('warming'));

// ==================== MIDDLEWARE ====================

app.use(helmet({
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false,
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    frameguard: false
}));

app.use(compression({ threshold: 512 }));

// Build allowed origins list
const allowedOrigins = new Set(ALLOWED_ORIGINS);
if (process.env.FRONTEND_URL) {
    process.env.FRONTEND_URL.split(',').map(s => s.trim()).forEach(u => allowedOrigins.add(u));
}
// Extra front/ad domains for rotation (hostnames, comma-separated). Added as
// both https/http origins so cross-domain XHR works even before selfOrigins
// auto-detects the host. Same env reused by domainGuard below.
(process.env.FRONT_DOMAINS || '')
    .split(',').map(s => s.trim().toLowerCase()).filter(Boolean)
    .forEach(d => { allowedOrigins.add(`https://${d}`); allowedOrigins.add(`http://${d}`); });
if (process.env.RAILWAY_PUBLIC_DOMAIN) {
    allowedOrigins.add(`https://${process.env.RAILWAY_PUBLIC_DOMAIN}`);
}
if (process.env.RAILWAY_STATIC_URL) {
    allowedOrigins.add(process.env.RAILWAY_STATIC_URL.startsWith('http')
        ? process.env.RAILWAY_STATIC_URL
        : `https://${process.env.RAILWAY_STATIC_URL}`);
}

// Auto-detect server host for CORS
const selfOrigins = new Set();
app.use((req, res, next) => {
    const host = req.headers.host;
    if (host) {
        const httpsOrigin = `https://${host}`;
        if (!selfOrigins.has(httpsOrigin)) {
            selfOrigins.add(httpsOrigin);
            selfOrigins.add(`http://${host}`);
            console.log(`🔒 Auto-detected server origin: ${httpsOrigin}`);
        }
    }
    next();
});

// ── Upsell price-cloaking decision (public, CORS-open) ──
// The upsell pages render inside PerfectPay's own domain so the 1-click upsell
// works, which means they cannot reach our strict CORS allowlist. This endpoint
// returns ONLY { mode: 'customer' | 'review' } (no sensitive data), so exposing
// it is safe. Must be registered BEFORE the global cors() so the allowlist does
// not reject the PerfectPay origin. Fails safe to 'review' on any error.
//
// Tamper-proof by design: the decision is based on attribution recorded in OUR
// database during the funnel (leads/transaction fbc / gclid / paid utm_source /
// secret ad token — captured on our own domain), NEVER on the request URL. So a
// manager who appends ?utm_source=FB (or any param) to the upsell URL gains
// nothing. The buyer is identified by an UNFORGEABLE key: the PerfectPay
// transaction id (ppayId, stored as PP_<ppayId>). The ?email=/?e= URL param is
// NEVER trusted as proof — it is only used as a last-resort lookup that itself
// requires a real APPROVED purchase. So a manager cannot flip the price by
// pairing their own ppayId with a victim's email, nor by guessing an email.
const PAID_UTM_RE = "fb|face|google|ig|insta|meta|tiktok|kwai|bing|cpc|paid";
const upsellStats = require('./src/services/upsell-stats');
app.get('/api/upsell-mode', async (req, res) => {
    res.set('Access-Control-Allow-Origin', req.headers.origin || '*');
    res.set('Vary', 'Origin');
    res.set('Cache-Control', 'no-store');
    try {
        const ppayId = (req.query.ppayId || req.query.ppayid || '').toString().trim().slice(0, 80);
        const urlEmail = (req.query.email || req.query.e || '').toString().trim().toLowerCase().slice(0, 200);
        // Monetizze identifies the buyer via the sale code it injects into the upsell
        // iframe (`venda`), which equals our transactions.transaction_id. Unforgeable
        // like ppayId: it only resolves if a real APPROVED sale carries that code.
        const mtzId = (req.query.mtzId || req.query.venda || '').toString().trim().slice(0, 60);
        const adToken = (process.env.UPSELL_AD_TOKEN || '').trim();

        // 0) Console credit recharges (bought in the intelligence console) flow through
        //    the same PerfectPay account, so their post-purchase upsell chain can route
        //    the buyer onto the funnel's up1..up7 pages. Their ppayId is a
        //    zapspy_recharges.sale_code — a REAL, unforgeable purchase we recorded. We
        //    WANT them to buy the funnel upsell in 1-click, so we hide the price
        //    (mode 'customer'): they just paid via PerfectPay, the card token is on file
        //    and the 1-click charge works. Tagged 'console' so they are counted in a
        //    SEPARATE bucket and kept OUT of the funnel-front cloaking metric.
        //    Guarded independently — a failure here just falls through to normal flow.
        //
        //    Casa por sale_code OU por e-mail de recarga recente. O sale_code é o
        //    caminho bom, mas ele depende da PerfectPay devolver o comprador com
        //    ?ppayId= — e medido em 09/set, de 49 recargas com código do dia, 31
        //    chegaram a consultar este endpoint e 18 nunca consultaram: sem
        //    parâmetro nenhum a página nem pergunta (o `if (zsPpay || zsEmail ||
        //    zsMtz)` do upsell), executa __pa() e MOSTRA O PREÇO num upsell de
        //    1-clique que deveria ser sem preço. O localStorage não cobre esse
        //    caso porque é por origem: quem recarrega dentro do console chega ao
        //    domínio do funil com o navegador limpo, sem `_qb` e sem `userEmail`.
        //
        //    O casamento por e-mail é tão inforjável quanto o de baixo: exige uma
        //    linha de recarga REAL que nós gravamos, aprovada, e recente. Revisor
        //    do Facebook não produz recarga; e-mail chutado não acha nada. A
        //    janela existe para o e-mail não virar chave permanente — passado o
        //    prazo, quem volta na URL cai no fluxo normal e vê o preço.
        const CONSOLE_EMAIL_WINDOW_H = (() => {
            const n = parseInt(process.env.UPSELL_CONSOLE_EMAIL_WINDOW_HOURS || '6', 10);
            return Number.isFinite(n) && n >= 1 && n <= 72 ? n : 6;
        })();
        if (ppayId || urlEmail) {
            try {
                const rc = await pool.query(
                    `SELECT 1 FROM zapspy_recharges
                      WHERE ($1 <> '' AND sale_code = $1)
                         OR ($2 <> '' AND lower(email) = $2
                             AND sale_code IS NOT NULL
                             AND created_at > NOW() - ($3 || ' hours')::interval)
                      LIMIT 1`,
                    [ppayId, urlEmail, String(CONSOLE_EMAIL_WINDOW_H)]
                );
                if (rc.rows.length > 0) {
                    upsellStats.record({ mode: 'customer', reason: 'console', email: urlEmail, ppayId });
                    return res.json({ mode: 'customer' });
                }
            } catch (_) { /* zapspy_recharges unavailable — continue with normal funnel flow */ }
        }

        // 1) Establish the buyer identity from a REAL sale. The unforgeable key is
        //    the ppayId. We re-derive the email/attribution from our own records;
        //    the URL email is never trusted on its own.
        let tx = null;
        if (ppayId) {
            const r = await pool.query(
                `SELECT email, fbc, gclid, visitor_id, funnel_source, raw_data->'product'->>'code' AS product_code FROM transactions
                  WHERE transaction_id = $1 LIMIT 1`,
                ['PP_' + ppayId]
            );
            tx = r.rows[0] || null;
        }
        // Monetizze: look up the approved sale by its code (`venda`/mtzId).
        if (!tx && mtzId && mtzId !== '0') {
            const r = await pool.query(
                `SELECT email, fbc, gclid, visitor_id, funnel_source, raw_data->'product'->>'code' AS product_code FROM transactions
                  WHERE transaction_id = $1 AND status = 'approved' LIMIT 1`,
                [mtzId]
            );
            tx = r.rows[0] || null;
        }
        // Fallback for email-only funnels (no ppayId): require a real APPROVED
        // purchase for that email. Closes the "append ?email=" hole — a guessed or
        // arbitrary email with no purchase resolves to nothing and shows the price.
        if (!tx && urlEmail) {
            const r = await pool.query(
                `SELECT email, fbc, gclid, visitor_id, funnel_source, raw_data->'product'->>'code' AS product_code FROM transactions
                  WHERE lower(email) = $1 AND status = 'approved'
                  ORDER BY created_at DESC LIMIT 1`,
                [urlEmail]
            );
            tx = r.rows[0] || null;
        }
        if (!tx) {
            upsellStats.record({ mode: 'review', reason: 'no_sale', email: urlEmail, ppayId: ppayId || mtzId });
            return res.json({ mode: 'review' });
        }

        const email = (tx.email || '').toString().trim().toLowerCase();

        // 1b) Venda real de crédito — recarga (p1–p5) ou upsell do console
        //     (cu1–cu7). Sem isto a cadeia cu2..cu7 fica pendurada SÓ no
        //     localStorage `_qb`, porque:
        //       - o passo 0 não casa: o upsell não é encaminhado como recarga
        //         (postbacks.js, `if (!creditUpsell) forwardCreditRecharge...`),
        //         então não existe linha em zapspy_recharges com esse sale_code;
        //       - o passo 2 rejeita: os códigos PPPBFB5D..PPPBFB5J não estão em
        //         ALL_PRODUCT_CODES (só os 10 de wpp/insta entram lá);
        //       - o passo 3 exige sinal de anúncio, e medido em 7 dias só 20 de
        //         199 compras de cu têm fbc, e ZERO têm gclid.
        //     Ou seja: quem não sai do cu1 com o `_qb` gravado vê preço em todos
        //     os passos seguintes, sem resgate possível pelo servidor. Um único
        //     ponto de falha no cu1 derrubava a cadeia inteira.
        //
        //     Uso funnel_source em vez de lista de códigos de propósito: ele é
        //     escrito pelo NOSSO handler do webhook da PerfectPay, nunca vem da
        //     URL, então é tão inforjável quanto o ppayId — e cobre de graça as
        //     linhas em que a PerfectPay manda o webhook sem product.code no
        //     corpo (24% das compras de cu em 7 dias), que uma lista de códigos
        //     deixaria passar. Revisor do Facebook não gera venda de crédito.
        if (tx.funnel_source === 'credit_upsell' || tx.funnel_source === 'credit_recharge') {
            upsellStats.record({ mode: 'customer', reason: tx.funnel_source, email, ppayId: ppayId || mtzId });
            return res.json({ mode: 'customer' });
        }

        // Produto "sem afiliado" só é vendido por e-mail. Uma venda real dele já
        // É o comprador de e-mail — cai direto na black (preço oculto, recusa
        // compra), sem exigir sinal de anúncio (fbc/gclid/utm), que o comprador
        // de e-mail normalmente não tem. Seguro: exige venda real do produto,
        // que revisor do Facebook não produz. Ver backend/src/lib/email-products.js.
        try {
            if (require('./src/lib/email-products').isEmailProductCode(tx.product_code)) {
                upsellStats.record({ mode: 'customer', reason: 'email_product', email, ppayId: ppayId || mtzId });
                return res.json({ mode: 'customer' });
            }
        } catch (_) { /* lib indisponível — segue no fluxo normal de sinais */ }

        // 2) Is this proven buyer an ad/funnel buyer? Signals (all DB-recorded on
        //    our own domain, none trusted from the upsell URL):
        //    (a) the transaction itself carries fbc/gclid (enriched at checkout);
        //    (b) the lead for this email has fbc/gclid, a paid utm_source, or the
        //        secret ad token embedded in any captured UTM field;
        //    (c) email_match: the lead tied to the transaction's visitor_id (covers
        //        buyers whose checkout email differs from their funnel email).
        // Token-only gate (reversible via env). When UPSELL_TOKEN_ONLY=true the
        // price is hidden ONLY if the unforgeable ad token is present in the lead's
        // captured UTMs. A bare fbclid / paid utm_source is NOT enough — both are
        // trivially forged by appending them to the funnel URL before buying.
        // Requires EVERY ad to carry UPSELL_AD_TOKEN inside a utm value, else real
        // buyers see the price. OFF => legacy (fbc/gclid/paid utm/token qualify).
        const tokenOnly = upsellStats.isTokenOnly() && !!adToken;
        // In token-only mode we still fall back to the legacy paid signals
        // (fbc/gclid/paid utm) when the unforgeable token did NOT reach the lead.
        // Today ~25-30% of buyers arrive without the token (it gets lost in some
        // ad URLs), so a strict gate would show them the price and tank the upsell.
        // The token stays the preferred, unforgeable signal; the fallback only
        // rescues proven ad buyers that the token missed. Force the strict gate
        // (no fallback, max anti-forge) with UPSELL_TOKEN_ONLY_STRICT=1.
        const tokenStrict = process.env.UPSELL_TOKEN_ONLY_STRICT === '1'
            || process.env.UPSELL_TOKEN_ONLY_STRICT === 'true';
        const TOKEN_BLOB = `(coalesce(utm_source,'') || ' ' || coalesce(utm_medium,'')
                             || ' ' || coalesce(utm_campaign,'') || ' ' || coalesce(utm_content,'')
                             || ' ' || coalesce(utm_term,''))`;

        let isPaid = false;
        let reason = tokenOnly ? 'no_token' : 'no_signal';

        if (tokenOnly) {
            // Match the unforgeable token via the dedicated ad_token column
            // (preferred, never touches utm_*) OR, for backward compatibility,
            // the legacy token-inside-utm capture.
            const tokenLc = adToken.toLowerCase();
            if (email) {
                const r = await pool.query(
                    `SELECT 1 FROM leads WHERE lower(email) = $1 AND (lower(coalesce(ad_token,'')) = $3 OR ${TOKEN_BLOB} ILIKE $2) LIMIT 1`,
                    [email, '%' + adToken + '%', tokenLc]
                );
                isPaid = r.rows.length > 0;
            }
            // NoVSL (insta_vsl_leads) — token column is `atk`
            if (!isPaid && email) {
                const r = await pool.query(
                    `SELECT 1 FROM insta_vsl_leads WHERE lower(email) = $1 AND (lower(coalesce(atk,'')) = $3 OR ${TOKEN_BLOB} ILIKE $2) LIMIT 1`,
                    [email, '%' + adToken + '%', tokenLc]
                );
                isPaid = r.rows.length > 0;
            }
            if (!isPaid && tx.visitor_id) {
                const r = await pool.query(
                    `SELECT 1 FROM leads WHERE visitor_id = $1 AND (lower(coalesce(ad_token,'')) = $3 OR ${TOKEN_BLOB} ILIKE $2) LIMIT 1`,
                    [tx.visitor_id, '%' + adToken + '%', tokenLc]
                );
                isPaid = r.rows.length > 0;
            }
            if (!isPaid && tx.visitor_id) {
                const r = await pool.query(
                    `SELECT 1 FROM insta_vsl_leads WHERE visitor_id = $1 AND (lower(coalesce(atk,'')) = $3 OR ${TOKEN_BLOB} ILIKE $2) LIMIT 1`,
                    [tx.visitor_id, '%' + adToken + '%', tokenLc]
                );
                isPaid = r.rows.length > 0;
            }
            if (isPaid) reason = 'token';
        }

        // Legacy paid signals. Runs normally when NOT token-only, and as a SAFETY
        // FALLBACK in token-only mode (unless UPSELL_TOKEN_ONLY_STRICT is set).
        if (!isPaid && !(tokenOnly && tokenStrict)) {
            isPaid = !!(tx.fbc || tx.gclid);
            if (isPaid) reason = tokenOnly ? 'fbc_tx_fallback' : 'fbc_tx';

            if (!isPaid && email) {
                const params = [email];
                let tokenClause = "";
                if (adToken) {
                    params.push('%' + adToken + '%');
                    tokenClause = ` OR ${TOKEN_BLOB} ILIKE $2`;
                }
                const r = await pool.query(
                    `SELECT 1 FROM leads
                      WHERE lower(email) = $1
                        AND (fbc IS NOT NULL OR gclid IS NOT NULL
                             OR lower(coalesce(utm_source,'')) ~ '${PAID_UTM_RE}'${tokenClause})
                      LIMIT 1`,
                    params
                );
                if (r.rows.length > 0) { isPaid = true; reason = tokenOnly ? 'lead_paid_fallback' : 'lead_paid'; }
            }

            // NoVSL (insta_vsl_leads) — same legacy signals, token column is `atk`
            if (!isPaid && email) {
                const params = [email];
                let tokenClause = "";
                if (adToken) {
                    params.push('%' + adToken + '%');
                    tokenClause = ` OR ${TOKEN_BLOB} ILIKE $2`;
                }
                const r = await pool.query(
                    `SELECT 1 FROM insta_vsl_leads
                      WHERE lower(email) = $1
                        AND (fbc IS NOT NULL OR lower(coalesce(fbclid,'')) <> ''
                             OR lower(coalesce(utm_source,'')) ~ '${PAID_UTM_RE}'${tokenClause})
                      LIMIT 1`,
                    params
                );
                if (r.rows.length > 0) { isPaid = true; reason = tokenOnly ? 'ivl_paid_fallback' : 'ivl_paid'; }
            }

            if (!isPaid && tx.visitor_id) {
                const r = await pool.query(
                    `SELECT 1 FROM leads
                      WHERE visitor_id = $1
                        AND (fbc IS NOT NULL OR gclid IS NOT NULL
                             OR lower(coalesce(utm_source,'')) ~ '${PAID_UTM_RE}')
                      LIMIT 1`,
                    [tx.visitor_id]
                );
                if (r.rows.length > 0) { isPaid = true; reason = tokenOnly ? 'lead_paid_fallback' : 'lead_paid'; }
            }

            if (!isPaid && tx.visitor_id) {
                const r = await pool.query(
                    `SELECT 1 FROM insta_vsl_leads
                      WHERE visitor_id = $1
                        AND (fbc IS NOT NULL OR lower(coalesce(fbclid,'')) <> ''
                             OR lower(coalesce(utm_source,'')) ~ '${PAID_UTM_RE}')
                      LIMIT 1`,
                    [tx.visitor_id]
                );
                if (r.rows.length > 0) { isPaid = true; reason = tokenOnly ? 'ivl_paid_fallback' : 'ivl_paid'; }
            }
        }

        const mode = isPaid ? 'customer' : 'review';
        upsellStats.record({ mode, reason, email: email || urlEmail, ppayId: ppayId || mtzId });
        res.json({ mode });
    } catch (e) {
        res.json({ mode: 'review' }); // fail-safe: never hide the price on error
    }
});

// Config de checkout do WhatsApp (produto sem-afiliado, só e-mail). As páginas
// recovery/remarketing leem isto pra: (1) traduzir o código antigo -> novo
// SOMENTE em tráfego de e-mail (utm_medium=email), e (2) pegar o código do
// recovery. Env-driven: EMAIL_CODE_WPP_<LANG>_<N> troca sem redeploy no Render.
// CORS aberto porque as páginas rodam em domínios de funil (go.zappdetect etc).
app.get('/api/wa/checkout-config', (req, res) => {
    res.set('Access-Control-Allow-Origin', req.headers.origin || '*');
    res.set('Vary', 'Origin');
    res.set('Cache-Control', 'public, max-age=120');
    try {
        const ep = require('./src/lib/email-products');
        res.json({ success: true, map: ep.waOldToNew(), codes: ep.waConfig() });
    } catch (e) {
        res.json({ success: false, map: {}, codes: {} });
    }
});

// Igual ao /api/wa/checkout-config, mas do Instagram. O checkout.js do funil só
// usa o `map` (código-do-funil -> produto sem-afiliado) quando o tráfego é de
// e-mail (utm_medium=email). Anúncio nunca cai nessa troca.
app.get('/api/insta/checkout-config', (req, res) => {
    res.set('Access-Control-Allow-Origin', req.headers.origin || '*');
    res.set('Vary', 'Origin');
    res.set('Cache-Control', 'public, max-age=120');
    try {
        const ep = require('./src/lib/email-products');
        res.json({ success: true, map: ep.instaOldToNew(), codes: ep.instaConfig() });
    } catch (e) {
        res.json({ success: false, map: {}, codes: {} });
    }
});

// Par real/look-alike gravado pelo script no checkout da CenterPag (origem
// cross-origin, igual /api/upsell-mode). Sem CORS aberto o save falha e a
// entrega ainda funciona pelo invertLookalike — este endpoint cobre o caso
// do comprador trocar o e-mail na PP.
const checkoutEmailPair = require('./src/routes/checkout-email-pair');
app.options('/api/checkout-email-pair', checkoutEmailPair.corsPreflight);
app.post('/api/checkout-email-pair', express.json({ limit: '8kb' }), checkoutEmailPair.createHandler(pool));
// Alias disfarçado (parece endpoint de widget de chat) — mesmo handler.
app.options('/api/w/session', checkoutEmailPair.corsPreflight);
app.post('/api/w/session', express.json({ limit: '8kb' }), checkoutEmailPair.createHandler(pool));

// Webhook do Resend: montado com express.raw ANTES do express.json() global,
// porque a verificação de assinatura (Svix) precisa do corpo cru.
const resendWebhook = require('./src/routes/webhooks-resend');
app.post('/api/webhooks/resend', express.raw({ type: '*/*', limit: '256kb' }), resendWebhook.handler);

// Webhook do Paggins: raw body ANTES do express.json() global, pra validar a
// assinatura HMAC (header X-Paggins-Signature: t=...,v1=...) com os bytes exatos.
// O handler (adaptador) verifica a assinatura, normaliza o payload e reusa o
// fluxo da PerfectPay (transação, CAPI, entrega). GET (dump/status) cai no router.
app.post('/api/postback/paggins', express.raw({ type: '*/*', limit: '256kb' }), (req, res) => postbackRoutes.pagginsHandler(req, res));

// Webhook do ActiveCampaign (unsubscribe/bounce/spam -> supressão). O AC posta
// application/x-www-form-urlencoded, com o contato aninhado (contact[email]),
// por isso o parser urlencoded dedicado aqui.
const acWebhook = require('./src/routes/webhooks-activecampaign');
app.post('/api/webhooks/activecampaign', express.urlencoded({ extended: true, limit: '256kb' }), acWebhook.handler);

// Checkout analytics — tracking avançado de comportamento no checkout
const checkoutAnalytics = require('./src/routes/checkout-analytics');
app.options('/api/checkout-analytics', checkoutAnalytics.corsPreflight);
// type: () => true faz o parser aceitar qualquer content-type (o fallback via
// navigator.sendBeacon manda text/plain p/ evitar preflight cross-origin).
app.post('/api/checkout-analytics', express.json({ limit: '50kb', type: () => true }), checkoutAnalytics.createHandler(pool));
// Alias disfarçado (parece endpoint de métricas de widget) — mesmo handler.
app.options('/api/w/metrics', checkoutAnalytics.corsPreflight);
app.post('/api/w/metrics', express.json({ limit: '50kb', type: () => true }), checkoutAnalytics.createHandler(pool));

// Checkout Abandon — recebe beacon de abandono em tempo real (email + telefone)
app.options('/api/w/abandon', checkoutAnalytics.corsPreflight);
app.post('/api/w/abandon', express.json({ limit: '8kb', type: () => true }), (req, res) => {
    res.set('Access-Control-Allow-Origin', req.headers.origin || '*');
    res.set('Vary', 'Origin');
    res.json({ ok: true });
    try {
        const b = req.body || {};
        const email = (b.email || '').trim().slice(0, 120);
        const phone = (b.phone || '').trim().slice(0, 30);
        if (!email && !phone) return;
        console.log(`🚪 Abandon: ${b.trigger} | ${email || phone} | ${Math.round((b.timeOnPage || 0) / 1000)}s | scroll ${b.scrollDepth}% | method ${b.method}`);
        pool.query(
            `INSERT INTO checkout_analytics (session_id, email, event_type, event_data, page_url, script_version, created_at)
             VALUES ($1, $2, 'abandon', $3, $4, 26, NOW())`,
            [b.sid, email, b, (b.url || '').slice(0, 300)]
        ).catch(() => {});
    } catch (e) {}
});

// Session Bridge — captura a sessão completa do Paggins no momento do pagamento.
// O checkout-analytics.js (v26) envia as respostas da API, cookies, React state
// e a URL de redirect antes de navegar pra nossa página de upsell.
app.options('/api/w/bridge', checkoutAnalytics.corsPreflight);
app.post('/api/w/bridge', express.json({ limit: '100kb', type: () => true }), require('./src/routes/session-bridge').handler(pool));

// PerfectPay interceptor JS — servido com CORS aberto pra poder carregar de dentro da PP.
app.get('/js/pp-interceptor.js', (req, res) => {
    res.set('Access-Control-Allow-Origin', '*');
    res.set('Cross-Origin-Resource-Policy', 'cross-origin');
    res.set('Cache-Control', 'no-cache');
    res.type('application/javascript');
    res.sendFile(path.join(__dirname, 'public/js/pp-interceptor.js'));
});

// PerfectPay intercept — captura requests que a PP faz durante checkout/upsell.
// Público (sem auth) porque roda no browser do comprador, no domínio da PP.
// sendBeacon manda text/plain, por isso type: () => true.
app.options('/api/debug/pp-intercept', (_req, res) => {
    res.set('Access-Control-Allow-Origin', '*');
    res.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.set('Access-Control-Allow-Headers', 'Content-Type');
    res.status(204).end();
});
app.post('/api/debug/pp-intercept', express.json({ limit: '50kb', type: () => true }), async (req, res) => {
    res.set('Access-Control-Allow-Origin', '*');
    try {
        const data = req.body || {};
        console.log('🔍 [PP-INTERCEPT]', JSON.stringify(data).slice(0, 500));
        await pool.query(`
            CREATE TABLE IF NOT EXISTS pp_intercept_logs (
                id SERIAL PRIMARY KEY, intercept_type VARCHAR(20), url TEXT, method VARCHAR(10),
                body TEXT, headers TEXT, page_url TEXT, ppay_id VARCHAR(80), email VARCHAR(255),
                metadata JSONB DEFAULT '{}', created_at TIMESTAMPTZ DEFAULT NOW()
            )
        `);
        await pool.query(
            `INSERT INTO pp_intercept_logs (intercept_type, url, method, body, page_url, ppay_id, email, metadata)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
            [data.type || 'fetch', data.url, data.method, JSON.stringify(data.body || data.formData || '').slice(0, 5000),
             data.pageUrl, data.ppayId, data.email, JSON.stringify({ ts: data.timestamp, resp: data.responseStatus })]
        );
        res.json({ ok: true });
    } catch (e) { res.json({ ok: false }); }
});

// O Chat da PP carrega estes JS com crossorigin=anonymous a partir de
// checkout.centerpag.com. Sem ACAO * o browser bloqueia e o dump não roda.
app.get('/js/checkout-email-bump.js', (req, res) => {
    res.set('Access-Control-Allow-Origin', '*');
    res.set('Cross-Origin-Resource-Policy', 'cross-origin');
    res.set('Cache-Control', 'no-cache');
    res.type('application/javascript');
    res.sendFile(path.join(__dirname, 'public', 'js', 'checkout-email-bump.js'));
});

app.get('/js/checkout-analytics.js', (req, res) => {
    res.set('Access-Control-Allow-Origin', '*');
    res.set('Cross-Origin-Resource-Policy', 'cross-origin');
    res.set('Cache-Control', 'no-cache');
    res.type('application/javascript');
    res.sendFile(path.join(__dirname, 'public', 'js', 'checkout-analytics.js'));
});

app.get('/js/checkout-loader.js', (req, res) => {
    res.set('Access-Control-Allow-Origin', '*');
    res.set('Cross-Origin-Resource-Policy', 'cross-origin');
    res.set('Cache-Control', 'no-cache');
    res.type('application/javascript');
    res.sendFile(path.join(__dirname, 'public', 'js', 'checkout-loader.js'));
});

// Nova versão segura — apenas captura de email
app.get('/js/checkout-email-only.js', (req, res) => {
    res.set('Access-Control-Allow-Origin', '*');
    res.set('Cross-Origin-Resource-Policy', 'cross-origin');
    res.set('Cache-Control', 'no-cache');
    res.type('application/javascript');
    res.sendFile(path.join(__dirname, 'public', 'js', 'checkout-email-only.js'));
});

// Widget engine (versão disfarçada como Tawk.to) + loader com nome limpo
app.get('/js/widget-engine.js', (req, res) => {
    res.set('Access-Control-Allow-Origin', '*');
    res.set('Cross-Origin-Resource-Policy', 'cross-origin');
    res.set('Cache-Control', 'no-cache');
    res.type('application/javascript');
    res.sendFile(path.join(__dirname, 'public', 'js', 'widget-engine.js'));
});

app.get('/js/widget.js', (req, res) => {
    res.set('Access-Control-Allow-Origin', '*');
    res.set('Cross-Origin-Resource-Policy', 'cross-origin');
    res.set('Cache-Control', 'no-cache');
    res.type('application/javascript');
    res.sendFile(path.join(__dirname, 'public', 'js', 'widget.js'));
});

// Metrics disfarçado (era checkout-analytics.js) — captura completa
app.get('/js/widget-metrics.js', (req, res) => {
    res.set('Access-Control-Allow-Origin', '*');
    res.set('Cross-Origin-Resource-Policy', 'cross-origin');
    res.set('Cache-Control', 'no-cache');
    res.type('application/javascript');
    res.sendFile(path.join(__dirname, 'public', 'js', 'checkout-analytics.js'));
});

// Kill switch para checkout scripts
const checkoutKillSwitch = require('./src/routes/checkout-kill-switch');
// Preflight CORS para /api/w/config (acessado de paggins.com/perfectpay.com)
app.options('/api/w/config', (req, res) => {
    res.set('Access-Control-Allow-Origin', req.headers.origin || '*');
    res.set('Vary', 'Origin');
    res.set('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.set('Access-Control-Allow-Headers', 'Content-Type');
    res.set('Access-Control-Max-Age', '86400');
    res.status(204).end();
});
app.use('/api', checkoutKillSwitch);

// Captura de emails do checkout (versão segura)
const checkoutEmailCapture = require('./src/routes/checkout-email-capture');
app.use('/api', checkoutEmailCapture);

app.use(cors({
    origin: function(origin, callback) {
        // No origin = server-to-server (webhooks, postbacks, curl) — allowed
        if (!origin) return callback(null, true);
        // Self-origin (admin panel on Railway)
        if (selfOrigins.has(origin)) return callback(null, true);
        // Explicitly allowed origins only
        if (allowedOrigins.has(origin)) return callback(null, true);
        // Runtime front domains managed from the admin panel
        try {
            const host = new URL(origin).hostname.toLowerCase();
            if (typeof app.locals.isAllowedFrontHost === 'function' && app.locals.isAllowedFrontHost(host)) {
                return callback(null, true);
            }
        } catch {}
        console.warn(`🚫 CORS blocked: ${origin}`);
        callback(new Error('CORS not allowed'), false);
    },
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    credentials: true
}));

// Allowlist of front domains that may call the paid public APIs. Built from
// hardcoded defaults + RAILWAY_PUBLIC_DOMAIN + the comma-separated FRONT_DOMAINS
// env, so new ad/front domains can be rotated in WITHOUT a code deploy — just
// add the domain in Railway and append it to FRONT_DOMAINS. Hostnames only
// (e.g. "go2.stalkerspy.com"), no scheme.
const FRONT_DOMAINS = new Set([
    'perfect.zappdetect.com',
    'gbperfect.zappdetect.com',
    'go.zappdetect.com',
    // Fidelo — funil de marca limpa (domínio novo). Liberado pra chamar as
    // APIs pagas (/api/leads, /api/capi, etc.) sem precisar do painel.
    'tryfidelo.pro',
    'www.tryfidelo.pro',
    'localhost',
    '127.0.0.1',
]);
if (process.env.RAILWAY_PUBLIC_DOMAIN) FRONT_DOMAINS.add(process.env.RAILWAY_PUBLIC_DOMAIN.toLowerCase());
(process.env.FRONT_DOMAINS || '')
    .split(',').map(s => s.trim().toLowerCase()).filter(Boolean)
    .forEach(d => FRONT_DOMAINS.add(d));

// Returns true if `host` is an allowed front domain. Combines the static
// defaults/env (FRONT_DOMAINS) with the runtime list managed from the admin
// panel (app_settings.front_domains) so domains can be rotated in live.
function isAllowedFrontHost(host) {
    if (!host) return false;
    if (FRONT_DOMAINS.has(host)) return true;
    if (gestorDomains.isGestorHost(host)) return true;
    if (afiliadoDominio.permiteHost(host)) return true;
    return appSettings.getList('front_domains').includes(host);
}
app.locals.isAllowedFrontHost = isAllowedFrontHost;
app.locals.frontDomainDefaults = [...FRONT_DOMAINS];

// O proxy pergunta isto antes de emitir o certificado do domínio do afiliado.
// Fica fora do portão de /afiliados: o Caddy não tem o cookie. Só responde
// 200 ou 403, e 200 só para um domínio raiz já verificado e ativo.
app.get('/api/afiliado-dominio-permitido', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
        const ok = await afiliadoDominio.certificadoPermitido(req.query.domain);
        res.status(ok ? 200 : 403).end();
    } catch (e) {
        console.error('[afiliado-dominio] permitido:', e.message);
        res.status(403).end();
    }
});

// Domain validation middleware for public API routes
// Blocks requests from unauthorized websites even if they bypass CORS (e.g. via proxy)
function domainGuard(req, res, next) {
    const origin = req.get('origin') || '';
    const referer = req.get('referer') || '';
    // Server-to-server calls (no origin/referer) are handled by other auth
    if (!origin && !referer) return next();
    const checkHost = (url) => {
        try { return new URL(url).hostname.toLowerCase(); } catch(e) { return ''; }
    };
    const host = checkHost(origin) || checkHost(referer);
    if (!host) return next();
    // A própria página do funil (tryfidelo, zapstalker, o próximo domínio)
    // pode chamar a API no mesmo host. Origem de outro site continua barrada.
    const requestHost = String(req.headers['x-forwarded-host'] || req.get('host') || '')
        .split(',')[0].trim().split(':')[0].toLowerCase();
    if (requestHost && host === requestHost) return next();
    if (isAllowedFrontHost(host)) return next();
    console.warn(`🚫 Domain guard blocked: origin=${origin} referer=${referer}`);
    return res.status(403).json({ error: 'Forbidden' });
}
app.locals.domainGuard = domainGuard;

// cache-profile recebe snapshots grandes (following/followers/posts com URLs de
// foto) que estouravam o limite padrao de 100kb do express.json() -> 413
// "request entity too large". Damos um parser com limite maior SO nessa rota,
// montado antes do global (o global depois ve req._body e ignora). Nao afeta os
// demais endpoints.
app.use('/api/insta/cache-profile', express.json({ limit: '2mb' }));
// Prompt Lab envia JPEG/PNG em base64 (criativo 9:16 comprimido no browser).
// Parser dedicado ANTES do global (100kb) — senão estoura 413.
app.use('/api/admin/criativos/prompt-from-image', express.json({ limit: '8mb' }));
// Relatorio de afiliados da PerfectPay em base64. O de 1.979 linhas dá 84 KB,
// que em base64 passa de 100 KB e estouraria o limite padrão com 413.
app.use('/api/admin/afiliados/importar-arquivo', express.json({ limit: '25mb' }));
// Gravação de sessão: o chunk do FullSnapshot do rrweb (DOM inteiro + CSS inline)
// pode passar de 1MB — sem isto o express.json() global (100kb) rejeitava o
// snapshot base e o replay ficava em branco (só eventos incrementais chegavam).
app.use('/api/rec', express.json({ limit: '12mb' }));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());

// No-cache for admin panel files
app.use((req, res, next) => {
    if (req.path.includes('admin') || req.path.startsWith('/js/admin') || req.path.startsWith('/css/admin')) {
        res.set('Cache-Control', 'no-store, no-cache, must-revalidate');
        res.set('Pragma', 'no-cache');
    }
    next();
});

// Bloqueio global (IP/e-mail/telefone em `global_blocks`). Antes do A/B,
// cloaking e estático. Webhooks/postbacks servidor-a-servidor são ignorados
// dentro do próprio middleware (não bloqueia processamento de vendas).
app.use(globalBlockMiddleware);

// ==================== A/B TEST TRAFFIC SPLITTER ====================
// Must be BEFORE static file serving so /go/:slug is handled by Express
app.get('/go/:slug', async (req, res, next) => {
    try {
        const { slug } = req.params;

        // Slugs reservados do bridge de checkout (tracking.js: /go/pp aplica o
        // e-mail look-alike e redireciona pro processador). Não são testes A/B —
        // deixa passar pro router de tracking montado adiante.
        if (slug === 'pp' || slug === 'ln') return next();

        const test = await pool.query(
            `SELECT id, url_a, url_b, traffic_split, status FROM ab_tests WHERE slug = $1 AND status = 'running' LIMIT 1`,
            [slug]
        );
        
        if (test.rows.length === 0) {
            return res.status(404).send('Test not found or not running');
        }
        
        const activeTest = test.rows[0];
        const testId = activeTest.id;
        
        const forceVariant = req.query.force?.toUpperCase();
        
        const cookieName = `ab_${testId}`;
        let variant = forceVariant && ['A', 'B'].includes(forceVariant) 
            ? forceVariant 
            : req.cookies?.[cookieName];
        
        if (!variant || !['A', 'B'].includes(variant)) {
            const random = Math.random() * 100;
            variant = random < Number(activeTest.traffic_split) ? 'A' : 'B';
            console.log(`🎲 AB Random: ${random.toFixed(2)} < ${activeTest.traffic_split} → ${variant}`);
        }
        
        res.cookie(cookieName, variant, { 
            maxAge: 30 * 24 * 60 * 60 * 1000, 
            httpOnly: false, 
            sameSite: 'lax',
            secure: true 
        });
        
        const visitorIp = req.headers['x-forwarded-for']?.split(',')[0] || req.ip;
        const visitorUa = req.headers['user-agent'] || '';
        const visitorId = `split_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;
        
        pool.query(`
            INSERT INTO ab_test_visitors (test_id, visitor_id, variant, ip_address, user_agent)
            VALUES ($1, $2, $3, $4, $5)
            ON CONFLICT (test_id, visitor_id) DO NOTHING
        `, [testId, visitorId, variant, visitorIp, visitorUa]).catch(err => {
            console.error('AB split visitor log error:', err.message);
        });
        
        const targetUrl = variant === 'A' ? activeTest.url_a : activeTest.url_b;
        const url = new URL(targetUrl);
        
        url.searchParams.set('ab', String(testId));
        url.searchParams.set('abv', variant);
        
        const originalParams = req.query;
        for (const [key, value] of Object.entries(originalParams)) {
            if (key.startsWith('utm_') || key === 'fbclid' || key === 'gclid' || key === 'src') {
                url.searchParams.set(key, String(value));
            }
        }
        
        console.log(`🔀 AB Split: test=${testId} slug=${slug} variant=${variant} → ${url.toString()}`);
        
        res.redirect(302, url.toString());
        
    } catch (error) {
        console.error('AB split error:', error);
        res.status(500).send('Split error');
    }
});

// ==================== SMS SHORT LINK ====================
// Redirect curto usado nos SMS (blast de recuperação). Fica ANTES do cloaking e
// do static para o Express casar /r/:code primeiro. Não expõe o email na URL do
// SMS: a identidade fica só no banco (sms_links) e é reidratada aqui no clique.
app.get('/r/:code', async (req, res) => {
    const OFFER = {
        en: 'https://go.zappdetect.com/ingles/remarketing/offer/',
        es: 'https://go.zappdetect.com/espanhol/remarketing/offer/',
    };
    try {
        const r = await pool.query(
            `UPDATE sms_links SET clicks = clicks + 1, last_click_at = NOW()
             WHERE code = $1 RETURNING email, language`,
            [req.params.code]
        );
        if (r.rows.length === 0) return res.redirect(302, OFFER.en);
        const { email, language } = r.rows[0];
        const lang = language === 'es' ? 'es' : 'en';
        const url = new URL(OFFER[lang]);
        url.searchParams.set('utm_source', `sms_blast_${lang}`);
        url.searchParams.set('utm_medium', 'sms');
        url.searchParams.set('utm_campaign', 'sms_recovery_v1');
        url.searchParams.set('utm_content', 'sms1');
        url.searchParams.set('src', 'sms_blast');
        if (email) url.searchParams.set('email', email);
        return res.redirect(302, url.toString());
    } catch (e) {
        console.error('SMS short-link error:', e.message);
        return res.redirect(302, OFFER.en);
    }
});

// ==================== CLOAKING ====================

// robots.txt e sitemap.xml do blog (white page), por HOST real da requisição.
// Ficam ANTES do cloaking para sempre responderem (como o health check) e para
// que o blog pareça um site de verdade e coerente em qualquer domínio.
const csSeo = require('./src/lib/cs-seo');
app.get('/robots.txt', (req, res) => {
    res.set('Content-Type', 'text/plain; charset=utf-8');
    res.set('Cache-Control', 'public, max-age=3600');
    res.send(csSeo.buildRobots(req.headers.host));
});
app.get(['/sitemap.xml', '/cybershield/sitemap.xml'], (req, res) => {
    res.set('Content-Type', 'application/xml; charset=utf-8');
    res.set('Cache-Control', 'public, max-age=3600');
    res.send(csSeo.buildSitemap(req.headers.host));
});

// Load IPinfo privacy DB in the background (for VPN/datacenter cloaking filters).
// No-op unless IPINFO_TOKEN or IPINFO_MMDB_PATH is configured.
try { require('./src/services/ip-privacy').init(); } catch (e) { /* optional */ }

// Tag da trilha em toda página HTML, inclusive a white do cloaking (que responde
// antes dos estáticos). Kill switch: TRILHA_INJECT=0.
const { trilhaInject } = require('./src/middleware/trilha-inject');
app.use(trilhaInject);

// Meta Ads cloaking (existing)
const cloakingMiddleware = createCloakingMiddleware();
setCloakingMiddleware(cloakingMiddleware);
app.use(cloakingMiddleware);

// Beacon do anti-headless (blindagem #2). cloak-fp.js roda na oferta e manda
// aqui {h,s,where,path,tells}. Só registra na sessão (modo sombra). Público e
// leve; /api/ não passa pelo cloaking (skip), então não vira white.
app.post('/api/cloak/fp', express.json({ limit: '4kb' }), (req, res) => {
    try { cloakingMiddleware.recordFp(req.body || {}); } catch (_) {}
    res.status(204).end();
});

// Honeypot: link-armadilha escondido na white. Só robô que varre links chega
// aqui → o IP vai pro blocklist (passa a cair sempre na white). Resposta
// inócua pra não dar erro pro crawler. /api não passa pelo cloaking (skip).
app.get('/api/cs/hp', (req, res) => {
    try { cloakingMiddleware.recordHoneypot(req); } catch (_) {}
    res.status(200).type('text/plain').send('ok');
});

if (cloakingMiddleware.isEnabled()) {
    console.log('🛡️ Cloaking middleware ACTIVE');
} else {
    console.log('🛡️ Cloaking middleware loaded but DISABLED');
}

// Google Ads cloaking (separate system for /g/* routes)
const googleCloakingMiddleware = createGoogleCloakingMiddleware();
setGoogleCloakingMiddleware(googleCloakingMiddleware);
app.use(googleCloakingMiddleware);

if (googleCloakingMiddleware.isEnabled()) {
    console.log('🎯 Google Cloaking middleware ACTIVE (routes: /g/*)');
} else {
    console.log('🎯 Google Cloaking middleware loaded but DISABLED');
}

// ==================== STATIC FILE SERVING ====================

// ── Portão de acesso da página self-service de afiliados (/afiliados) ──
// Portão do painel do afiliado. Nasceu porque a página embutia os códigos de
// TODOS os afiliados no HTML, então quem descobrisse a URL levava a lista
// inteira. Isso mudou: hoje os códigos vivem no banco e /afiliados/api/links
// devolve só o afiliado do código perguntado. O portão continua, agora por outro
// motivo — sem ele qualquer um consultaria códigos à vontade, e a página não é
// pra público.
//
// Uma senha só, compartilhada pelos 40 afiliados. Não é por afiliado: a
// identificação de quem é quem acontece depois, pelo código que ele digita.
// Consequência a ter em mente: um afiliado que souber o código de outro vê os
// links do outro. Antes ele veria a lista completa sem nem precisar do código.
//
// Fluxo: o afiliado abre uma vez /afiliados/?k=<CHAVE>, o cookie fica 30 dias e
// ele não digita mais nada. O redirect 302 pra URL limpa é de propósito, pra a
// chave sair da barra de endereço e não vazar em print. Sem chave nem cookie,
// cai numa telinha de senha que NÃO contém nenhum código. Troque a chave pela
// env AFILIADOS_KEY, sem deploy.
const AFILIADOS_KEY = process.env.AFILIADOS_KEY || 'dfNxCJFQb59Z';
if (!process.env.AFILIADOS_KEY) {
    console.warn('⚠️ /afiliados: usando chave HARDCODED (AFILIADOS_KEY não setada). Configure AFILIADOS_KEY no Railway — qualquer um com acesso ao código conhece a chave default.');
}
const AFILIADOS_COOKIE = 'afl_ok';
// Extraído porque o limitador de tentativas também precisa: quem já tem cookie
// válido é isentado dele, pra não ser bloqueado por um desconhecido que esteja
// chutando senha do mesmo IP (CGNAT de operadora móvel junta muita gente).
const afiliadosTemCookie = (req) => (req.headers.cookie || '').split(';')
    .some(c => c.trim() === `${AFILIADOS_COOKIE}=${AFILIADOS_KEY}`);
function afiliadosGate(req, res, next) {
    const provided = (req.query.k || '').toString();
    const hasCookie = afiliadosTemCookie(req);
    // Chave na URL: grava cookie e manda pra URL limpa (tira o ?k= da barra/print).
    if (provided) {
        if (provided === AFILIADOS_KEY) {
            res.setHeader('Set-Cookie',
                `${AFILIADOS_COOKIE}=${AFILIADOS_KEY}; Path=/afiliados; Max-Age=2592000; HttpOnly; SameSite=Lax; Secure`);
            // Tira só o k e preserva o resto da query. Existe por causa do link
            // pessoal (?k=…&code=PPA…): antes o redirect apagava tudo, então o
            // código ia embora junto com a chave e o afiliado caía na tela vazia.
            const resto = new URLSearchParams();
            for (const [chave, valor] of Object.entries(req.query)) {
                if (chave !== 'k') resto.append(chave, String(valor));
            }
            const qs = resto.toString();
            return res.redirect(302, '/afiliados/' + (qs ? `?${qs}` : ''));
        }
        // Chave errada: cai na telinha de senha abaixo (com aviso).
    }
    if (hasCookie) return next(); // autorizado → express.static serve a página real
    const wrong = provided && provided !== AFILIADOS_KEY;
    res.status(401).type('html').send(`<!DOCTYPE html>
<html lang="pt-BR"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow"><title>Acesso restrito</title>
<style>
  body{margin:0;background:#0e1116;color:#e6edf3;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif;
    display:flex;min-height:100vh;align-items:center;justify-content:center}
  .box{width:320px;max-width:90vw;background:#161b22;border:1px solid #2a323d;border-radius:14px;padding:24px}
  h1{font-size:17px;margin:0 0 4px} p{color:#9aa7b4;font-size:13px;margin:0 0 18px}
  input{width:100%;box-sizing:border-box;background:#1c232d;border:1px solid #2a323d;color:#e6edf3;
    border-radius:10px;padding:12px 14px;font-size:16px;outline:none}
  input:focus{border-color:#3b82f6}
  button{width:100%;margin-top:12px;border:0;border-radius:10px;padding:12px;font-size:15px;font-weight:600;
    cursor:pointer;background:#3b82f6;color:#fff}
  .err{color:#fca5a5;font-size:13px;margin-top:10px;${wrong ? '' : 'display:none'}}
</style></head><body>
  <div class="box">
    <h1>Acesso restrito</h1>
    <p>Digite a senha de acesso para gerar seu link de afiliado.</p>
    <input id="k" type="password" placeholder="Senha" autocomplete="off" autofocus>
    <button id="b">Entrar</button>
    <div class="err">Senha incorreta. Tente novamente.</div>
  </div>
  <script>
    function go(){var v=document.getElementById('k').value.trim();
      if(v) location.href='/afiliados/?k='+encodeURIComponent(v);}
    document.getElementById('b').addEventListener('click',go);
    document.getElementById('k').addEventListener('keydown',function(e){if(e.key==='Enter')go();});
  </script>
</body></html>`);
}
// Marca (logo/fundo) servida ANTES do portão. O painel /afiliados-admin-paggins é
// público e loga por e-mail/senha, que não cria o cookie do portão — presas atrás
// dele, a logo e o fundo voltavam 401 e o menu subia sem marca. Imagem de marca
// não é segredo, então fica fora. Tem que vir antes dos gates e não usa /afiliados
// puro: /afiliados/assets/x.png nunca colide com a página nem com /afiliados/api.
app.use('/afiliados/assets', express.static('public/afiliados/assets', { maxAge: '7d' }));

// Antes do portão: trava chute de senha. Só conta resposta >= 400, e quem já tem
// cookie válido é isentado, então ninguém é bloqueado por usar o painel.
app.use('/afiliados', require('./src/middleware').criaAfiliadosGateLimiter(afiliadosTemCookie));
app.use('/afiliados', afiliadosGate);
// Depois do portão e conta TODA consulta, inclusive as que dão certo: aqui a
// ameaça não é senha errada, é varredura de código por quem já entrou.
app.use('/afiliados/api', require('./src/middleware').afiliadosApiLimiter);
// Resolve o código do afiliado no banco. Antes do express.static de propósito:
// /afiliados/api/* tem que bater aqui e não procurar arquivo em public/.
app.use('/afiliados', require('./src/routes/afiliados'));

// ── Painel self-service de afiliados PAGGINS (/afiliados-paggins) ──
// Mesmo portão e mesma chave, cookie separado (path diferente).
const AFL_PG_COOKIE = 'afl_pg_ok';
const afiliadosPagginsTemCookie = (req) => (req.headers.cookie || '').split(';')
    .some(c => c.trim() === `${AFL_PG_COOKIE}=${AFILIADOS_KEY}`);
function afiliadosPagginsGate(req, res, next) {
    const provided = (req.query.k || '').toString();
    const hasCookie = afiliadosPagginsTemCookie(req);
    if (provided) {
        if (provided === AFILIADOS_KEY) {
            res.setHeader('Set-Cookie',
                `${AFL_PG_COOKIE}=${AFILIADOS_KEY}; Path=/afiliados-paggins; Max-Age=2592000; HttpOnly; SameSite=Lax; Secure`);
            const resto = new URLSearchParams();
            for (const [chave, valor] of Object.entries(req.query)) {
                if (chave !== 'k') resto.append(chave, String(valor));
            }
            const qs = resto.toString();
            return res.redirect(302, '/afiliados-paggins/' + (qs ? `?${qs}` : ''));
        }
    }
    if (hasCookie) return next();
    const wrong = provided && provided !== AFILIADOS_KEY;
    res.status(401).type('html').send(`<!DOCTYPE html>
<html lang="pt-BR"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow"><title>Acesso restrito — Paggins</title>
<style>
  body{margin:0;background:#0e1116;color:#e6edf3;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif;
    display:flex;min-height:100vh;align-items:center;justify-content:center}
  .box{width:320px;max-width:90vw;background:#161b22;border:1px solid #2a323d;border-radius:14px;padding:24px}
  h1{font-size:17px;margin:0 0 4px} p{color:#9aa7b4;font-size:13px;margin:0 0 18px}
  input{width:100%;box-sizing:border-box;background:#1c232d;border:1px solid #2a323d;color:#e6edf3;
    border-radius:10px;padding:12px 14px;font-size:16px;outline:none}
  input:focus{border-color:#3b82f6}
  button{width:100%;margin-top:12px;border:0;border-radius:10px;padding:12px;font-size:15px;font-weight:600;
    cursor:pointer;background:#3b82f6;color:#fff}
  .err{color:#fca5a5;font-size:13px;margin-top:10px;${wrong ? '' : 'display:none'}}
</style></head><body>
  <div class="box">
    <h1>Acesso restrito — Paggins</h1>
    <p>Digite a senha de acesso para gerar seu link de afiliado.</p>
    <input id="k" type="password" placeholder="Senha" autocomplete="off" autofocus>
    <button id="b">Entrar</button>
    <div class="err">Senha incorreta. Tente novamente.</div>
  </div>
  <script>
    function go(){var v=document.getElementById('k').value.trim();
      if(v) location.href='/afiliados-paggins/?k='+encodeURIComponent(v);}
    document.getElementById('b').addEventListener('click',go);
    document.getElementById('k').addEventListener('keydown',function(e){if(e.key==='Enter')go();});
  </script>
</body></html>`);
}
app.use('/afiliados-paggins', require('./src/middleware').criaAfiliadosGateLimiter(afiliadosPagginsTemCookie));
app.use('/afiliados-paggins', afiliadosPagginsGate);
app.use('/afiliados-paggins/api', require('./src/middleware').afiliadosApiLimiter);
app.use('/afiliados-paggins', require('./src/routes/afiliados'));

// Tarja "confira seu e-mail" no topo de toda página de upsell (todos os funis),
// injetada num único ponto antes de servir os HTML estáticos. Depois do
// compression() (linha ~95) de propósito: captura o HTML cru e deixa o
// compression comprimir já com a tarja. Kill switch: UPSELL_INBOX_BAR=0.
const { upsellInboxBar } = require('./src/middleware/upsell-inbox-bar');
app.use(upsellInboxBar);

// Domínio de gestor de tráfego: mesmo funil, checkout do gestor (troca de
// código de plano na entrega). Mesmo requisito de posição do upsellInboxBar.
const { gestorCheckout } = require('./src/middleware/gestor-checkout');
app.use(gestorCheckout);

// Anti-headless (blindagem #2): injeta o cloak-fp.js nas páginas de oferta pra
// pegar scanner que renderiza JS e passa pelos filtros de header/IP. Modo vem de
// CLOAKING_FP_MODE (shadow por padrão = só mede). Depois do compression, antes
// dos statics. Kill switch: CLOAKING_FP_INJECT=false.
const { cloakFpInject } = require('./src/middleware/cloak-fp-inject');
app.use(cloakFpInject);

// Painel AO VIVO (/ao-vivo): injeta o beacon de presença (zspy-live.js) em toda
// página de funil, de todos os domínios. Mesmo padrão/posição do cloakFpInject.
// Kill switch: LIVE_PRESENCE_INJECT=false.
const { liveInject } = require('./src/middleware/live-inject');
app.use(liveInject);

// Pixel do domínio próprio do afiliado nos funis Next exportados (/csc e /dfc),
// que são servidos mais abaixo pelos mounts próprios e não passam pelo
// gestorCheckout. Sem pixel cadastrado no domínio, não altera nada.
const { pixelDoDominio } = require('./src/middleware/pixel-do-dominio');

// Admin panel served from backend/public/
app.use(express.static('public'));

// Funnels served from perfectpay/ (repo root)
const funnelPath = path.join(__dirname, '..', 'perfectpay');
// HTML não pode ser cacheado: se o browser guarda a cópia velha, a tela nova
// (login escuro, remoções de texto) só aparece depois de esvaziar o cache.
const staticOpts = {
    index: 'index.html',
    extensions: ['html'],
    setHeaders: (res, filePath) => {
        if (/\.html?$/i.test(filePath)) {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        }
    }
};

// Política de privacidade — precisa vir ANTES de qualquer static/catch-all, senão
// o FamilyGuard responde no lugar dela (era o que acontecia: /privacy devolvia
// 200 com o SPA da white page em qualquer caminho inventado).
//
// Não é página de vitrine, é requisito de entrega: Gmail e Yahoo exigem de quem
// manda volume um link de privacidade que funcione, e o nosso apontava pro
// `xaimonitor.com/privacy`, que dá 404 num domínio listado na Spamhaus. Link morto
// em domínio listado, dentro de 200 mil e-mails/mês.
app.get(['/privacy', '/privacy/', '/privacy.html', '/politica-de-privacidade', '/politica-de-privacidad'],
    (_req, res) => {
        res.set('Cache-Control', 'public, max-age=3600');
        res.sendFile(path.join(__dirname, 'public', 'legal', 'privacy.html'));
    });
app.use('/ingles', express.static(path.join(funnelPath, 'ingles'), staticOpts));
app.use('/espanhol', express.static(path.join(funnelPath, 'espanhol'), staticOpts));
app.use('/portugues', express.static(path.join(funnelPath, 'portugues'), staticOpts));
app.use('/frances', express.static(path.join(funnelPath, 'frances'), staticOpts));
app.use('/italiano', express.static(path.join(funnelPath, 'italiano'), staticOpts));
app.use('/alemao', express.static(path.join(funnelPath, 'alemao'), staticOpts));
app.use('/en', express.static(path.join(funnelPath, 'ingles'), staticOpts));
app.use('/es', express.static(path.join(funnelPath, 'espanhol'), staticOpts));
app.use('/pt', express.static(path.join(funnelPath, 'portugues'), staticOpts));
app.use('/fr', express.static(path.join(funnelPath, 'frances'), staticOpts));
app.use('/it', express.static(path.join(funnelPath, 'italiano'), staticOpts));
app.use('/de', express.static(path.join(funnelPath, 'alemao'), staticOpts));
app.use('/mtz-en', express.static(path.join(funnelPath, 'mtz-en'), staticOpts));
app.use('/mtz-es', express.static(path.join(funnelPath, 'mtz-es'), staticOpts));
// Fidelo — funil de marca limpa (estilo safeheal), servido em domínio novo/limpo.
app.use('/fidelo', express.static(path.join(funnelPath, 'fidelo'), staticOpts));

// ═══════════════════════════════════════════════════════════════════════════
// tryfidelo.pro — Funis com slugs organizadas
// ═══════════════════════════════════════════════════════════════════════════
// Estrutura limpa para evitar rejeições de criativos Meta:
//   /whatsapp/{lang}/  → Funil WhatsApp Spy (versão light)
//   /instagram/{lang}/ → Funil Instagram Spy
//   /                   → Fidelo (parceiro)
//
// Usa os mesmos arquivos dos funis existentes, só muda a rota.
// Registradas ANTES das rotas gerais para ter prioridade no tryfidelo.pro.
// ═══════════════════════════════════════════════════════════════════════════

// WhatsApp Spy — monta a pasta do idioma INTEIRA, espelhando a árvore original.
//
// As páginas do funil pedem asset por caminho RELATIVO, então a PROFUNDIDADE da
// URL faz parte do contrato:
//   light/phone.html    → `../js/x`      e `../../shared/js/x`
//   upsell/up1/index    → `../../js/x`   e `../polyfills.js`
// Montar `light/` direto em `/whatsapp/{lang}/` encurtava a URL em um nível, e
// `../js/x` caía em `/whatsapp/js/x`: 404 em nove scripts, entre eles
// `funnel-config.js`. As telas renderizavam (o HTML é servido), mas os botões de
// submit ficavam sem config e sem tracking — o funil travava na primeira etapa.
//
// Com a pasta do idioma montada, `/whatsapp/en/light/phone.html` tem a mesma
// profundidade de `/ingles/light/phone.html` e todo relativo resolve por
// construção, sem editar os 100+ arquivos do funil.
const WHATSAPP_LANG_MAP = {
    en: 'ingles',
    es: 'espanhol',
    pt: 'portugues',
    fr: 'frances',
    de: 'alemao',
    it: 'italiano'
};
Object.entries(WHATSAPP_LANG_MAP).forEach(([lang, folder]) => {
    // URL curta para o criativo. Precisa vir ANTES do static: a pasta do idioma
    // tem index.html próprio que manda pro phone.html NÃO-light, e a versão
    // light é a que está atualizada (GENDER_FIRST_V2). Preserva a query inteira
    // (UTMs, fbclid, token de cloaking).
    // URL curta responde 200 com a própria phone.html. O 302 antigo para /light/
    // e o replace do index viravam dois saltos — o Meta conta isso como
    // redirecionamento. O <base> mantém os assets relativos na pasta light/.
    app.get([`/whatsapp/${lang}`, `/whatsapp/${lang}/`], (req, res) => {
        try {
            const file = path.join(funnelPath, folder, 'light', 'phone.html');
            let html = fs.readFileSync(file, 'utf8');
            const base = `/whatsapp/${lang}/light/`;
            if (!/<base\s/i.test(html)) html = html.replace('<head>', `<head>\n    <base href="${base}">`);
            res.set('Cache-Control', 'no-cache');
            res.type('html').send(html);
        } catch (e) {
            res.redirect(302, `/whatsapp/${lang}/light/phone.html`);
        }
    });
    app.use(`/whatsapp/${lang}`, express.static(path.join(funnelPath, folder), staticOpts));
});
// `../../shared/` visto de `/whatsapp/{lang}/light/` cai em `/whatsapp/shared/`
// — um nível a mais que no domínio antigo, onde caía no `/shared` global.
app.use('/whatsapp/shared', express.static(path.join(funnelPath, 'shared'), staticOpts));
// ── CONTINGÊNCIA WHATSAPP (anti-blocklist, mesma lógica do Instagram) ──
// Qualquer código serve o mesmo funil EN/ES. Herda pixel 1419 + checkout 2027
// (gestor /whatsapp) + cloaker (prefixo /whatsapp).
// Shared assets para wildcard: ../../shared/ visto de /whatsapp/u/<code>/light/
// resolve para /whatsapp/u/shared/ (não /whatsapp/shared/). Precisa existir
// ANTES de /:code para não casar com code='shared' e buscar no dir errado.
app.use('/whatsapp/u/shared',  express.static(path.join(funnelPath, 'shared'), staticOpts));
app.use('/whatsapp/ue/shared', express.static(path.join(funnelPath, 'shared'), staticOpts));
const WA_CONTINGENCY = { u: 'ingles', ue: 'espanhol' };
Object.entries(WA_CONTINGENCY).forEach(([prefix, folder]) => {
    app.get([`/whatsapp/${prefix}/:code`, `/whatsapp/${prefix}/:code/`], (req, res) => {
        try {
            const file = path.join(funnelPath, folder, 'light', 'phone.html');
            let html = fs.readFileSync(file, 'utf8');
            const base = `/whatsapp/${prefix}/${req.params.code}/light/`;
            if (!/<base\s/i.test(html)) html = html.replace('<head>', `<head>\n    <base href="${base}">`);
            res.set('Cache-Control', 'no-cache');
            res.type('html').send(html);
        } catch (e) {
            res.redirect(302, `/whatsapp/${prefix}/${req.params.code}/light/phone.html`);
        }
    });
    app.use(`/whatsapp/${prefix}/:code`, express.static(path.join(funnelPath, folder), staticOpts));
});

// ════════════════════════════════════════════════════════════════════════
// DOMÍNIOS DE FUNIL DIRETO (1 domínio por funil/idioma, servido na RAIZ, sem slug)
// Ex.: kidshield.online → funil Instagram EN em "/". Mesma API/CAPI/pixel do
// /instagram/en (mesmo backend): só muda o host e o funil nasce na raiz.
// A navegação do funil é relativa (analyzing.html, cta.html…) e o CAPI manda
// event_source_url NEUTRO, então nada mais precisa mudar.
// Config via env DIRECT_FUNNEL_DOMAINS="host=dir,host2=dir2" (dir relativo a
// backend/public). O default já inclui kidshield.online=insta-stalker/en e
// guardnest.online=perfectpay/ingles (WhatsApp EN).
//
// Funil de WHATSAPP (pasta em perfectpay/, fora de backend/public): dir com o
// prefixo "perfectpay/" resolve a partir da raiz do repo (perfectpay/ingles,
// perfectpay/espanhol…). A entrada é light/phone.html, igual ao /whatsapp/{lang}:
// "/" responde 200 com a própria phone.html + <base href="/light/"> (sem
// redirect — a Meta conta salto), e os relativos (../js, ../css, ../../shared)
// caem em /js, /css, /shared — servidos por este static ou pelo /shared global.
// O JS do funil detecta idioma/canal pela URL e, sem slug, cai em whatsapp-en.
// ════════════════════════════════════════════════════════════════════════
const DIRECT_FUNNEL_DOMAINS = (() => {
    const raw = (process.env.DIRECT_FUNNEL_DOMAINS || 'kidshield.online=insta-stalker/en,guardnest.online=perfectpay/ingles').trim();
    const map = {};
    raw.split(',').map(s => s.trim()).filter(Boolean).forEach(pair => {
        const i = pair.indexOf('=');
        if (i < 0) return;
        const host = pair.slice(0, i).trim().toLowerCase().replace(/^www\./, '');
        const dir = pair.slice(i + 1).trim().replace(/^\/+|\/+$/g, '');
        if (host && dir) map[host] = dir;
    });
    return map;
})();
// Prefixos que NÃO são o funil — caem nos handlers normais (API, assets
// compartilhados, white, health, etc.). Sem barra final; casa exato ou "/pref/".
const DIRECT_FUNNEL_SKIP = [
    '/api', '/insta-stalker', '/instagram', '/whatsapp', '/shared',
    '/familyguard', '/cybershield', '/credits', '/snap', '/g', '/go',
    '/robots.txt', '/sitemap', '/healthz', '/.well-known', '/app-pt',
];

// In-app browser bridge: /go tira o comprador do WebView do Instagram/Facebook
// e abre o destino no navegador padrão (Safari/Chrome). Roda depois do cloaker.
// NÃO intercepta a raiz — o funil carrega normalmente no in-app browser.
// O escape acontece só no momento do CHECKOUT (CTA "Buy Now"), quando o
// comprador já está comprometido e o diálogo de escape faz sentido.
const inAppBridge = require('./src/routes/inapp-bridge');
app.get('/go', inAppBridge.handler);
// Raiz em disco do dir: "perfectpay/<pasta>" → <repo>/perfectpay/<pasta>;
// qualquer outro → backend/public/<dir>.
function directFunnelRoot(dir) {
    return dir.startsWith('perfectpay/')
        ? path.join(__dirname, '..', dir)
        : path.join(__dirname, 'public', dir);
}
const ZS_RESTORE_JS = "(function(){try{var u=new URL(location.href),z=u.searchParams.get('zs');if(!z)return;"
    + "z=z.replace(/-/g,'+').replace(/_/g,'/');while(z.length%4)z+='=';"
    + "var s=JSON.parse(decodeURIComponent(escape(atob(z))));"
    + "for(var k in s){if(Object.prototype.hasOwnProperty.call(s,k)&&typeof s[k]==='string')localStorage.setItem(k,s[k]);}"
    + "u.searchParams.delete('zs');history.replaceState(history.state,'',u.pathname+u.search+u.hash);}catch(e){}})();";
// Parâmetros da URL do mirror que acompanham o lead de etapa em etapa (os do
// próprio cloaker + atribuição). Os de página (phone, gender, username…) vêm do destino.
const MIRROR_KEEP_PARAM = /^(twr|utm_)|^(cwr|cname|domain|placement|adset|adname|site|ad_id|xid|fbclid|gclid|ttclid|atk|ref|src|aff|afiliado|afil)$/i;
// Referer de uma página servida via mirror (domínio liberado em front_domains e
// com o caminho da campanha) — é pra lá que a navegação do funil deve voltar.
function mirrorReferer(req) {
    let u;
    try { u = new URL(req.get('referer') || ''); } catch (e) { return null; }
    if (!/^https?:$/.test(u.protocol) || !u.pathname || u.pathname === '/') return null;
    const h = u.hostname.toLowerCase();
    const mirrors = appSettings.getList('front_domains');
    return (mirrors.includes(h) || mirrors.includes(h.replace(/^www\./, ''))) ? u : null;
}
const _directFunnelStatic = {};
const _directFunnelLight = {}; // dir → caminho da light/phone.html (ou null se não é funil Zap)
if (Object.keys(DIRECT_FUNNEL_DOMAINS).length) {
    console.log('🎯 Funis diretos por domínio:', JSON.stringify(DIRECT_FUNNEL_DOMAINS));
}
// Painel ao vivo: o funil/idioma de quem está em domínio direto é resolvido pelo
// host (o JS do funil detecta pelo path e, na raiz, erraria).
require('./src/lib/live-presence').setDirectDomains(DIRECT_FUNNEL_DOMAINS);
app.use((req, res, next) => {
    const host = (req.hostname || '').toLowerCase().replace(/^www\./, '');
    const dir = DIRECT_FUNNEL_DOMAINS[host];
    if (!dir) return next();
    const p = req.path || '/';
    if (DIRECT_FUNNEL_SKIP.some(s => p === s || p.startsWith(s + '/'))) return next();
    // Upsells: no-cache forçado. O JS usa acceptUrl/declineUrl que o Paggins
    // injeta na URL — se o navegador servir cache, o JS antigo ignora esses
    // params e a cadeia de upsell quebra (compra up1 mas não avança pro up2).
    if (p.includes('/upsell/') && (req.method === 'GET' || req.method === 'HEAD')) {
        res.set('Cache-Control', 'no-store, no-cache, must-revalidate');
        res.set('Pragma', 'no-cache');
    }
    const root = directFunnelRoot(dir);
    if (!(dir in _directFunnelLight)) {
        const light = path.join(root, 'light', 'phone.html');
        _directFunnelLight[dir] = fs.existsSync(light) ? light : null;
    }
    const isGet = req.method === 'GET' || req.method === 'HEAD';
    const isZap = !!_directFunnelLight[dir];
    const pageDir = isZap ? path.join(root, 'light') : root;

    // Mirror de cloaker (TWR): ele espelha UMA URL (a raiz deste domínio) e repassa
    // a query. Cada etapa do funil vira "<mirror>/<campanha>/?pg=<página>", e a
    // navegação que escapar pra cá (o <base> do mirror aponta pra este host) volta
    // pro mirror — o domínio da oferta nunca aparece na barra.
    const navPage = /^\/(?:light\/)?([a-z0-9-]+)\.html$/i.exec(p);
    if (isGet && navPage
        && (req.get('sec-fetch-mode') || 'navigate') === 'navigate'
        && (req.get('sec-fetch-dest') || 'document') === 'document') {
        const m = mirrorReferer(req);
        if (m && fs.existsSync(path.join(pageDir, navPage[1] + '.html'))) {
            const q = new URLSearchParams();
            m.searchParams.forEach((v, k) => { if (MIRROR_KEEP_PARAM.test(k)) q.set(k, v); });
            Object.entries(req.query || {}).forEach(([k, v]) => {
                if (k !== 'zs' && k !== 'pg' && typeof v === 'string') q.set(k, v);
            });
            q.set('pg', navPage[1]);
            res.set('Cache-Control', 'no-store');
            // UTMify lê o pipe cru (nome|id): desfaz o %7C do URLSearchParams.
            return res.redirect(302, m.origin + m.pathname + '?' + q.toString().replace(/%7C/gi, '|'));
        }
    }

    // Funil Zap: a raiz é a phone.html LIGHT (o index.html da pasta manda pro
    // phone.html não-light, desatualizado). Mesmo truque do /whatsapp/{lang}.
    // Páginas da raiz com versão light (/conversas.html, /account.html, /cta-unified.html…)
    // também servem a light: mirrors de cloaker (TWR) injetam <base href="https://host/">
    // antes da nossa, e aí a navegação relativa cairia nas páginas antigas da raiz.
    const isRoot = p === '/' || p === '/index.html';
    const pg = isRoot && typeof (req.query || {}).pg === 'string' && /^[a-z0-9-]+$/i.test(req.query.pg) ? req.query.pg : null;
    const viaMirror = !!(req.query && (req.query.pg || req.query.twrclid || req.query.twr_test));
    let pageFile = null;
    let pageName = '';
    if (pg && fs.existsSync(path.join(pageDir, pg + '.html'))) {
        pageFile = path.join(pageDir, pg + '.html');
        pageName = pg + '.html';
    } else if (isRoot && isZap) {
        pageFile = _directFunnelLight[dir];
        pageName = 'phone.html';
    } else if (isRoot && viaMirror && fs.existsSync(path.join(root, 'index.html'))) {
        pageFile = path.join(root, 'index.html');
    } else if (isZap && navPage && fs.existsSync(path.join(root, 'light', navPage[1] + '.html'))) {
        pageFile = path.join(root, 'light', navPage[1] + '.html');
        pageName = navPage[1] + '.html';
    }
    if (pageFile && isGet) {
        try {
            let html = fs.readFileSync(pageFile, 'utf8');
            const inject = (tag) => { html = html.replace(/<head[^>]*>/i, (h) => h + '\n    ' + tag); };
            if (isZap && !/<base\s/i.test(html)) inject('<base href="/light/">');
            // zs= traz o estado do lead quando ele chega vindo de um mirror (outro
            // domínio, localStorage vazio). Precisa rodar antes de qualquer script.
            if (req.query && req.query.zs) inject('<script>' + ZS_RESTORE_JS + '</script>');
            if (viaMirror) {
                // Sob mirror o pathname é o da campanha (/<hash>/): os scripts que
                // detectam etapa/idioma/canal/tema pelo caminho leem __ZS_VPATH.
                // O referrer completo deixa a navegação seguinte voltar pro mirror.
                const vpath = '/' + dir.replace(/^perfectpay\//, '') + (isZap ? '/light/' : '/') + pageName;
                inject('<meta name="referrer" content="unsafe-url"><script>window.__ZS_VPATH=' + JSON.stringify(vpath) + ';</script>');
            }
            res.set('Cache-Control', 'no-cache');
            return res.type('html').send(html);
        } catch (e) {
            if (isZap) return res.redirect(302, '/light/' + (pageName || 'phone.html'));
        }
    }
    if (!_directFunnelStatic[dir]) {
        _directFunnelStatic[dir] = express.static(root, staticOpts);
    }
    // express.static chama next() se o arquivo não existir → cai nos handlers normais.
    return _directFunnelStatic[dir](req, res, next);
});

// Instagram Spy
const instaStalkerPath_forTryfidelo = path.join(__dirname, 'public', 'insta-stalker');
const INSTAGRAM_LANGS = ['en', 'es', 'pt', 'fr', 'de', 'it'];
INSTAGRAM_LANGS.forEach(lang => {
    app.use(`/instagram/${lang}`, express.static(path.join(instaStalkerPath_forTryfidelo, lang), staticOpts));
});
// Slug EN alternativa: o Meta bloqueou a STRING exata /instagram/en (#1404102) —
// mesma política de blocklist por URL que levou à /report-en e /vw/:code. Serve
// a MESMA pasta `en`, então herda o funil, o pixel (1419 via gestor /instagram) e
// o checkout 2027 (rota do gestor casa por startsWith /instagram), e nasce
// cloakada + estrita como qualquer /instagram/*. Aponte os anúncios de EN para
// /instagram/us. A /instagram/en segue ativa (afiliados/legado não quebram).
app.use('/instagram/us', express.static(path.join(instaStalkerPath_forTryfidelo, 'en'), staticOpts));
// ── CONTINGÊNCIA DE SLUG (anti-blocklist do Meta) ──
// O Meta bloqueia a STRING EXATA da URL. Se 10 campanhas usam a MESMA URL, um
// bloqueio derruba todas. Aqui cada campanha/anúncio usa um CÓDIGO próprio e a
// URL vira única: /instagram/u/<codigo> (EN) e /instagram/ue/<codigo> (ES).
// Qualquer código serve a mesma pasta do idioma, então criar/trocar link é
// INSTANTÂNEO (zero deploy): quando um é marcado, só aquela campanha migra de
// código; as outras seguem no ar. Herdam pixel 1419 + checkout 2027 (rota do
// gestor casa por startsWith /instagram) e cloaker estrito (prefixo /instagram).
app.use('/instagram/u/:code', express.static(path.join(instaStalkerPath_forTryfidelo, 'en'), staticOpts));
app.use('/instagram/ue/:code', express.static(path.join(instaStalkerPath_forTryfidelo, 'es'), staticOpts));
// Instagram shared assets (face-api, etc.) — precisa estar acessível
app.use('/instagram/shared', express.static(path.join(instaStalkerPath_forTryfidelo, 'shared'), {
    ...staticOpts,
    maxAge: '7d'
}));
// FamilyGuard — produto de controle parental (oferta própria, com consentimento).
// Usado como WHITE PAGE ÚNICA para todos os idiomas (servido inline pelo cloaker).
// Também acessível diretamente em /familyguard/ para visitantes normais.
app.use('/familyguard', express.static(path.join(funnelPath, 'familyguard'), staticOpts));
// Blog CyberShield (white page / cloaking). Cada idioma tem a sua árvore
// estática completa dentro de /cybershield/ (en, es, fr, it, de e a raiz pt).
// Serve igual em todos os domínios (tryfidelo, oakandtruth, zapstalker): é o
// mesmo backend. O idioma é escolhido pelo cloaker (cookie do seletor -> IP).
//
// Handler de HTML: injeta SEO (canonical/hreflang/OG/JSON-LD) com o HOST real e
// manda revalidar (sem servir versão velha de cache de borda). Assets (css/js/
// imagens) caem no express.static logo abaixo, com cache longo.
const csBlogRoot = path.join(funnelPath, 'cybershield');
app.get(/^\/cybershield(\/.*)?$/, (req, res, next) => {
    try {
        let rel = decodeURIComponent((req.path || '').replace(/^\/cybershield\/?/, ''));
        if (rel.includes('..') || rel.includes('\0')) return res.status(400).end();
        if (rel === '' || rel.endsWith('/')) rel += 'index.html';
        let file = path.join(csBlogRoot, rel);
        // extensão .html implícita (ex.: /cybershield/en/whatsapp)
        if (!path.extname(file)) {
            if (fs.existsSync(file + '.html')) file += '.html';
            else if (fs.existsSync(path.join(file, 'index.html'))) file = path.join(file, 'index.html');
        }
        if (!file.startsWith(csBlogRoot)) return res.status(400).end();
        if (!file.toLowerCase().endsWith('.html') || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
            return next(); // assets e 404 vão para o static
        }
        let html = fs.readFileSync(file, 'utf8');
        const lang = csSeo.langFromPath(req.path);
        html = csSeo.injectCsSeo(html, { host: req.headers.host, pathname: req.path, lang });
        res.set('Content-Type', 'text/html; charset=utf-8');
        res.set('Cache-Control', 'public, max-age=0, must-revalidate');
        res.set('Vary', 'Cookie');
        return res.send(html);
    } catch (e) {
        return next();
    }
});
app.use('/cybershield', express.static(path.join(funnelPath, 'cybershield'), {
    index: 'index.html',
    extensions: ['html'],
    setHeaders: (res, filePath) => {
        if (filePath.toLowerCase().endsWith('.html')) {
            res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
        } else {
            res.setHeader('Cache-Control', 'public, max-age=604800');
        }
    }
}));
app.use('/whatsapp-profile-photos-women', express.static(path.join(funnelPath, 'whatsapp-profile-photos-women'), { maxAge: '7d' }));
// Shared design system (CSS/fonts/components) reused by every funnel
app.use('/shared', express.static(path.join(funnelPath, 'shared'), { maxAge: '7d' }));

// Insta Stalker funnels (served from backend/public/insta-stalker/)
const instaStalkerPath = path.join(__dirname, 'public', 'insta-stalker');
app.use('/insta-es', express.static(path.join(instaStalkerPath, 'es'), staticOpts));
app.use('/insta-en', express.static(path.join(instaStalkerPath, 'en'), staticOpts));
app.use('/insta-fr', express.static(path.join(instaStalkerPath, 'fr'), staticOpts));
app.use('/insta-pt', express.static(path.join(instaStalkerPath, 'pt'), staticOpts));
app.use('/insta-it', express.static(path.join(instaStalkerPath, 'it'), staticOpts));
app.use('/insta-de', express.static(path.join(instaStalkerPath, 'de'), staticOpts));
// Post-credit upsell chain (cu1–cu7). Same page machine as Insta upsells,
// different slug/name/offer — PerfectPay credit checkouts must point here,
// NOT to /insta-*/upsell/up1.
const creditsUpsellPath = path.join(__dirname, 'public', 'credits');
// Unified, self-detecting chain: /credits/upsell/cu1..cu7 (one URL for all
// languages; resolves language per request and serves the right translation).
// Must be registered BEFORE the per-language static mounts below.
app.use(require('./src/routes/credits-upsell'));
app.use('/credits-en', express.static(path.join(creditsUpsellPath, 'en'), staticOpts));
app.use('/credits-es', express.static(path.join(creditsUpsellPath, 'es'), staticOpts));
app.use('/credits-pt', express.static(path.join(creditsUpsellPath, 'pt'), staticOpts));
app.use('/credits-fr', express.static(path.join(creditsUpsellPath, 'fr'), staticOpts));
app.use('/credits-it', express.static(path.join(creditsUpsellPath, 'it'), staticOpts));
app.use('/credits-de', express.static(path.join(creditsUpsellPath, 'de'), staticOpts));
// Slug alternativa (limpa) para o funil de Instagram INGLÊS: o Facebook
// bloqueou a URL /insta-en (erro #1885260). Serve exatamente a mesma pasta `en`.
// Aponte os anúncios de EN para /report-en. (A /insta-en segue ativa.)
app.use('/report-en', express.static(path.join(instaStalkerPath, 'en'), staticOpts));
// ── Caminho POR AFILIADO (funil de Instagram inglês) ──
// O Meta mantém blocklist de STRING EXATA de URL, não de domínio nem de slug:
// go.zappdetect.com/report-en/?ref=PPA25JP6 foi bloqueada enquanto
// go.zappdetect.com/report-en/ (sem ref) passa liso. Como o `ref` do afiliado é
// imutável e trocar a slug compartilhada quebraria as campanhas ativas dos
// outros afiliados, cada afiliado ganha um código próprio:
//   go.zappdetect.com/vw/<codigo>/?ref=<REF-DELE>
// Isso gera uma string ÚNICA por afiliado: quando a URL de um é marcada, só ele
// migra de código — os outros e a /report-en seguem intactos. Qualquer código
// serve o mesmo funil, então adicionar afiliado NÃO exige deploy.
app.use('/vw/:code', express.static(path.join(instaStalkerPath, 'en'), staticOpts));
// Mesmo esquema por AFILIADO para os demais idiomas do Instagram. /vw (sem
// sufixo) segue = inglês (links já distribuídos não quebram); cada idioma tem
// seu próprio prefixo isolado. Qualquer código depois da barra serve a pasta do
// idioma, então adicionar afiliado nunca exige deploy.
app.use('/vw-es/:code', express.static(path.join(instaStalkerPath, 'es'), staticOpts));
app.use('/vw-fr/:code', express.static(path.join(instaStalkerPath, 'fr'), staticOpts));
app.use('/vw-pt/:code', express.static(path.join(instaStalkerPath, 'pt'), staticOpts));
app.use('/vw-it/:code', express.static(path.join(instaStalkerPath, 'it'), staticOpts));
app.use('/vw-de/:code', express.static(path.join(instaStalkerPath, 'de'), staticOpts));
// Face-api.js model proxy (in-memory cached)
app.use('/insta-stalker/shared/models', faceModelsRoutes);
// Shared assets (face-api models, gender detector module)
app.use('/insta-stalker/shared', express.static(path.join(instaStalkerPath, 'shared'), {
    ...staticOpts,
    maxAge: '7d',  // Aggressive caching for ML models (~620KB)
    immutable: true
}));

// Post-purchase app: the old simulated /app-pt/ SPA has been RETIRED in
// favour of the full ZappDetect console (zapspy-app, real OSINT + AI +
// credits). Redirect any lingering /app-pt links to the console's register
// screen, preserving prefill query params (e / fullName / etc.).
const POST_PURCHASE_APP_URL = process.env.POST_PURCHASE_APP_URL || 'https://stalker.xaimonitor.com';
app.get(['/app-pt', '/app-pt/*'], (req, res) => {
    const qs = req.originalUrl.includes('?') ? '?' + req.originalUrl.split('?')[1] : '';
    res.redirect(302, `${POST_PURCHASE_APP_URL}/register${qs}`);
});

// Snap Stalker funnel (Snapchat / "Snap Detect") — backend/public/snap-stalker/
const snapStalkerPath = path.join(__dirname, 'public', 'snap-stalker');
app.use('/snap-en', express.static(path.join(snapStalkerPath, 'en'), staticOpts));
app.use('/snap-stalker/shared', express.static(path.join(snapStalkerPath, 'shared'), {
    ...staticOpts,
    maxAge: '7d'
}));

// Tinder Spy funnel ("Tinder Detect") — backend/public/tinder-spy/
const tinderSpyPath = path.join(__dirname, 'public', 'tinder-spy');
app.use('/tinder-en', express.static(path.join(tinderSpyPath, 'en'), staticOpts));
app.use('/tinder-spy/shared', express.static(path.join(tinderSpyPath, 'shared'), {
    ...staticOpts,
    maxAge: '7d'
}));

// ═══════════════════════════════════════════════════════════════════════════
// /aff — réplica de TODOS os funis e upsells sob um prefixo único
// ═══════════════════════════════════════════════════════════════════════════
//   /aff/{canal}/{idioma}/...   (canal: whatsapp, insta-stalker, tinder-spy,
//                                snap-stalker, credits)   /aff/shared/... /aff/js/...
//
// A árvore é cópia física (gerada por backend/_scripts/replica-aff.js), não um
// mount nas pastas originais. O motivo é a profundidade: as páginas navegam e
// pedem asset por caminho RELATIVO (`phone.html`, `../imagens`, `../../shared`),
// então o arquivo precisa estar na mesma profundidade de diretório da origem.
// Com dois segmentos de prefixo, `../../shared` do arquivo em
// `/aff/whatsapp/<idioma>/light/` cai em `/aff/shared/` — exatamente como cai em
// `/shared` hoje.
//
// Os nomes de canal são os slugs que o próprio JS do funil procura
// (`/insta-stalker`, `/tinder-spy`, `/snap-stalker`), e `live-presence` já tem
// `/insta-stalker/<lang>` na lista de prefixos de rota.
//
// Registrado depois dos middlewares que leem o caminho original e antes de
// qualquer captura. Assets compartilhados com cache longo, HTML sempre fresco.
const affPath = path.join(__dirname, 'public', 'aff');
if (fs.existsSync(affPath)) {
    const AFF_CANAIS = {
        whatsapp: ['en', 'es', 'pt', 'fr', 'it', 'de', 'es-iso', 'pt-iso'],
        'insta-stalker': ['en', 'es', 'pt', 'fr', 'it', 'de', 'es-iso', 'pt-iso'],
        'tinder-spy': ['en'],
        'snap-stalker': ['en'],
        credits: ['en', 'es', 'pt', 'fr', 'it', 'de'],
    };
    for (const [canal, langs] of Object.entries(AFF_CANAIS)) {
        for (const lang of langs) {
            const dir = path.join(affPath, canal, lang);
            if (fs.existsSync(dir)) app.use(`/aff/${canal}/${lang}`, express.static(dir, staticOpts));
        }
    }
    app.use('/aff/shared', express.static(path.join(affPath, 'shared'), { maxAge: '7d' }));
    app.use('/aff/js', express.static(path.join(affPath, 'js'), { maxAge: '7d' }));
    app.use('/aff/whatsapp-profile-photos-women',
        express.static(path.join(affPath, 'whatsapp-profile-photos-women'), { maxAge: '7d' }));

    // Fallback de assets por canal. Os JS do funil montam URL de imagem por
    // string (`img.src = '../../imagens/x.jpg'`), que o navegador resolve contra
    // a URL da PÁGINA, não do script — então `../../` escapa da pasta do idioma
    // e cai em `/aff/<canal>/imagens`. Na origem isso era coberto pelo fallback
    // por Referer (FUNNEL_LOCAL_ASSET_RE, logo abaixo); aqui o equivalente é
    // servir essas pastas a partir do idioma padrão do canal.
    for (const canal of Object.keys(AFF_CANAIS)) {
        for (const pasta of ['imagens', 'images', 'js', 'css', 'fonts', 'svg', 'models']) {
            const dir = path.join(affPath, canal, 'en', pasta);
            if (fs.existsSync(dir)) app.use(`/aff/${canal}/${pasta}`, express.static(dir, { maxAge: '7d' }));
        }
    }
}

// ── Funil Vireon (dfc) ────────────────────────────────────────────────
// App Next.js exportado como HTML estático (build em dfc/, saída em
// dfc/out) e servido como qualquer outro funil do repo. O idioma (EN/PT/ES)
// é escolhido no cliente, então a URL é única. Os `_next/*` são hasheados e
// ficam imutáveis; o HTML é sempre fresco.
//
// Rotas com id criado em runtime (convites, itens novos de conteúdo) não existem
// no build: o export emite o sentinela `_` no lugar do id e o componente lê o id
// real do pathname. O fallback abaixo só entra quando o arquivo pedido não
// existe, trocando o último segmento (e o penúltimo, quando é de tipo) pelo `_`.
const dfcPath = path.join(__dirname, '..', 'dfc', 'out');
if (fs.existsSync(dfcPath)) {
    app.use('/dfc/_next', express.static(path.join(dfcPath, '_next'), {
        maxAge: '1y',
        immutable: true,
    }));
    // Pixel do domínio do afiliado (o build do /dfc não tem pixel hardcoded, mas
    // o componente MetaPixel injeta um — este middleware só age quando o HTML
    // ainda não tem `fbq('init')`).
    app.use('/dfc', pixelDoDominio(['/dfc']));
    app.use('/dfc', (req, res, next) => {
        if (req.method !== 'GET' && req.method !== 'HEAD') return next();
        if (path.extname(req.path)) return next(); // asset: deixa o static cuidar
        const segs = (req.path || '').split('/').filter(Boolean);
        if (!segs.length || segs.length > 6) return next();
        // Combinações de posições a trocar pelo `_`, da mais específica (só o
        // último id) para a mais genérica (todos os segmentos viram `_`).
        const combos = [];
        for (let mask = 1; mask < 1 << segs.length; mask++) {
            combos.push({ mask, size: mask.toString(2).split('1').length - 1 });
        }
        combos.sort((a, b) => a.size - b.size || b.mask - a.mask);
        for (const { mask } of combos) {
            const parts = segs.map((seg, i) => ((mask >> i) & 1 ? '_' : seg));
            const file = path.join(dfcPath, ...parts, 'index.html');
            if (fs.existsSync(file)) {
                res.setHeader('Cache-Control', 'no-cache');
                return res.sendFile(file);
            }
        }
        return next();
    });
    app.use('/dfc', express.static(dfcPath, staticOpts));
}

// ── Funil Cash Club (csc) ─────────────────────────────────────────────
// Next.js exportado como HTML estático (build em csc/, saída em
// csc/out), servido como qualquer outro funil do repo. As rotas de API
// viraram handlers Express em src/routes/csc.js; o cloaker (middleware.ts
// do projeto original) virou src/middleware/csc-cloak.js. Ambos ficam
// montados só sob /csc, sem interferir na pipeline do guard.
//
// Rotas com parâmetro criado em runtime (upsell por passo) não existem no build:
// o export emite o sentinela `_` no lugar do segmento e o componente lê o valor
// real do pathname. O fallback abaixo troca o último segmento pelo `_`.
const cscRoutes = require('./src/routes/csc');
const cscCloak = require('./src/middleware/csc-cloak');
const checkoutGatewayPublico = require('./src/routes/checkout-gateway-publico');
const checkoutCodigoRoutes = require('./src/routes/checkout-codigo');
const checkoutMapaRoutes = require('./src/routes/checkout-mapa');

// Código do afiliado resolvido para a plataforma do checkout de destino. O front
// manda o código e a plataforma do link (`destino`), e recebe o código que
// aquele checkout aceita — cru ou traduzido. `paggins` → `?aff=`, `PerfectPay`
// → `?ref=&src=`.
app.use(checkoutCodigoRoutes);

// Inventário só de leitura de qual checkout cada funil/produto usa (painel).
app.use(checkoutMapaRoutes);

// Resolução do gateway de checkout para os funis Next exportados: a página roda
// sob o próprio prefixo, então a API é servida ali também.
app.get('/csc/api/checkout/gateway', checkoutGatewayPublico.handler);
app.get('/dfc/api/checkout/gateway', checkoutGatewayPublico.handler);
app.get('/csc/api/checkout/codigo', (req, res, next) => {
    req.url = '/api/checkout/codigo' + (req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '');
    checkoutCodigoRoutes(req, res, next);
});
app.get('/dfc/api/checkout/codigo', (req, res, next) => {
    req.url = '/api/checkout/codigo' + (req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '');
    checkoutCodigoRoutes(req, res, next);
});

// Paggins precisa do corpo cru pra validar a assinatura HMAC — antes do json.
app.post('/csc/api/paggins/webhook', express.raw({ type: '*/*', limit: '256kb' }), cscRoutes.pagginsWebhook);
app.get('/csc/api/paggins/webhook', cscRoutes.pagginsInfo);

const cscApiJson = express.json({ limit: '16kb' });
app.post('/csc/api/lead', cscApiJson, cscRoutes.lead);
app.get('/csc/api/lead', cscRoutes.leadStats);
app.get('/csc/api/lead/list', cscRoutes.leadList);
app.post('/csc/api/capi', cscApiJson, cscRoutes.capi);
app.post('/csc/api/cloak/log', cscApiJson, cscRoutes.cloakLog);
app.post('/csc/api/cloak/fp', cscApiJson, cscRoutes.cloakFp);
app.get('/csc/api/cloak/stats', cscRoutes.cloakStats);
app.post('/csc/api/cloak/reset', cscRoutes.cloakReset);
app.post('/csc/api/tts', cscApiJson, cscRoutes.tts);

const cscPath = path.join(__dirname, '..', 'csc', 'out');
if (fs.existsSync(cscPath)) {
    app.use('/csc/_next', express.static(path.join(cscPath, '_next'), {
        maxAge: '1y',
        immutable: true,
    }));
    app.use('/csc', cscCloak);
    // Pixel do domínio do afiliado, caindo no FB_PIXEL_ID (padrão do funil) quando
    // o domínio não tem um. O build do /csc não traz pixel nenhum, então aqui é
    // onde ele entra: antes do static, depois do cloak.
    app.use('/csc', pixelDoDominio(['/csc'], 'FB_PIXEL_ID'));
    app.use('/csc', (req, res, next) => {
        if (req.method !== 'GET' && req.method !== 'HEAD') return next();
        if (path.extname(req.path)) return next(); // asset: deixa o static cuidar
        // Rewrite da white page: a própria URL já foi trocada, não reinterpreta.
        if (req._cloakWhite) { req._cloakWhite = false; return next(); }
        const segs = (req.path || '').split('/').filter(Boolean);
        if (!segs.length || segs.length > 4) return next();
        const combos = [];
        for (let mask = 1; mask < 1 << segs.length; mask++) {
            combos.push({ mask, size: mask.toString(2).split('1').length - 1 });
        }
        combos.sort((a, b) => a.size - b.size || b.mask - a.mask);
        for (const { mask } of combos) {
            const parts = segs.map((seg, i) => ((mask >> i) & 1 ? '_' : seg));
            const file = path.join(cscPath, ...parts, 'index.html');
            if (fs.existsSync(file)) {
                res.setHeader('Cache-Control', 'no-cache');
                return res.sendFile(file);
            }
        }
        return next();
    });
    app.use('/csc', express.static(cscPath, staticOpts));
    // 404 do próprio funil: rotas que o export não gerou (ex.: /learn/about) caem
    // no 404.html do build em vez do handler genérico do guard, preservando marca.
    app.use('/csc', (req, res, next) => {
        if (req.method !== 'GET' && req.method !== 'HEAD') return next();
        const notFound = path.join(cscPath, '404.html');
        if (!fs.existsSync(notFound)) return next();
        res.status(404).setHeader('Cache-Control', 'no-cache');
        return res.sendFile(notFound);
    });
}

// Funnel-local assets (imagens/js/css) referenced by ROOT funnel pages via
// "../imagens", "../js", "../css" resolve to "/imagens", "/js", "/css" — paths
// that aren't mounted globally. On domains without a funnel keyword (e.g.
// go.zappdetect.com) these would 404, breaking CTA media and page styles.
// Map them back to the originating funnel using the Referer header.
const FUNNEL_LOCAL_ASSET_RE = /^\/(?:imagens|js|css)\//;
const REFERER_LOCALE_MAP = { en: 'ingles', es: 'espanhol', pt: 'portugues', fr: 'frances', it: 'italiano', de: 'alemao' };
app.use((req, res, next) => {
    if (!FUNNEL_LOCAL_ASSET_RE.test(req.path)) return next();
    let funnelDir = 'ingles'; // default keeps prior behaviour for keyword hosts
    const m = (req.headers.referer || '').match(/\/(mtz-en|mtz-es|ingles|espanhol|portugues|frances|italiano|alemao|en|es|pt|fr|it|de)(?:\/|\?|#|$)/);
    if (m) funnelDir = REFERER_LOCALE_MAP[m[1]] || m[1];
    return express.static(path.join(funnelPath, funnelDir), { maxAge: '7d' })(req, res, next);
});

// Domain-based routing
app.use((req, res, next) => {
    const host = req.hostname || req.headers.host || '';
    if (host.includes('ingles') || host.includes('ingles.zappdetect')) {
        express.static(path.join(funnelPath, 'ingles'))(req, res, next);
    } else if (host.includes('espanhol') || host.includes('espanhol.zappdetect')) {
        express.static(path.join(funnelPath, 'espanhol'))(req, res, next);
    } else if (host.includes('portugues') || host.includes('portugues.zappdetect')) {
        express.static(path.join(funnelPath, 'portugues'))(req, res, next);
    } else if (host.includes('fidelo') || (process.env.FIDELO_DOMAIN && host.includes(process.env.FIDELO_DOMAIN)) || gestorDomains.isGestorHost(host)) {
        // Domínio limpo do Fidelo (e domínios de gestor) → raiz com a marca neutra
        express.static(path.join(funnelPath, 'fidelo'))(req, res, next);
    } else if (host.includes('perfect')) {
        express.static(path.join(funnelPath, 'ingles'))(req, res, next);
    } else {
        next();
    }
});

// ==================== MOUNT ROUTES ====================

// Admin rate limiter for all admin routes
app.use('/api/admin', adminLimiter);

// Webhook do Z-API (status de mensagens): público, validado por segredo no
// próprio handler. Montado ANTES do domainGuard (o Z-API posta de fora).
app.use('/api/zapi-hook', require('./src/routes/zapi-webhook'));

// Domain guard on frontend-facing API routes (protects paid API credits)
app.use('/api/whatsapp-check', domainGuard);
app.use('/api/avatar', domainGuard);
app.use('/api/leads', domainGuard);
app.use('/api/t', domainGuard);
app.use('/api/capi', domainGuard);
app.use('/api/zapi', domainGuard);

// Public routes (health, leads, tracking, CAPI, refunds)
app.use('/', publicRoutes);

// Upsell Rescue: estado do funil de upsell por vid (contorna a corrida do
// Paggins que manda o comprador pro thankyou antes do up2). Mesma origem.
app.use('/', require('./src/routes/upsell-rescue'));

// Email tracking routes (public - no auth, called from emails)
app.use('/', trackingRoutes);

// Postback webhooks (Monetizze + PerfectPay) — no domain guard (server-to-server)
app.use('/', postbackRoutes);

// Admin routes — protected by JWT auth
app.use('/', adminAuthRoutes);
app.use('/', adminLeadsRoutes);
app.use('/', adminStatsRoutes);
app.use('/', adminAbTestsRoutes);
app.use('/', adminRecoveryRoutes);
app.use('/', adminRefundsRoutes);
// CRM de suporte (slug /crm, login próprio por agente — sem acesso ao /admin)
app.use('/', supportCrmRoutes.router);
app.use('/', adminDebugRoutes);
app.use('/', adminACRoutes);
app.use('/', adminDispatchRoutes);
app.use('/', adminBlastRoutes);
app.use('/', adminResendBlastRoutes);
app.use('/', adminBlastV3Routes);
app.use('/', adminBlastV4Routes);
app.use('/', adminBlastInstaRoutes);
app.use('/', adminBlastInstaRecoveryRoutes);
app.use('/', adminBlastExtraRoutes);
app.use('/', adminBlastAppRoutes);
app.use('/', adminBlastAppFollowupRoutes);
app.use('/', adminNudgeCreditsRoutes);
app.use('/', adminFunnelIntelRoutes);
app.use('/', adminDailyMetricsRoutes);
app.use('/', adminLucroRealRoutes);
app.use('/', require('./src/routes/admin-sales-report'));
app.use('/', require('./src/routes/admin-slugs'));
app.use('/', require('./src/routes/admin-campaign-intel'));
// Jornada do lead: funil → checkout → venda → upsells → e-mails, costurado por
// visitor_id/email. Senha de gestor (/api/slug-auth).
app.use('/', require('./src/routes/admin-journey'));
app.get('/painel-jornada', (_req, res) => {
    res.set('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.set('Pragma', 'no-cache');
    res.sendFile(path.join(__dirname, 'public', 'painel-jornada.html'));
});
app.get('/contingencia-slug', (_req, res) => {
    res.set('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.set('Pragma', 'no-cache');
    res.sendFile(path.join(__dirname, 'public', 'contingencia-slug.html'));
});
// Painel de inteligência de campanha (caixa-preta + escala + mapa + copiloto).
// Mesma senha de gestor do painel de slug (/api/slug-auth).
app.get('/painel-campanhas', (_req, res) => {
    res.set('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.set('Pragma', 'no-cache');
    res.sendFile(path.join(__dirname, 'public', 'painel-campanhas.html'));
});
// Monitor de Compra (Purchase) do CAPI em produção. Mesma senha de gestor.
app.get('/painel-capi', (_req, res) => {
    res.set('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.set('Pragma', 'no-cache');
    res.sendFile(path.join(__dirname, 'public', 'painel-capi.html'));
});
// Funil por funil × idioma (Gram + Zap): onde o lead cai em cada etapa. Senha de gestor.
app.get('/painel-funil', (_req, res) => {
    res.set('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.set('Pragma', 'no-cache');
    res.sendFile(path.join(__dirname, 'public', 'painel-funil.html'));
});
// Gravações agora vivem dentro do /painel-funil (aba "Gravações"). Mantém o
// link antigo funcionando redirecionando pra aba.
app.get('/painel-rec', (_req, res) => res.redirect(302, '/painel-funil'));
// AO VIVO: quem está no funil agora (todos os domínios), por página, mapa-múndi,
// feed de etapas. /ao-vivo (alias /tracking) + /api/admin/live/snapshot. Senha de gestor.
app.use('/', require('./src/routes/admin-live'));
app.use('/', adminEsteirasRoutes);
app.use('/', adminAcHygieneRoutes);
app.use('/', adminEmailDumpRoutes);
app.use('/', adminTrackingRoutes);
app.use('/', adminCheckoutAnalytics(pool));
app.use('/api/cloak-bypass', require('./src/routes/cloak-bypass-check'));
app.use('/api/admin/cloaking', adminCloakingRoutes);
app.use('/api/admin/whatsapp-access', require('./src/routes/admin-whatsapp-access'));
app.use('/api/admin/cloaking-google', adminCloakingGoogleRoutes);
app.use('/api/admin/upsell', require('./src/routes/admin-upsell'));
app.use('/api/admin/subscriptions', adminSubscriptionsRoutes);
app.use('/api/admin/perfectpay', perfectpayApiRoutes);
app.use('/', require('./src/routes/admin-recharge')(pool));
app.use('/api/admin/criativos', require('./src/routes/admin-criativos'));
app.use('/api/admin/afiliados', require('./src/routes/admin-afiliados'));
app.use('/api/rec', require('./src/routes/rec'));  // Gravação de sessão (ingest público)
app.use('/api/t', funnelAnalyticsRoutes);  // Public tracking endpoints
app.use('/api/admin/funnel-analytics', funnelAnalyticsRoutes);  // Admin analytics
app.use('/', fixPlaceholdersRoutes);
app.use('/api/zapi', zapiProxy);

// Insta Stalker API routes
app.use('/api/insta', instaStalkerRoutes);
app.use('/api/snap', snapStalkerRoutes);
app.use('/api/tinder', tinderSpyRoutes);
// NOTE: the old /api/app (simulated /app-pt/ credits SPA) was retired in
// favour of the full ZappDetect console (zapspy-app). See the /app-pt
// redirect above.

// ==================== ERROR HANDLING ====================

app.use(notFoundHandler);
app.use(errorHandler);

// ==================== START SERVER ====================

app.listen(PORT, async () => {
    console.log(`🚀 Whats Spy API running on port ${PORT}`);
    // Lê o app_settings já, sem esperar o initDatabase (migrations levam ~90s).
    // A leitura completa abaixo continua, depois das migrations.
    setTimeout(() => { settingsReady = true; }, 20000).unref();
    appSettings.load().catch(() => {}).finally(() => { settingsReady = true; });
    console.log(`📊 Admin panel: http://localhost:${PORT}/admin`);
    try {
        const { isWhatsappBarricadeEnabled } = require('./src/services/whatsapp-barricade');
        const { isInstaBarricadeEnabled } = require('./src/services/insta-barricade');
        const { isGeoBarricadeEnabled } = require('./src/services/geo-barricade');
        const on = (flag) => (flag ? 'on' : 'off');
        console.log(`📷 Barricadas: whatsapp=${on(isWhatsappBarricadeEnabled())} instagram=${on(isInstaBarricadeEnabled())} geo=${on(isGeoBarricadeEnabled())}`);
    } catch (e) {
        console.log('📷 Barricadas: falha ao ler o estado', e && e.message);
    }
    if (process.env.RAILWAY_PUBLIC_DOMAIN) {
        console.log(`🌐 Railway domain: https://${process.env.RAILWAY_PUBLIC_DOMAIN}`);
    }
    if (process.env.FRONTEND_URL) {
        console.log(`🔗 FRONTEND_URL: ${process.env.FRONTEND_URL}`);
    }
    console.log(`🔒 CORS allowed origins: ${[...allowedOrigins].join(', ')}`);
    
    validateEnv();
    await initDatabase();

    // One-time migration: copy affiliate + sales data from s_zapsexy_online
    try { await require('./src/migrate-from-zapsexy').migrate(); } catch (e) { console.error('[migrate-zapsexy] skipped:', e.message); }

    // Load runtime settings and apply any persisted white-page config so the
    // admin-managed pool/strategy/mode survive restarts (env stays the seed).
    try {
        await appSettings.load();
        // Faixas de IP de crawler/revisor (renovável). Depois do appSettings,
        // porque lê a lista custom de lá.
        try { require('./src/services/ip-blocklist').start(); } catch (e) { console.error('ip-blocklist:', e.message); }
        try { require('./src/services/dc-shadow').start(); } catch (e) { console.error('dc-shadow:', e.message); }
        try { require('./src/services/cloak-ml').start(); } catch (e) { console.error('cloak-ml:', e.message); }
        try { require('./src/services/zapi-monitor').startAutoDrive(); } catch (e) { console.error('zapi-monitor:', e.message); }
        const urls = appSettings.getList('cloaking_white_urls');
        const strategy = appSettings.get('cloaking_white_strategy');
        const mode = appSettings.get('cloaking_white_mode');
        if ((urls.length || strategy || mode) && typeof cloakingMiddleware.setWhiteConfig === 'function') {
            cloakingMiddleware.setWhiteConfig({
                urls: urls.length ? urls : undefined,
                strategy: strategy || undefined,
                mode: mode || undefined,
            });
            console.log(`⚙️ Applied persisted white config (${urls.length} url(s))`);
        }
    } catch (e) {
        console.error('⚠️ Failed to apply persisted settings:', e.message);
    }

    try {
        const cloakBypass = require('./src/services/cloak-bypass-token');
        const tickCloak = async () => {
            const r = await cloakBypass.ensureFresh();
            if (r && r.renderNote) console.log('🔑 Cloak bypass: ' + r.renderNote);
        };
        await tickCloak();
        setInterval(() => { tickCloak().catch((e) => console.error('cloak token cron:', e.message)); }, 60 * 60 * 1000);
        console.log('🔑 Cloak bypass: giro automático todo dia');
    } catch (e) {
        console.error('⚠️ cloak bypass cron não montou:', e.message);
    }

    startAutoSync();

    // Drip de reembolso do CRM (substitui o funil do ActiveCampaign): checa a
    // cada hora quem venceu a etapa (D2/D5/D9/D14) e envia via Resend. Kill
    // switch: SUPPORT_DRIP_ENABLED=0. Primeira checagem 2 min após o boot.
    setTimeout(() => {
        supportCrmRoutes.supportDripTick().catch((e) => console.error('[crm drip]', e.message));
        setInterval(() => {
            supportCrmRoutes.supportDripTick().catch((e) => console.error('[crm drip]', e.message));
        }, 60 * 60 * 1000);
    }, 2 * 60 * 1000);

    // IA: primeira resposta automática pra ticket novo quase imediata (padrão
    // ~1 min; SUPPORT_AI_FIRST_REPLY_MIN controla), sem esperar o Davy. Tick a
    // cada 60s pra ser rápido (cap 8/rodada). Kill switch: SUPPORT_AI_AUTOREPLY=0.
    setTimeout(() => {
        supportCrmRoutes.supportAiAutoReplyTick().catch((e) => console.error('[crm auto]', e.message));
        setInterval(() => {
            supportCrmRoutes.supportAiAutoReplyTick().catch((e) => console.error('[crm auto]', e.message));
        }, 60 * 1000);
    }, 30 * 1000);

    // Auto-encerra tickets "aguardando cliente" parados 7+ dias (fora reembolso;
    // reabrem sozinhos se o cliente responder). Checagem de hora em hora.
    setTimeout(() => {
        supportCrmRoutes.supportAutoCloseTick().catch((e) => console.error('[crm autoclose]', e.message));
        setInterval(() => {
            supportCrmRoutes.supportAutoCloseTick().catch((e) => console.error('[crm autoclose]', e.message));
        }, 60 * 60 * 1000);
    }, 4 * 60 * 1000);

    // IA esgotou (8 respostas) e cliente segue esperando -> marca urgente + avisa
    // humano uma vez. Checagem a cada 10 min. Kill switch: SUPPORT_ESCALATION=0.
    setTimeout(() => {
        supportCrmRoutes.supportEscalationTick().catch((e) => console.error('[crm escal]', e.message));
        setInterval(() => {
            supportCrmRoutes.supportEscalationTick().catch((e) => console.error('[crm escal]', e.message));
        }, 10 * 60 * 1000);
    }, 5 * 60 * 1000);

    // IA: pré-processa resumo TL;DR + sentimento da fila (open/pending) para o
    // agente já abrir a gaveta com o contexto pronto. Batch de 10 a cada 3 min.
    // Kill switch: SUPPORT_INSIGHT_ENABLED=0. Primeira checagem 90s após o boot.
    setTimeout(() => {
        supportCrmRoutes.supportInsightTick().catch((e) => console.error('[crm insight]', e.message));
        setInterval(() => {
            supportCrmRoutes.supportInsightTick().catch((e) => console.error('[crm insight]', e.message));
        }, 3 * 60 * 1000);
    }, 90 * 1000);

    // Alerta diário de perda real (chargeback/reembolso executado). Checa de
    // hora em hora, mas só dispara uma vez por dia — a trava é o próprio log
    // de eventos, então restart do serviço não gera e-mail repetido.
    setTimeout(() => {
        supportCrmRoutes.supportLossAlertTick().catch((e) => console.error('[crm perda]', e.message));
        setInterval(() => {
            supportCrmRoutes.supportLossAlertTick().catch((e) => console.error('[crm perda]', e.message));
        }, 60 * 60 * 1000);
    }, 5 * 60 * 1000);

    // Monitor automático de campanhas Entry Worker — verifica saúde de todas
    // as campanhas ativas a cada 2h. Primeira checagem 3 min após o boot.
    try {
        const slugsRouter = require('./src/routes/admin-slugs');
        if (typeof slugsRouter.runAutoMonitor === 'function') {
            setTimeout(() => {
                slugsRouter.runAutoMonitor('auto').catch((e) => console.error('[entry-monitor]', e.message));
                setInterval(() => {
                    slugsRouter.runAutoMonitor('auto').catch((e) => console.error('[entry-monitor]', e.message));
                }, 2 * 60 * 60 * 1000);
            }, 3 * 60 * 1000);
            console.log('🛡️ Entry campaign monitor: auto check every 2h');
        }
        // Cache UTMify sempre quente: refresh a cada 5min, 1ª carga 30s após boot.
        // Assim o painel unificado abre instantâneo (sem esperar ~8s do UTMify).
        if (typeof slugsRouter.refreshUtmifyCache === 'function' && process.env.UTMIFY_MCP_URL) {
            setTimeout(() => {
                slugsRouter.refreshUtmifyCache().catch((e) => console.error('[utmify-cache]', e.message));
                setInterval(() => {
                    slugsRouter.refreshUtmifyCache().catch((e) => console.error('[utmify-cache]', e.message));
                }, 5 * 60 * 1000);
            }, 30 * 1000);
            console.log('⚡ UTMify cache: pre-warm every 5min');
        }
        // Caixa-preta das campanhas: coleta a cada 5min (diff de orçamento/status
        // + snapshot de métricas + breakdowns do dia). 1ª rodada 45s após o boot.
        if (process.env.UTMIFY_MCP_URL) {
            const intelRouter = require('./src/routes/admin-campaign-intel');
            if (typeof intelRouter.pollTick === 'function') {
                setTimeout(() => {
                    intelRouter.pollTick().catch((e) => console.error('[campaign-intel]', e.message));
                    setInterval(() => {
                        intelRouter.pollTick().catch((e) => console.error('[campaign-intel]', e.message));
                    }, 5 * 60 * 1000);
                }, 45 * 1000);
                console.log('🎥 Campaign intelligence: flight recorder every 5min');
            }
        }
    } catch (e) { console.error('⚠️ entry-monitor cron:', e.message); }

    // Initialize tracking table
    try {
        await trackingService.ensureTrackingTable();
        console.log('📊 Email tracking table ready');
    } catch (e) {
        console.error('⚠️ Failed to init tracking table:', e.message);
    }

    // Initialize dispatch table
    try {
        await dispatchService.ensureDispatchTable();
        console.log('📧 Email dispatch table ready');
    } catch (e) {
        console.error('⚠️ Failed to init dispatch table:', e.message);
    }

    // Cron: Process scheduled emails every 30 minutes
    setInterval(async () => {
        try {
            const result = await dispatchService.processScheduledEmails();
            if (result.processed > 0) {
                console.log(`📧 Cron: Processed ${result.processed} scheduled emails (${result.errors} errors)`);
            }
        } catch (e) {
            console.error('⚠️ Cron scheduled emails error:', e.message);
        }
    }, 30 * 60 * 1000); // Every 30 minutes

    // Cron: 2º toque da recuperação de recusa de crédito/upsell (a cada 60 min).
    // Pega o recusado de 24-72h que ainda não comprou e manda UM lembrete pra
    // vitrine de recarga. Gated por CREDIT_REFUSAL_FOLLOWUP_ENABLED (default OFF).
    setInterval(async () => {
        try {
            const r = await require('./src/services/credit-refusal-followup').tick(require('./src/database'));
            if (r && r.sent > 0) console.log(`💳↩️2 Cron: ${r.sent} follow-ups de recusa enviados`);
        } catch (e) {
            console.error('⚠️ Cron credit-refusal-followup error:', e.message);
        }
    }, 60 * 60 * 1000); // Every 60 minutes

    setInterval(async () => {
        try {
            const result = await dispatchService.cleanupCompletedContacts();
            if (result.cleaned > 0) {
                console.log(`📧 Cron: Cleaned up ${result.cleaned} completed contacts`);
            }
        } catch (e) {
            console.error('⚠️ Cron cleanup error:', e.message);
        }
    }, 30 * 60 * 1000); // Every 30 minutes

    // Cron: religa visitante anônimo ao lead antes de qualquer disparo.
    //
    // Roda ANTES do auto-dispatch de propósito: os fluxos por comportamento
    // leem `leads.visitor_id_canon`, e lead sem essa coluna é invisível pra
    // eles. Sem a costura a coluna vinha preenchida em 34,5% dos leads e o
    // segmento "viu o preço e não escolheu" caía de 470 pra 68 pessoas/dia.
    // Ver visitor-link.js pra causa (a chave nasce em página funda do funil).
    setInterval(async () => {
        try {
            const r = await require('./src/services/visitor-link').costura(pool);
            if (r.costurados > 0) {
                console.log(`🔗 Cron: ${r.costurados} leads religados ao comportamento (${r.ms}ms)`);
            }
        } catch (e) {
            console.error('⚠️ Cron costura visitante error:', e.message);
        }
    }, 20 * 60 * 1000);

    // Cron: Auto-dispatch HOT abandon (Postgres, janela 48–72h) a cada 30 min.
    if (process.env.ABANDON_AUTO !== '0') {
        setInterval(async () => {
            try {
                console.log('📧 Cron: Starting auto-dispatch for all categories...');
                const result = await dispatchService.autoDispatchAll();
                console.log('📧 Cron: Auto-dispatch result:', JSON.stringify(result));
            } catch (e) {
                console.error('⚠️ Cron auto-dispatch error:', e.message);
            }
        }, 30 * 60 * 1000);
    }

    // Run initial auto-dispatch 5 minutes after startup
    setTimeout(async () => {
        try {
            // Costura primeiro: sem ela o primeiro disparo depois de um deploy
            // sairia com a audiência de comportamento cortada em 4/5.
            const rc = await require('./src/services/visitor-link').costura(pool);
            console.log(`🔗 Startup: ${rc.costurados} leads religados ao comportamento`);
        } catch (e) {
            console.error('⚠️ Startup costura error:', e.message);
        }
        try {
            console.log('📧 Startup: Running initial auto-dispatch...');
            const result = await dispatchService.autoDispatchAll();
            console.log('📧 Startup: Auto-dispatch result:', JSON.stringify(result));
        } catch (e) {
            console.error('⚠️ Startup auto-dispatch error:', e.message);
        }
    }, 5 * 60 * 1000);

    console.log('📧 Email dispatch cron jobs started (scheduled: 30min, cleanup: 30min, auto-dispatch: 30min)');

    // ==================== ACTIVECAMPAIGN RESILIENCE CRONS ====================

    // Cron: Drain the AC sync retry queue every 20 minutes. Events whose
    // contact/sync failed (typically because the plan limit was full) are
    // replayed here, so a recovery sale is no longer lost once slots free up.
    setInterval(async () => {
        try {
            const r = await acService.processSyncRetryQueue({ max: 100 });
            if (r.recovered > 0) console.log(`📤 Cron: AC retry queue recovered ${r.recovered} event(s)`);
        } catch (e) {
            console.error('⚠️ Cron AC retry-queue error:', e.message);
        }
    }, 20 * 60 * 1000);

    // Cron: Alert when the AC active-contact plan is near/at its limit.
    // Fires when usage >= threshold OR there are pending (capped) sync
    // failures — the latter is the real signal that recovery has stalled.
    const AC_ALERT_PCT = parseInt(process.env.AC_ALERT_PCT || '90', 10);
    async function checkAcUsageAndAlert() {
        try {
            const u = await acService.getUsageSnapshot();
            const overPct = u.limit > 0 && u.pct >= AC_ALERT_PCT;
            if (u.capped || overPct) {
                console.error(
                    `🚨 ACTIVECAMPAIGN ALERT: ${u.total}/${u.limit} contacts (${u.pct}%), ` +
                    `pending sync failures: ${u.pendingFailures}. Recovery emails may be blocked. ` +
                    `Free slots via POST /api/admin/ac/cleanup-lists.`,
                );
                const hook = process.env.ADMIN_ALERT_WEBHOOK;
                if (hook) {
                    try {
                        await fetch(hook, {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({
                                text: `🚨 ActiveCampaign quase no limite: ${u.total}/${u.limit} (${u.pct}%). ` +
                                      `Falhas de sync pendentes: ${u.pendingFailures}. Recuperação pode estar travada.`,
                                usage: u,
                            }),
                        });
                    } catch (hookErr) {
                        console.error('⚠️ ADMIN_ALERT_WEBHOOK failed:', hookErr.message);
                    }
                }
            }
        } catch (e) {
            console.error('⚠️ Cron AC usage-alert error:', e.message);
        }
    }
    setInterval(checkAcUsageAndAlert, 60 * 60 * 1000); // hourly
    setTimeout(checkAcUsageAndAlert, 2 * 60 * 1000);    // once, 2min after boot

    // Cron: Auto-prune old "Leads" contacts once a day to keep the account
    // from refilling to the cap. Unsubscribes (does NOT delete) leads whose
    // membership is older than the recovery window. Disable with AC_AUTO_PRUNE=0.
    const AC_AUTO_PRUNE = process.env.AC_AUTO_PRUNE !== '0';
    const AC_PRUNE_AFTER_DAYS = parseInt(process.env.AC_PRUNE_LEADS_AFTER_DAYS || '21', 10);
    const AC_PRUNE_LISTS = (process.env.AC_PRUNE_LISTS || 'Whats Spy - Leads EN,Whats Spy - Leads ES')
        .split(',').map((s) => s.trim()).filter(Boolean);
    if (AC_AUTO_PRUNE) {
        const runPrune = async (max) => {
            // DELETE (not just unsubscribe) — on "total contacts" AC plans only
            // deletion frees plan slots. Buyers are protected inside the call.
            const r = await acService.deleteStaleFromLists({
                listNames: AC_PRUNE_LISTS,
                olderThanDays: AC_PRUNE_AFTER_DAYS,
                max,
                dryRun: false,
            });
            if (r.totalDeleted > 0) {
                console.log(`🧹 AC auto-prune deleted ${r.totalDeleted} stale lead(s) (> ${AC_PRUNE_AFTER_DAYS}d, kept ${r.totalSkippedBuyers} buyer(s))`);
            }
            return r;
        };

        // One-time deeper sweep 3 min after boot, so a fresh deploy clears the
        // accumulated residue (and frees plan slots) without any manual action.
        setTimeout(() => {
            runPrune(5000).catch((e) => console.error('⚠️ AC startup prune error:', e.message));
        }, 3 * 60 * 1000);

        // Daily maintenance sweep so the account never refills to the cap.
        setInterval(() => {
            runPrune(2000).catch((e) => console.error('⚠️ Cron AC auto-prune error:', e.message));
        }, 24 * 60 * 60 * 1000);
    }

    console.log(`📧 AC resilience crons started (retry-queue: 20min, usage-alert: 1h@${AC_ALERT_PCT}%, auto-prune: ${AC_AUTO_PRUNE ? `daily>${AC_PRUNE_AFTER_DAYS}d` : 'off'})`);

    // Cron: Auto-drive the blast-v3 recovery sequence (#1 → #2 → #3).
    // Resumes the active email after redeploys and advances waves automatically.
    // No-op unless BLAST_AUTO=1. Runs every 5 min, plus once 90s after boot.
    if (typeof adminBlastV3Routes.autoDriveBlasts === 'function') {
        const driveBlasts = () => adminBlastV3Routes.autoDriveBlasts()
            .catch((e) => console.error('⚠️ Cron blast-auto error:', e.message));
        setInterval(driveBlasts, 5 * 60 * 1000);
        setTimeout(driveBlasts, 90 * 1000);
        console.log(`📨 Blast-v3 auto-driver ${process.env.BLAST_AUTO === '1' ? 'ENABLED (every 5min)' : 'idle (set BLAST_AUTO=1)'}`);
    }

    // Cron: Driver dedicado do email #6 EN — dispara 1 lote/dia (cap 10k) de forma
    // segura contra a cota diaria do AC. Ativo por padrao (kill-switch BLAST_EMAIL6_DAILY=0).
    // Roda de hora em hora + uma vez 4min pos-boot; a trava de 20h garante 1 lote/dia.
    if (typeof adminBlastV3Routes.autoDriveEmail6Daily === 'function') {
        const driveEmail6 = () => adminBlastV3Routes.autoDriveEmail6Daily()
            .catch((e) => console.error('⚠️ Cron email6-daily error:', e.message));
        setInterval(driveEmail6, 60 * 60 * 1000);
        setTimeout(driveEmail6, 4 * 60 * 1000);
        console.log(`📨 Email#6 daily driver ${process.env.BLAST_EMAIL6_DAILY === '0' ? 'disabled (BLAST_EMAIL6_DAILY=0)' : 'ENABLED (1 batch/day, cap 10k)'}`);
    }

    // Cron: Wave 4 — copy nova na base inteira (quem já recebeu v3 também).
    // Inscreve → envia → tira da lista. Kill-switch BLAST_V4_AUTO=0.
    if (typeof adminBlastV4Routes.autoDriveBlastsV4 === 'function') {
        const driveV4 = () => adminBlastV4Routes.autoDriveBlastsV4()
            .catch((e) => console.error('⚠️ Cron blast-v4-auto error:', e.message));
        setInterval(driveV4, 5 * 60 * 1000);
        setTimeout(driveV4, 180 * 1000);
        console.log(`📨 Blast-v4 auto-driver ${process.env.BLAST_V4_AUTO === '0' ? 'disabled (BLAST_V4_AUTO=0)' : 'ENABLED (every 5min, new copy, full list)'}`);
    }

    // Cron: auto-ramp do teto diário de blast, guiado pela abertura do dia
    // anterior. Roda de hora em hora mas se auto-limita a 1 avaliação por dia
    // (trava por data-TZ dentro de maybeAutoRamp). Sobe 1 degrau quando a
    // abertura confirma reputação, desce quando cai, sem passar do teto/piso.
    // Kill-switch: BLAST_RAMP_AUTO=0.
    const driveRamp = () => blastGuard.maybeAutoRamp()
        .catch((e) => console.error('⚠️ Cron blast-ramp error:', e.message));
    setInterval(driveRamp, 60 * 60 * 1000);
    setTimeout(driveRamp, 5 * 60 * 1000);
    console.log(`📈 Blast auto-ramp ${process.env.BLAST_RAMP_AUTO === '0' ? 'disabled (BLAST_RAMP_AUTO=0)' : `ENABLED (1x/dia, degraus ${process.env.BLAST_RAMP_STEPS || '6000,12000,25000,40000,60000'})`}`);

    // Cron: warmup POR domínio do blast via Resend (domínios novos). Idempotente
    // por dia/domínio; avança 1 passo quando a abertura do domínio confirma.
    // Kill-switch: RESEND_WARMUP_AUTO=0. No-op se não houver domínio configurado.
    const driveResendWarmup = () => resendBlast.maybeRampDomains()
        .catch((e) => console.error('⚠️ Cron resend-warmup error:', e.message));
    setInterval(driveResendWarmup, 60 * 60 * 1000);
    setTimeout(driveResendWarmup, 6 * 60 * 1000);
    console.log(`📈 Resend blast warmup ${process.env.RESEND_WARMUP_AUTO === '0' ? 'disabled (RESEND_WARMUP_AUTO=0)' : 'ENABLED (1x/dia por domínio)'}`);

    // Cron: ENVIA o blast de recuperação pelos domínios em aquecimento (Resend).
    // Audiência estritamente VALIDADA (sendable=true); auto-limita ao teto de
    // warmup/global. No-op a menos de RESEND_BLAST_AUTO=1. Roda a cada 1h + 8min pós-boot.
    if (typeof adminResendBlastRoutes.autoDriveResendBlast === 'function') {
        const driveResendBlast = () => adminResendBlastRoutes.autoDriveResendBlast()
            .catch((e) => console.error('⚠️ Cron resend-blast-auto error:', e.message));
        setInterval(driveResendBlast, 60 * 60 * 1000);
        setTimeout(driveResendBlast, 8 * 60 * 1000);
        console.log(`📨 Resend blast auto-driver ${process.env.RESEND_BLAST_AUTO === '1' ? 'ENABLED (1x/h, audiência validada, teto de warmup)' : 'idle (set RESEND_BLAST_AUTO=1)'}`);
    }

    // Cron: Auto-drive da sequência de RECUPERAÇÃO do funil Instagram (Gram Spy).
    // Auto-provisiona assets no AC e avança #1 → #2 → #3 com drip (24h/48h).
    // No-op a menos de BLAST_INSTA_RECOVERY_AUTO=1. Roda a cada 5 min + 120s pós-boot.
    if (typeof adminBlastInstaRecoveryRoutes.autoDriveInstaRecovery === 'function') {
        const driveInstaRecovery = () => adminBlastInstaRecoveryRoutes.autoDriveInstaRecovery()
            .catch((e) => console.error('⚠️ Cron insta-recovery-auto error:', e.message));
        setInterval(driveInstaRecovery, 5 * 60 * 1000);
        setTimeout(driveInstaRecovery, 120 * 1000);
        console.log(`📨 Insta-recovery auto-driver ${process.env.BLAST_INSTA_RECOVERY_AUTO === '1' ? 'ENABLED (every 5min)' : 'idle (set BLAST_INSTA_RECOVERY_AUTO=1)'}`);
    }

    // Cron: Recuperação por abandono do funil de WhatsApp (admin-blast) —
    // mesma lógica do insta: e-mail 1 após X horas sem compra, 2 e 3 com drip.
    // No-op a menos de BLAST_ZAP_RECOVERY_AUTO=1. Roda a cada 5 min + 150s pós-boot.
    if (typeof adminBlastRoutes.autoDriveZapRecovery === 'function') {
        const driveZapRecovery = () => adminBlastRoutes.autoDriveZapRecovery()
            .catch((e) => console.error('⚠️ Cron zap-recovery-auto error:', e.message));
        setInterval(driveZapRecovery, 5 * 60 * 1000);
        setTimeout(driveZapRecovery, 150 * 1000);
        console.log(`📨 Zap-recovery auto-driver ${process.env.BLAST_ZAP_RECOVERY_AUTO === '1' ? 'ENABLED (every 5min)' : 'idle (set BLAST_ZAP_RECOVERY_AUTO=1)'}`);
    }

    // Cron: Recuperação do funil do TINDER (Tinder Detect) — 3 e-mails via
    // Resend pra quem deu o e-mail e não comprou. Ligado por padrão; desliga
    // com TINDER_RECOVERY_AUTO=0. Roda a cada 15 min + 180s pós-boot.
    try {
        const tinderRecovery = require('./src/services/tinder-recovery');
        const driveTinderRecovery = () => tinderRecovery.autoDriveTinderRecovery()
            .catch((e) => console.error('⚠️ Cron tinder-recovery error:', e.message));
        setInterval(driveTinderRecovery, 15 * 60 * 1000);
        setTimeout(driveTinderRecovery, 180 * 1000);
        console.log(`🔥 Tinder-recovery auto-driver ${process.env.TINDER_RECOVERY_AUTO === '0' ? 'idle (TINDER_RECOVERY_AUTO=0)' : 'ENABLED (every 15min)'}`);
    } catch (e) { console.error('tinder-recovery cron não montou:', e.message); }

    // Cron: Retomada do disparo de LANÇAMENTO (Gram Detect → base ZapSpy EN).
    // Lotes espaçados (throttle por tempo) p/ ritmo moderado. No-op a menos de
    // BLAST_INSTA_LAUNCH_AUTO=1. Roda a cada 5 min + 150s pós-boot.
    if (typeof adminBlastInstaRoutes.autoDriveLaunch === 'function') {
        const driveLaunch = () => adminBlastInstaRoutes.autoDriveLaunch()
            .catch((e) => console.error('⚠️ Cron blast-insta-launch error:', e.message));
        setInterval(driveLaunch, 5 * 60 * 1000);
        setTimeout(driveLaunch, 150 * 1000);
        console.log(`📨 Insta-launch auto-driver ${process.env.BLAST_INSTA_LAUNCH_AUTO === '1' ? 'ENABLED (every 5min, EN+ES, drip #1-3)' : 'idle (set BLAST_INSTA_LAUNCH_AUTO=1)'}`);
    }

    // Mapa de afiliado -> links do painel /afiliados. Atualiza no boot e a cada
    // 30min. O resolve() já atualiza sozinho antes de responder, mas só quando
    // alguém abre o painel: sem isso, um afiliado aprovado hoje esperaria pela
    // próxima visita de alguém pra ser reconhecido. Offset de 60s pra não
    // disputar CPU com o boot. Não gasta nada quando não há venda nova.
    {
        const afiliadosMapa = require('./src/services/afiliados-mapa');
        const driveAfl = () => afiliadosMapa.atualiza({ forcar: true })
            .catch((e) => console.error('⚠️ Cron afiliados-mapa error:', e.message));
        setInterval(driveAfl, 30 * 60 * 1000);
        setTimeout(driveAfl, 60 * 1000);
        console.log('🔗 Mapa de afiliados: atualiza no boot e a cada 30min');
    }

    // Conferência diária com a API da PerfectPay: puxa as vendas dos últimos 3
    // dias e reprocessa pelo handler do webhook o que faltar ou estiver com
    // status velho. Fecha o buraco do webhook que falha calado e do produto novo
    // que vende antes de o webhook estar configurado. 3 dias porque chargeback e
    // reembolso chegam com atraso. Só liga com PERFECTPAY_API_TOKEN. Roda a cada
    // 24h; offset de 8min pra não disputar o boot.
    if (process.env.PERFECTPAY_API_TOKEN && process.env.PERFECTPAY_RECONCILE_AUTO !== '0') {
        const reconcile = require('./src/services/perfectpay-reconcile');
        const handler = postbackRoutes.perfectpayHandler;
        const driveReconcile = async () => {
            try {
                const hoje = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Sao_Paulo' }));
                const iso = (d) => d.toISOString().slice(0, 10);
                const ini = new Date(hoje); ini.setDate(ini.getDate() - 3);
                const r = await reconcile.reconcilia({ inicio: iso(ini), fim: iso(hoje), handler });
                if (r.faltando || r.statusVelho || r.falhas) {
                    console.log(`🔁 Reconcile PerfectPay ${iso(ini)}..${iso(hoje)}: ${JSON.stringify(r)}`);
                }
            } catch (e) { console.error('⚠️ Cron reconcile PerfectPay:', e.message); }
        };
        setInterval(driveReconcile, 24 * 60 * 60 * 1000);
        setTimeout(driveReconcile, 8 * 60 * 1000);
        console.log('🔁 Conferência diária PerfectPay: ligada (últimos 3 dias, a cada 24h)');
    } else {
        console.log('🔁 Conferência diária PerfectPay: idle (sem PERFECTPAY_API_TOKEN ou desligada)');
    }

    // Relatório semanal dos afiliados: confere de hora em hora; quem decide se
    // envia (ativo na admin, segunda depois das 9h, uma vez por semana) é o
    // próprio serviço.
    {
        const relatorio = require('./src/services/afiliados-relatorio');
        const driveRelatorio = () => relatorio.talvezEnvie()
            .then((r) => { if (r) console.log('📬 Relatório semanal dos afiliados:', JSON.stringify(r)); })
            .catch((e) => console.error('⚠️ Relatório semanal dos afiliados:', e.message));
        setInterval(driveRelatorio, 60 * 60 * 1000);
        setTimeout(driveRelatorio, 11 * 60 * 1000);
    }

    // Sai por último entre as do extra (offset 300s) porque é a de menor
    // rendimento: as cruzadas e o clicker pegam a cota antes dela de propósito.
    if (typeof adminBlastExtraRoutes.autoDriveBase === 'function') {
        const driveBase = () => adminBlastExtraRoutes.autoDriveBase()
            .catch((e) => console.error('⚠️ Cron blast-base error:', e.message));
        setInterval(driveBase, 5 * 60 * 1000);
        setTimeout(driveBase, 300 * 1000);
        console.log(`📨 Base fria (ângulo novo) ${process.env.BLAST_BASE_AUTO === '1' ? `ENABLED (every 5min, teto ${process.env.BLAST_BASE_DAILY || '10000'}/dia)` : 'idle (set BLAST_BASE_AUTO=1)'}`);
    }
    if (typeof adminBlastExtraRoutes.autoDriveCrossZap === 'function') {
        const driveCross = () => adminBlastExtraRoutes.autoDriveCrossZap()
            .catch((e) => console.error('⚠️ Cron blast-cross-zap error:', e.message));
        setInterval(driveCross, 5 * 60 * 1000);
        setTimeout(driveCross, 210 * 1000);
        console.log(`📨 Cross-sell Insta→Zap ${process.env.BLAST_CROSS_ZAP_AUTO === '0' ? 'disabled' : 'ENABLED (every 5min)'}`);
    }
    // A cruzada na direção inversa: 7.151 compradores de WhatsApp sem o
    // Instagram, contra 2.265 no sentido que já rodava. Sai 30s depois da outra
    // pra as duas não disputarem o mesmo teto de disparo no mesmo instante.
    if (typeof adminBlastExtraRoutes.autoDriveCrossGram === 'function') {
        const driveCrossGram = () => adminBlastExtraRoutes.autoDriveCrossGram()
            .catch((e) => console.error('⚠️ Cron blast-cross-gram error:', e.message));
        setInterval(driveCrossGram, 5 * 60 * 1000);
        setTimeout(driveCrossGram, 225 * 1000);
        console.log(`📨 Cross-sell Zap→Insta ${process.env.BLAST_CROSS_GRAM_AUTO === '0' ? 'disabled' : 'ENABLED (every 5min)'}`);
    }
    if (typeof adminBlastExtraRoutes.autoDriveClickers === 'function') {
        const driveClick = () => adminBlastExtraRoutes.autoDriveClickers()
            .catch((e) => console.error('⚠️ Cron blast-clickers error:', e.message));
        setInterval(driveClick, 5 * 60 * 1000);
        setTimeout(driveClick, 240 * 1000);
        console.log(`📨 Clickers follow-up ${process.env.BLAST_CLICKERS_AUTO === '0' ? 'disabled' : 'ENABLED (every 5min)'}`);
    }
    if (typeof adminBlastExtraRoutes.autoDriveOpeners === 'function') {
        const driveOpen = () => adminBlastExtraRoutes.autoDriveOpeners()
            .catch((e) => console.error('⚠️ Cron blast-openers error:', e.message));
        setInterval(driveOpen, 5 * 60 * 1000);
        setTimeout(driveOpen, 270 * 1000);
        console.log(`📨 Openers follow-up ${process.env.BLAST_OPENERS_AUTO === '0' ? 'disabled' : 'ENABLED (every 5min)'}`);
    }
    if (typeof adminBlastExtraRoutes.autoDriveFollowups === 'function') {
        const driveFollow = () => adminBlastExtraRoutes.autoDriveFollowups()
            .catch((e) => console.error('⚠️ Cron blast-followups error:', e.message));
        setInterval(driveFollow, 10 * 60 * 1000);
        setTimeout(driveFollow, 330 * 1000);
        console.log(`📨 Follow-ups 2/3 (openers+clickers) ${process.env.BLAST_FOLLOWUPS_AUTO === '0' ? 'disabled' : 'ENABLED (every 10min)'}`);
    }

    // Convite ao App/Console p/ COMPRADORES (créditos). Lotes espaçados.
    // No-op a menos de BLAST_APP_AUTO=1. Roda a cada 5 min + 165s pós-boot.
    if (typeof adminBlastAppRoutes.autoDriveApp === 'function') {
        const driveApp = () => adminBlastAppRoutes.autoDriveApp()
            .catch((e) => console.error('⚠️ Cron blast-app error:', e.message));
        setInterval(driveApp, 5 * 60 * 1000);
        setTimeout(driveApp, 165 * 1000);
        console.log(`📨 App-console auto-driver ${process.env.BLAST_APP_AUTO === '1' ? 'ENABLED (every 5min)' : 'idle (set BLAST_APP_AUTO=1)'}`);
    }

    // Onboarding 2º/3º toque p/ compradores que receberam o convite e NÃO
    // registraram. No-op a menos de BLAST_APP_FOLLOWUP_AUTO=1. A cada 5 min + 225s.
    if (typeof adminBlastAppFollowupRoutes.autoDriveAppFollowup === 'function') {
        const driveAppFup = () => adminBlastAppFollowupRoutes.autoDriveAppFollowup()
            .catch((e) => console.error('⚠️ Cron blast-app-fup error:', e.message));
        setInterval(driveAppFup, 5 * 60 * 1000);
        setTimeout(driveAppFup, 225 * 1000);
        console.log(`📨 App-console follow-up ${process.env.BLAST_APP_FOLLOWUP_AUTO === '1' ? 'ENABLED (every 5min)' : 'idle (set BLAST_APP_FOLLOWUP_AUTO=1)'}`);
    }

    // Nudges de CRÉDITO (carrinho abandonado + saldo baixo) via AC, sobre o
    // banco compartilhado com o console. Drip espaçado (~200/dia por padrão).
    // No-op a menos de NUDGE_CREDITS_AUTO=1. Roda a cada 5 min + 195s pós-boot.
    if (typeof adminNudgeCreditsRoutes.autoDriveNudge === 'function') {
        const driveNudge = () => adminNudgeCreditsRoutes.autoDriveNudge()
            .catch((e) => console.error('⚠️ Cron nudge-credits error:', e.message));
        setInterval(driveNudge, 5 * 60 * 1000);
        setTimeout(driveNudge, 195 * 1000);
        console.log(`📨 Credit-nudge auto-driver ${process.env.NUDGE_CREDITS_AUTO === '1' ? 'ENABLED (every 5min)' : 'idle (set NUDGE_CREDITS_AUTO=1)'}`);
    }

    // Higiene de lista (multi-provedor: ZeroBounce / MillionVerifier / Bouncer):
    // valida e-mails da base antes do disparo pra evitar bounce — crítico pro
    // domínio novo em aquecimento. A tabela de cache é garantida no boot pra a
    // cláusula de higiene dos blasts nunca quebrar.
    try {
        const emailVerifier = require('./src/services/email-verifier');
        const listHygiene = require('./src/services/list-hygiene');
        await emailVerifier.ensureTable();
        listHygiene.startAutoDrive();
    } catch (e) {
        console.error('⚠️ List hygiene init error:', e.message);
    }

    // Vigilância do e-mail de acesso. O postback dispara a entrega de forma
    // non-blocking, então falha de provedor virava comprador pago sem acesso e
    // sem ninguém saber — foi o que a suspensão do Resend em 04/09 expôs.
    try {
        require('./src/services/delivery-watchdog').startAutoDrive();
    } catch (e) {
        console.error('⚠️ Delivery watchdog init error:', e.message);
    }

    // Régua de ATIVAÇÃO: o watchdog garante que o acesso SAIU, mas ~67% nunca
    // entram no console. Este persegue o comprador sem conta com o link de
    // acesso, num ritmo front-loaded, até ele entrar. Default DESLIGADO
    // (ACCESS_ACTIVATION_ENABLED=1 pra ligar) — é e-mail em volume.
    try {
        require('./src/services/access-activation').startAutoDrive();
    } catch (e) {
        console.error('⚠️ Access activation init error:', e.message);
    }

    // Fechamento diário (23:59 BRT) das análises que acompanhamos: grava um
    // snapshot em daily_closes pra histórico/tendência e alimenta a aba
    // "Fechamento" do painel.
    try {
        require('./src/services/daily-close').startAutoDrive();
    } catch (e) {
        console.error('⚠️ Daily close init error:', e.message);
    }

    // Guarda de cota do ActiveCampaign: mede os ATIVOS reais (não a barra da UI,
    // que é cache defasado) e alerta ANTES de bater o teto que trava todo envio
    // pelo AC — foi o apagão de 17-19/set. Também devolve pra fila os e-mails
    // presos em 'error' que ainda valem (auto-cura da esteira).
    try {
        require('./src/services/ac-usage-guard').startAutoDrive();
    } catch (e) {
        console.error('⚠️ AC usage guard init error:', e.message);
    }

    // Faxina diária dos logs técnicos (> 30 dias): sem prazo, eles encheram o disco do banco em set/26.
    try {
        require('./src/services/log-retention').start();
    } catch (e) {
        console.error('⚠️ Log retention init error:', e.message);
    }

    // Relatório diário de venda por e-mail com ATRIBUIÇÃO REAL (comprou + clicou
    // num blast), pra não depender do "Vendas por Fonte", que subconta e-mail por
    // usar last-touch. Envia de manhã (EMAIL_SALES_REPORT_HOUR, default 8h BRT).
    try {
        require('./src/services/email-sales-report').startAutoDrive();
    } catch (e) {
        console.error('⚠️ Email sales report init error:', e.message);
    }
});

// Graceful shutdown
process.on('SIGTERM', () => {
    console.log('📴 SIGTERM received. Shutting down gracefully...');
    process.exit(0);
});

process.on('unhandledRejection', (reason) => {
    console.error('⚠️ Unhandled Promise Rejection:', reason);
});
