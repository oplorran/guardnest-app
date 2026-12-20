const express = require('express');
const router = express.Router();
const pool = require('../database');
const { authenticateToken, requireAdmin, invalidateCache } = require('../middleware');
const { sendToFacebookCAPI, hashData, normalizePhone, normalizeGender, genderFromTarget, enrichLeadFromInsta, fillGeoFromIP, sendMissingCAPIPurchases, pixelNameForId, applyVireonCapiPixel } = require('../services/facebook-capi');

// Nome mais completo (mais palavras) entre checkout e lead — maximiza o sobrenome.
function fullerNamePP(a, b) {
    const pick = [a, b].map(v => (v || '').trim()).filter(Boolean)
        .sort((x, y) => y.split(/\s+/).length - x.split(/\s+/).length);
    return pick[0] || null;
}
const { sendMissingGoogleAdsPurchases } = require('../services/google-ads-conversion');
const { parseMonetizzeDate } = require('../helpers');
const { INSTA_PIXELS, TINDER_PIXELS } = require('../config');
const activeCampaign = require('../services/activecampaign');
const dispatchService = require('../services/email-dispatch');
const deliveryService = require('../services/delivery');
const { sendInstaReportWhatsApp } = require('../services/insta-whatsapp');
const { resolveRealEmail, emailLookalike } = require('../lib/email-lookalike');
const { isCreditProduct, isCreditRecharge, isCreditUpsell, classifica: classificaCredito } = require('../lib/credit-product');
const { sendCreditRefusalRecovery } = require('../services/credit-refusal-recovery');
const { hasPaidMetaSignal, inheritMetaAttribution, markCapiSkipped } = require('../lib/meta-attribution');
const { alreadyBoughtThisUpsell } = require('../lib/repeat-upsell');
const { ligarOrigem: ligarOrigemRenovacao } = require('../lib/renovacao-origem');
const { kickResolveByEmail } = require('../lib/checkout-sale-match');

// Produtos do funil de Instagram "Gram Detect" (PerfectPay). O Purchase desses
// produtos deve ir para o pixel dedicado GRAM SPY - 2026, nao o compartilhado.
const INSTA_PRODUCT_CODES = [
    // English (Gram Detect) — front + up1..up7
    'PPPBF590', 'PPPBF591', 'PPPBF592', 'PPPBF593', 'PPPBF594', 'PPPBF595', 'PPPBF596', 'PPPBF597',
    // Spanish (Gram Espia) — front (Basic/Complete) + up1..up7
    'PPLQQQ1DH', 'PPLQQQ1DI',
    'PPPBF5IQ', 'PPPBF5IR', 'PPPBF5IS', 'PPPBF5IT', 'PPPBF5J0', 'PPPBF5J1', 'PPPBF5J2',
    // French (Gram Espion) — front (Basic/Complete) + up1..up7
    'PPLQQQ1HQ', 'PPLQQQ1HR',
    'PPPBF5LB', 'PPPBF5LC', 'PPPBF5LD', 'PPPBF5LE', 'PPPBF5LF', 'PPPBF5LG', 'PPPBF5LH',
    // English "Gram Detect | 2027" (tráfego direto, domínio de gestor) — front + up1..up7
    'PPPBFG54', 'PPPBFG55', 'PPPBFG56', 'PPPBFG57', 'PPPBFG58', 'PPPBFG59', 'PPPBFG5A', 'PPPBFG5B',
    // Spanish "Gram Espía | 2027" (domínio de gestor) — front + up1..up7
    'PPPBFIAM', 'PPPBFIAN', 'PPPBFIAO', 'PPPBFIAP', 'PPPBFIAQ', 'PPPBFIAR', 'PPPBFIAS', 'PPPBFIAT',
    // Portuguese "Gram Espião | 2027" (instatrack.online) — front + up1..up7
    'PPPBFLMI', 'PPPBFLMJ', 'PPPBFLMK', 'PPPBFLML', 'PPPBFLMM', 'PPPBFLMN', 'PPPBFLMO', 'PPPBFLMP',
    // NoVSL / LoveTrack AI (novsl.lovetrackinsta.com) — front + bumps + up1
    'PPPBFSK2', 'PPPBFSJO',           // front (GramScope, LoveScope)
    'PPPBFSSA', 'PPPBFSSB',           // order bumps (Deleted Photos, Deleted Chat)
    'PPPBFSK3', 'PPPBFSJP'            // upsell 1 (Backup Message)
];
function isInstaProduct(productName, productCode) {
    if (isCreditProduct(productName, productCode)) return false;
    const name = (productName || '').toLowerCase();
    const code = String(productCode || '').toUpperCase();
    // "gram detect" (EN), "gram espia"/"gram espía" (ES), "gram espion" (FR)
    return name.includes('gram detect') || name.includes('gram esp')
        || name.includes('gramscope') || name.includes('lovescope') || name.includes('lovetrack')
        || INSTA_PRODUCT_CODES.includes(code);
}

// Produtos do funil do Tinder. Na PerfectPay o nome comercial começa com
// "Tinder Detect". Códigos: TINDER_PRODUCT_CODES="PPPXXXX,..."
const TINDER_PRODUCT_CODES = String(process.env.TINDER_PRODUCT_CODES || '')
    .split(',').map((s) => s.trim().toUpperCase()).filter(Boolean);
function isTinderProduct(productName, productCode) {
    if (isCreditProduct(productName, productCode)) return false;
    const name = (productName || '').toLowerCase();
    const code = String(productCode || '').toUpperCase();
    return name.includes('tinder') || TINDER_PRODUCT_CODES.includes(code);
}

function tinderPixelCreds() {
    const p = TINDER_PIXELS.en || {};
    if (!p.id || !p.token || String(p.id).includes('YOUR_')) return null;
    return { pixelId: p.id, accessToken: p.token, name: p.name || 'TINDER SPY - INGLES' };
}

function applyTinderCapiPixel(capiOptions, productName, productCode) {
    if (!isTinderProduct(productName, productCode)) return;
    const creds = tinderPixelCreds();
    if (!creds) return;
    capiOptions.pixelIds = [creds.pixelId];
    capiOptions.accessToken = creds.accessToken;
    console.log(`🔥 Tinder product -> ${creds.name} ${creds.pixelId}`);
}

/** 'tinder' | 'gram' | 'spy' — decide entrega, lista de comprador e pixel. */
function detectFunnelType(productName, productCode) {
    if (isTinderProduct(productName, productCode)) return 'tinder';
    if (isInstaProduct(productName, productCode)) return 'gram';
    return 'spy';
}

// ─────────────────────── PONTE DE CRÉDITOS (console) ───────────────────────
// Os produtos de CRÉDITO ("Gram Detect credits") são vendidos pelo modal de
// recarga do console, mas o postback do PerfectPay chega AQUI (no funil), não
// no console. Sem esta ponte, o crédito pago nunca cai no saldo do usuário
// (todos ficam só com o bônus de boas-vindas). Aqui reencaminhamos o payload
// original do PerfectPay ao webhook do console, que resolve o pacote pelo
// plano e credita a conta pelo e-mail. Idempotente no console (dedupe por
// sale code). Fire-and-forget: NUNCA bloqueia nem derruba a resposta do
// postback principal.
// Status que o console sabe tratar: 'approved' credita; 'refunded'/'chargeback'
// estornam (debita de volta). Demais (cancelado/pendente) não geram crédito.
const CONSOLE_FORWARD_STATUSES = new Set(['approved', 'refunded', 'chargeback']);
async function forwardCreditRechargeToConsole(rawBody, mappedStatus) {
    const url = process.env.CONSOLE_RECHARGE_WEBHOOK_URL;
    if (!url) return;                                   // desligado até configurar a env
    if (!CONSOLE_FORWARD_STATUSES.has(mappedStatus)) return;
    try {
        // Sobrescreve o token com o segredo compartilhado do console (permite
        // fechar o webhook lá sem depender do token do PerfectPay) e anexa o
        // status já mapeado pelo funil (o console usa p/ decidir creditar x estornar).
        const payload = Object.assign({}, rawBody, {
            token: process.env.CONSOLE_RECHARGE_WEBHOOK_TOKEN || process.env.PERFECTPAY_WEBHOOK_TOKEN || rawBody.token,
            bridge_event: mappedStatus,
        });
        const r = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
            signal: AbortSignal.timeout(12000),
        });
        const txt = await r.text().catch(() => '');
        console.log(`💳 CREDIT BRIDGE -> console HTTP ${r.status}: ${txt.slice(0, 200)}`);
    } catch (e) {
        console.error(`💳 CREDIT BRIDGE failed (non-fatal): ${e.message}`);
    }
}

// ==================== MONETIZZE POSTBACK API ====================

const recentPostbacks = [];

const recentPerfectPayWebhooks = [];

// Buffer em memória dos últimos webhooks do Paggins (migração PerfectPay→Paggins).
// Usado só pra inspecionar o payload real numa venda de teste e, depois, montar
// o parsing definitivo (Purchase/CAPI + entrega) espelhando o handler da PerfectPay.
const recentPagginsWebhooks = [];

// Simple test endpoint for postback (no DB) - protected
router.post('/api/postback/test', authenticateToken, requireAdmin, (req, res) => {
    console.log('🧪 Test postback received:', req.body);
    res.json({
        status: 'ok',
        received: req.body,
        keys: Object.keys(req.body || {})
    });
});

// Monetizze postback endpoint (public - no auth, uses token validation)
// Also accepts GET for testing
router.all('/api/postback/monetizze', async (req, res) => {
    // Handle GET request for testing
    if (req.method === 'GET') {
        return res.json({ 
            status: 'ok', 
            message: 'Postback endpoint is working! Use POST to send transaction data.',
            timestamp: new Date().toISOString()
        });
    }
    
    try {
        const rawBody = req.body || {};
        
        console.log('📥 Monetizze Postback received');
        console.log('📥 Content-Type:', req.headers['content-type']);
        console.log('📥 Body keys:', Object.keys(rawBody));
        console.log('📥 Raw body:', JSON.stringify(rawBody).substring(0, 1000));
        
        // ==================== HANDLE FLAT DOT-NOTATION KEYS ====================
        // Monetizze may send data as flat keys with dot notation:
        //   "produto.nome" = "X AI Monitor"
        //   "comprador.email" = "test@email.com"
        // We need to convert these to nested objects
        function unflattenObject(obj) {
            const result = {};
            for (const key of Object.keys(obj)) {
                if (key.includes('.')) {
                    const parts = key.split('.');
                    let current = result;
                    for (let i = 0; i < parts.length - 1; i++) {
                        if (!current[parts[i]] || typeof current[parts[i]] !== 'object') {
                            current[parts[i]] = {};
                        }
                        current = current[parts[i]];
                    }
                    current[parts[parts.length - 1]] = obj[key];
                } else {
                    // Don't overwrite nested objects already built
                    if (result[key] === undefined) {
                        result[key] = obj[key];
                    }
                }
            }
            // Merge non-dot keys that weren't set
            for (const key of Object.keys(obj)) {
                if (!key.includes('.') && result[key] === undefined) {
                    result[key] = obj[key];
                }
            }
            return result;
        }
        
        // Check if body has dot-notation keys (flat format from Monetizze)
        const hasDotKeys = Object.keys(rawBody).some(k => k.includes('.'));
        const body = hasDotKeys ? { ...unflattenObject(rawBody), ...rawBody } : rawBody;
        
        if (hasDotKeys) {
            console.log('📥 Detected flat dot-notation format, converted to nested:', JSON.stringify(body).substring(0, 500));
        }
        
        // Store postback for debugging (also persist to DB)
        try {
            const postbackEntry = {
                timestamp: new Date().toISOString(),
                method: req.method,
                contentType: req.headers['content-type'],
                body: body,
                rawBody: rawBody,
                bodyKeys: Object.keys(rawBody),
                hasDotKeys
            };
            recentPostbacks.unshift(postbackEntry);
            if (recentPostbacks.length > 50) recentPostbacks.pop();
            
            // Persist to database for debugging (non-blocking)
            pool.query(`
                INSERT INTO postback_logs (content_type, body, created_at) 
                VALUES ($1, $2, NOW())
            `, [req.headers['content-type'], JSON.stringify(rawBody)]).catch(err => {
                console.log('Postback log DB error (non-blocking):', err.message);
            });
        } catch (debugErr) {
            console.log('Debug storage error:', debugErr.message);
        }
        
        // Monetizze sends nested objects: produto, venda, comprador, tipoEvento, tipoPostback
        // Extract nested objects safely - handle both nested and flat formats
        const venda = (body.venda && typeof body.venda === 'object') ? body.venda : {};
        const comprador = (body.comprador && typeof body.comprador === 'object') ? body.comprador : {};
        const produto = (body.produto && typeof body.produto === 'object') ? body.produto : {};
        const tipoEvento = (body.tipoEvento && typeof body.tipoEvento === 'object') ? body.tipoEvento : {};
        
        // Transaction ID from chave_unica or venda.codigo - with dot-notation fallbacks
        const chave_unica = body.chave_unica || venda.codigo || body['venda.codigo'] || body['venda[codigo]'] || ('auto_' + Date.now());
        
        // Status code from tipoEvento.codigo (numeric) - this is the actual status
        // tipoEvento.codigo: 1=Aguardando, 2=Aprovada, 3=Cancelada, 4=Reembolso, etc.
        const statusCode = tipoEvento.codigo || body['tipoEvento.codigo'] || body['tipoEvento[codigo]'] || body.status || '2';
        
        // Value - prioritize commission value (valor líquido/comissão) over gross value
        // Monetizze fields: 
        //   venda.comissao or comissao - comissão líquida do produtor/afiliado
        //   venda.valorLiquido - valor líquido após taxas
        //   venda.valorRecebido - valor que será recebido
        //   venda.valor - valor bruto da venda
        const comissao = body.comissao || venda.comissao || body['venda.comissao'] || body['venda[comissao]'] || null;
        const valorLiquido = venda.valorLiquido || body['venda.valorLiquido'] || body['venda[valorLiquido]'] || null;
        const valorRecebido = venda.valorRecebido || body['venda.valorRecebido'] || body['venda[valorRecebido]'] || null;
        const valorBruto = venda.valor || body.valor || body['venda.valor'] || body['venda[valor]'] || '0';
        
        // Use GROSS sale value (valorBruto) for CAPI reporting (Facebook needs the total product price for ROAS)
        // Previously used commission, which underreported revenue to Facebook
        const valor = valorBruto || valorRecebido || valorLiquido || comissao;
        
        // Detect transaction currency. Monetizze sends "venda.moeda" = "USD" for international
        // products (e.g. ZapSpy.AI MZ paid via Apple Pay/Google Pay) and "BRL" otherwise.
        // We MUST honor this so we don't double-convert USD-priced sales as if they were BRL,
        // which previously caused $97 to be reported to Facebook as $17.46 (97 * 0.18).
        // 
        // IMPORTANT: MZ line products (353034-353038, 353040-353044) are ALWAYS priced in USD
        // even if Monetizze doesn't send venda.moeda=USD. Force USD for these products.
        const mzProductCodes = ['353034', '353035', '353037', '353038', '353040', '353042', '353043', '353044'];
        const productCodeStr = String(produto.codigo || body['produto.codigo'] || body['produto[codigo]'] || '');
        const isMZProduct = mzProductCodes.includes(productCodeStr);
        
        // Also detect "Internacional" in venda.plataforma or similar fields
        const vendaPlataforma = (venda.plataforma || body['venda.plataforma'] || '').toLowerCase();
        const isInternational = vendaPlataforma.includes('internacional') || vendaPlataforma.includes('international');
        
        let transactionCurrency = (
            venda.moeda || body['venda.moeda'] || body['venda[moeda]'] || ''
        ).toString().trim().toUpperCase();

        // PerfectPay manda a moeda em currency_enum (1 = BRL, 2 = USD). É a fonte
        // AUTORITATIVA quando venda.moeda vem vazio. SEM isto, venda em USD
        // (enum 2) caía no default BRL e era multiplicada pela taxa (0.18) →
        // subreportava ~82% do valor pra Meta (ex.: $37 -> $6.66). BUG real.
        const ccyEnum = parseInt(body.currency_enum || body['venda.currency_enum'] || (venda && venda.currency_enum) || 0, 10) || 0;

        // Force USD for MZ products and international sales
        if (!transactionCurrency && ccyEnum === 1) {
            transactionCurrency = 'BRL';
        } else if (!transactionCurrency && ccyEnum >= 2) {
            transactionCurrency = 'USD';
            console.log(`💱 Currency: PerfectPay currency_enum=${ccyEnum} → USD (sem conversão)`);
        } else if (!transactionCurrency && (isMZProduct || isInternational)) {
            transactionCurrency = 'USD';
            console.log(`💱 Currency override: MZ product (${productCodeStr}) or International → forcing USD`);
        } else if (!transactionCurrency) {
            transactionCurrency = 'BRL';
        }

        console.log('💰 Value breakdown:', { 
            comissao: comissao || 'N/A', 
            valorLiquido: valorLiquido || 'N/A', 
            valorRecebido: valorRecebido || 'N/A', 
            valorBruto,
            finalValue: valor,
            currency: transactionCurrency,
            isMZProduct,
            isInternational,
            productCode: productCodeStr
        });
        
        // Buyer info from comprador object - with multiple fallbacks for different formats
        const email = comprador.email || body.email || body['comprador.email'] || body['comprador[email]'] || null;
        const telefone = comprador.telefone || body.telefone || body['comprador.telefone'] || body['comprador[telefone]'] || null;
        const nome = comprador.nome || body.nome || body['comprador.nome'] || body['comprador[nome]'] || null;
        
        // Product name from produto.nome - with fallbacks
        const productNameRaw = produto.nome || body['produto.nome'] || body['produto[nome]'] || body.produto_nome || 'Unknown Product';
        const productCode = produto.codigo || body['produto.codigo'] || body['produto[codigo]'] || body.produto_codigo || null;
        
        // Funnel language from venda.idioma
        const idioma = venda.idioma || body['venda.idioma'] || body['venda[idioma]'] || 'en';
        
        // Sale date - prioritize dataInicio (Data Pedido) for consistent ordering with Monetizze UI
        const dataInicioRaw = venda.dataInicio || body['venda.dataInicio'] || body['venda[dataInicio]'] || null;
        const dataFinalizadaRaw = venda.dataFinalizada || body['venda.dataFinalizada'] || body['venda[dataFinalizada]'] || null;
        const dataVenda = dataInicioRaw || dataFinalizadaRaw || venda.dataVenda || body['venda.dataVenda'] || body['venda[dataVenda]'] || 
                          venda.data || body.data || body['venda.data'] || null;
        
        console.log('📥 Extracted:', { 
            chave_unica, 
            statusCode, 
            valor, 
            email: email || 'none', 
            nome: nome || 'none',
            productNameRaw,
            productCode,
            idioma
        });
        
        // Validate postback (optional: check chave_unica against your secret)
        const postbackToken = process.env.MONETIZZE_POSTBACK_TOKEN;
        if (postbackToken && chave_unica !== postbackToken) {
            // Log but still process (Monetizze sends transaction ID as chave_unica)
            console.log('⚠️ Postback token check skipped (chave_unica is transaction ID)');
        }
        
        // Map Monetizze tipoEvento.codigo to our status
        // Based on official docs: https://apidoc.monetizze.com.br/postback/index.html
        // tipoEvento.codigo:
        // 1 = Aguardando pagamento
        // 2 = Finalizada / Aprovada ✅
        // 3 = Cancelada
        // 4 = Devolvida (Reembolso)
        // 5 = Bloqueada
        // 6 = Completa ✅
        // 7 = Abandono de Checkout
        // 101 = Assinatura - Ativa
        // 102 = Assinatura - Inadimplente
        // 103 = Assinatura - Cancelada
        // 104 = Assinatura - Aguardando pagamento
        // 105 = Recuperação Parcelada - Ativa
        // 106 = Recuperação Parcelada - Cancelada
        
        const statusMap = {
            '1': 'pending_payment',
            '2': 'approved',        // Finalizada / Aprovada
            '3': 'cancelled',
            '4': 'refunded',        // Reembolso solicitado pelo cliente
            '5': 'blocked',
            '6': 'approved',        // Completa (also counts as approved)
            '7': 'abandoned_checkout',
            '8': 'chargeback',      // Chargeback (disputa de cartão)
            '9': 'chargeback',      // Chargeback alternativo
            '70': 'tickets',
            '101': 'subscription_active',
            '102': 'subscription_overdue',
            '103': 'subscription_cancelled',
            '104': 'subscription_pending',
            '105': 'recovery_active',
            '106': 'recovery_cancelled',
            '120': 'shipping_update'
        };
        
        // Check for chargeback in description or other fields
        const eventoDescricao = (tipoEvento.descricao || '').toLowerCase();
        let finalStatus = statusMap[String(statusCode)] || 'unknown';
        
        // Detect chargeback from description if not caught by code
        if (eventoDescricao.includes('chargeback') || eventoDescricao.includes('disputa') || eventoDescricao.includes('contestação')) {
            finalStatus = 'chargeback';
        }
        
        // IMPORTANT: Check if sale is actually finalized
        // Monetizze can send status='2' (Finalizada) but without valid dataFinalizada
        // Use dataFinalizadaRaw (which has flat-format fallbacks) instead of venda.dataFinalizada
        const dataFinalizada = dataFinalizadaRaw || '';
        const isFinalized = dataFinalizada && 
                           dataFinalizada !== '0000-00-00 00:00:00' && 
                           dataFinalizada !== '0000-00-00' &&
                           !dataFinalizada.startsWith('0000-00-00');
        
        const statusStr = String(statusCode);
        console.log('🔍 Purchase check:', { statusStr, isFinalized, dataFinalizada: dataFinalizada || '(empty)', dataFinalizadaRaw: dataFinalizadaRaw || '(null)' });
        console.log('🔍 CAPI Decision:', { 
            willSendPurchase: statusStr === '2' || statusStr === '6',
            willSendInitiateCheckout: statusStr === '1' || statusStr === '7',
            statusCode, statusStr, 
            tipoEventoCodigo: tipoEvento.codigo || 'MISSING',
            tipoEventoDesc: tipoEvento.descricao || 'MISSING',
            bodyStatus: body.status || 'MISSING',
            vendaStatus: venda.status || 'MISSING'
        });
        
        // Check venda.status text for additional status info
        // IMPORTANT: NEVER override refunded/chargeback status with approved!
        const vendaStatus = (venda.status || '').toLowerCase();
        const isAlreadyRefundOrChargeback = (finalStatus === 'refunded' || finalStatus === 'chargeback');
        
        if (!isAlreadyRefundOrChargeback) {
            // Only apply venda.status text overrides if status is NOT already refund/chargeback
            if (vendaStatus.includes('cancelada') || vendaStatus.includes('cancel')) {
                finalStatus = 'cancelled';
            } else if (vendaStatus.includes('aguardando') || vendaStatus.includes('pending')) {
                finalStatus = 'pending_payment';
            } else if (vendaStatus.includes('finalizada') || vendaStatus.includes('aprovada')) {
                // If Monetizze says "Finalizada"/"Aprovada" in text, trust it as approved
                // Don't downgrade to pending_payment just because dataFinalizada is missing
                finalStatus = 'approved';
                if (!isFinalized) {
                    console.log(`⚠️ POSTBACK: vendaStatus says "${venda.status}" but dataFinalizada invalid - trusting vendaStatus as approved`);
                }
            } else if (statusStr === '2' || statusStr === '6') {
                // Status code 2/6 = Monetizze confirmed payment - always mark as approved
                finalStatus = 'approved';
                if (!isFinalized) {
                    console.log(`⚠️ POSTBACK: statusCode=${statusStr} (approved) but dataFinalizada invalid - trusting statusCode`);
                }
            }
        } else {
            console.log(`🔒 POSTBACK: Preserving ${finalStatus} status (not overriding with vendaStatus="${venda.status}")`);
        }
        
        // Also check venda.status text for refund/chargeback keywords (may catch additional cases)
        if (vendaStatus.includes('chargeback') || vendaStatus.includes('disputa') || vendaStatus.includes('contestação') || vendaStatus.includes('contestacao')) {
            finalStatus = 'chargeback';
        } else if (vendaStatus.includes('devolvida') || vendaStatus.includes('reembolso') || vendaStatus.includes('reembolsada') || vendaStatus.includes('refund')) {
            finalStatus = 'refunded';
        }
        
        const mappedStatus = finalStatus;
        // Resolve look-alike -> e-mail REAL. O checkout envia um look-alike ao
        // processador; aqui voltamos ao real p/ que transações, leads, entrega
        // (ActiveCampaign) e match do Meta (CAPI) usem sempre o e-mail verdadeiro.
        // No-op quando não há mapeamento (venda sem look-alike).
        let buyerEmail = email;
        try {
            const resolved = await resolveRealEmail(pool, email);
            if (resolved && resolved !== email) {
                console.log(`🔁 [MZ] look-alike resolvido p/ e-mail real`);
                buyerEmail = resolved;
            }
        } catch (e) { console.error('resolveRealEmail (MZ) falhou:', e.message); }
        const buyerPhone = telefone;
        const buyerName = nome;
        const productName = productNameRaw;
        const transactionValue = valor;
        
        console.log('📥 Final values:', { mappedStatus, buyerEmail: buyerEmail || 'none', productName, productCode: productCode || 'none', transactionValue });
        
        // Determine funnel language
        // Monetizze sends venda.idioma ('es', 'pt', 'en' etc)
        // Also check product codes and names as fallback
        // Spanish: Main (349260-349267) + Affiliates (338375, 341452-341454) + MZ line (353040, 353042-353044)
        const spanishProductCodes = ['349260', '349261', '349266', '349267', '338375', '341452', '341453', '341454', '353040', '353042', '353043', '353044'];
        const spanishProductKeywords = ['Infidelidad', 'Recuperación', 'Visión Total', 'VIP Sin Esperas'];
        // English: Main (341972, 349241-349243) + Affiliates (330254, 341443-341448)
        const englishProductCodes = ['341972', '349241', '349242', '349243', '330254', '341443', '341444', '341448'];
        
        let funnelLanguage = 'en'; // default to English
        
        // First check idioma field from Monetizze
        if (idioma === 'es') {
            funnelLanguage = 'es';
        } else if (idioma === 'pt') {
            funnelLanguage = 'pt';
        } else if (productCode && spanishProductCodes.includes(String(productCode))) {
            funnelLanguage = 'es';
        } else if (productName && spanishProductKeywords.some(kw => productName.includes(kw))) {
            funnelLanguage = 'es';
        }
        
        // Identify product type (front/upsell1-7)
        let productType = 'front';
        const productNameLower = (productName || '').toLowerCase();
        // Note: productCodeStr already defined above for MZ detection
        
        // English products - Main: 341972=Front, 349241=UP1, 349242=UP2, 349243=UP3
        //                  - Affiliates: 330254=Front, 341443=UP1, 341444=UP2, 341448=UP3
        //                  - MZ line: 353034=Front (ZapSpy.AI MZ), 353035=UP1 (Vault), 353037=UP2 (Tracker), 353038=UP3 (Instant)
        if (productNameLower.includes('message vault') || ['349241', '341443', '353035', 'PPPBF591', 'PPPBFG5D', 'PPPBFG55'].includes(productCodeStr)) {
            productType = 'upsell1';
        } else if (productNameLower.includes('360') || productNameLower.includes('tracker') || ['349242', '341444', '353037', 'PPPBF592', 'PPPBFG5E', 'PPPBFG56'].includes(productCodeStr)) {
            productType = 'upsell2';
        } else if (productNameLower.includes('instant access') || productNameLower.includes('vip priority') || productNameLower.includes('priority access') || ['349243', '341448', '353038', 'PPPBF593', 'PPPBFG5F', 'PPPBFG57'].includes(productCodeStr)) {
            productType = 'upsell3';
        } else if (productNameLower.includes('invisibility cloak') || productNameLower.includes('invisible mode') || productNameLower.includes('manto invisible') || productNameLower.includes('capa invisible') || ['PPPBF594', 'PPPBFG5G', 'PPPBFG58'].includes(productCodeStr)) {
            productType = 'upsell4';
        } else if (productNameLower.includes('live room') || productNameLower.includes('live access') || productNameLower.includes('live activity') || productNameLower.includes('activity radar') || productNameLower.includes('acceso en vivo') || productNameLower.includes('cámara en vivo') || ['PPPBF595', 'PPPBFG5H', 'PPPBFG59'].includes(productCodeStr)) {
            productType = 'upsell5';
        } else if (productNameLower.includes('multi-device') || productNameLower.includes('multi-profile') || productNameLower.includes('multi profile') || productNameLower.includes('multi-dispositivo') || ['PPPBF596', 'PPPBFG5I', 'PPPBFG5A'].includes(productCodeStr)) {
            productType = 'upsell6';
        } else if (productNameLower.includes('behavior analyst') || productNameLower.includes('analista de comportamiento') || ['PPPBF597', 'PPPBFG5J', 'PPPBFG5B'].includes(productCodeStr)) {
            productType = 'upsell7';
        }
        // Spanish products - Main: 349260=Front, 349261=UP1, 349266=UP2, 349267=UP3
        //                  - Affiliates: 338375=Front, 341452=UP1, 341453=UP2, 341454=UP3
        //                  - MZ line: 353040=Front (Detector Infidelidad MZ), 353042=UP1 (Recuperación), 353043=UP2 (Visión), 353044=UP3 (Sin Esperas)
        else if (productNameLower.includes('recuperación total') || ['349261', '341452', '353042'].includes(productCodeStr)) {
            productType = 'upsell1';
        } else if (productNameLower.includes('visión total') || ['349266', '341453', '353043'].includes(productCodeStr)) {
            productType = 'upsell2';
        } else if (productNameLower.includes('sin esperas') || ['349267', '341454', '353044'].includes(productCodeStr)) {
            productType = 'upsell3';
        }
        // Front products (if none of the upsells matched)
        // English Main: X AI Monitor (341972), Affiliates: (330254), MZ: ZapSpy.AI MZ (353034)
        // Spanish Main: Detector de Infidelidad (349260), Affiliates: (338375), MZ: Detector de Infidelidad MZ (353040)
        
        // Determine funnel source (main vs affiliate vs MZ)
        // NOTE: MZ line is treated as 'main' (not affiliate) since it's our own products with new checkouts
        const affiliateProductCodes = [
            '330254', '341443', '341444', '341448',  // English Affiliates
            '338375', '341452', '341453', '341454'   // Spanish Affiliates
        ];
        const funnelSource = (productCode && affiliateProductCodes.includes(String(productCode))) ? 'affiliate' : 'main';
        
        console.log(`🌐 Funnel language: ${funnelLanguage}, source: ${funnelSource} (product: ${productName}, code: ${productCode}, type: ${productType})`);
        
        // Generate a transaction ID if none provided
        const transactionId = chave_unica || `monetizze_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
        
        // If no email found via standard extraction, try deep scan
        let finalEmail = buyerEmail;
        if (!finalEmail) {
            console.log('⚠️ No buyer email found via standard extraction');
            console.log('⚠️ Available body keys:', Object.keys(rawBody));
            console.log('⚠️ comprador object:', JSON.stringify(comprador));
            console.log('⚠️ Flat email keys:', Object.keys(rawBody).filter(k => k.toLowerCase().includes('email')));
            
            // Deep scan: search all values recursively for an email
            const emailRegex = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/;
            function findEmailInObj(obj) {
                for (const [key, val] of Object.entries(obj)) {
                    if (typeof val === 'string' && emailRegex.test(val)) {
                        return val.match(emailRegex)[0];
                    }
                    if (typeof val === 'object' && val !== null) {
                        const found = findEmailInObj(val);
                        if (found) return found;
                    }
                }
                return null;
            }
            
            finalEmail = findEmailInObj(rawBody);
            if (finalEmail) {
                console.log(`🔍 Found email via deep scan: ${finalEmail}`);
            } else {
                console.log('❌ No email found anywhere in postback data');
                // Log to DB for debugging
                pool.query(`INSERT INTO postback_logs (content_type, body, created_at) VALUES ('ERROR_NO_EMAIL', $1, NOW())`, 
                    [JSON.stringify({ rawKeys: Object.keys(rawBody), rawBody: rawBody })]).catch(() => {});
                return res.status(200).json({ status: 'ok', message: 'No email found, skipped' });
            }
        }
        
        console.log(`💾 Saving transaction: ${transactionId} for ${finalEmail || buyerEmail}`);
        
        // Determine created_at: use real sale date if available, otherwise NOW()
        // Uses parseMonetizzeDate helper to handle both Brazilian (DD/MM/YYYY) and ISO formats
        const saleDate = parseMonetizzeDate(dataVenda);
        console.log(`📅 Sale date: ${saleDate ? saleDate.toISOString() : 'Using NOW()'} (raw: ${dataVenda || 'none'})`);
        
        // ==================== WHATSAPP FROM LEADS (OPTION C) ====================
        // Try to get the correct WhatsApp from leads table (captured in funnel)
        // This is more reliable than phone from Monetizze checkout (users often fill wrong DDI)
        let finalPhone = buyerPhone; // Default to Monetizze phone
        const emailForLeadLookup = finalEmail || buyerEmail;
        
        if (emailForLeadLookup) {
            try {
                const leadResult = await pool.query(
                    `SELECT whatsapp, name FROM leads WHERE LOWER(email) = LOWER($1) ORDER BY created_at DESC LIMIT 1`,
                    [emailForLeadLookup]
                );
                if (leadResult.rows.length > 0 && leadResult.rows[0].whatsapp) {
                    finalPhone = leadResult.rows[0].whatsapp;
                    console.log(`📱 Using WhatsApp from lead: ${finalPhone} (instead of Monetizze: ${buyerPhone || 'none'})`);
                } else {
                    console.log(`📱 No lead WhatsApp found for ${emailForLeadLookup}, using Monetizze phone: ${buyerPhone || 'none'}`);
                }
            } catch (leadErr) {
                console.log(`⚠️ Error looking up lead WhatsApp: ${leadErr.message}`);
            }
        }
        
        // ==================== EXTRACT TRACKING PARAMS (before transaction save) ====================
        // Extract custom tracking params from postback (passed via checkout URL)
        // Monetizze may return these as venda.src, body.vid, UTM params, or flat fields
        const postbackVid = body.vid || venda.vid || body['venda.vid'] || body['venda[vid]'] || 
                           body.zs_vid || venda.zs_vid || null;
        let postbackFbc = body.zs_fbc || venda.zs_fbc || body['venda.zs_fbc'] || body['venda[zs_fbc]'] || null;
        let postbackFbp = body.zs_fbp || venda.zs_fbp || body['venda.zs_fbp'] || body['venda[zs_fbp]'] || null;
        
        // Build fbc from fbclid if zs_fbc not available
        if (!postbackFbc) {
            const postbackFbclid = body.fbclid || venda.fbclid || body['venda.fbclid'] || body['venda[fbclid]'] || null;
            if (postbackFbclid) {
                postbackFbc = `fb.1.${Date.now()}.${postbackFbclid}`;
            }
        }
        
        // Also try to extract vid from UTM fields (Monetizze sometimes maps custom params to UTM fields)
        const utmSource = body.utm_source || venda.utm_source || body['venda.utm_source'] || null;
        const utmContent = body.utm_content || venda.utm_content || body['venda.utm_content'] || null;
        // vid might be passed inside src field as a composite
        const srcField = venda.src || body.src || body['venda.src'] || body['venda[src]'] || '';
        const vidFromSrc = srcField.includes('vid=') ? new URLSearchParams(srcField.split('?').pop()).get('vid') : null;
        
        const resolvedVid = postbackVid || vidFromSrc || null;

        let monetizzeUtmSource = utmSource;
        try {
            const inheritedMz = await inheritMetaAttribution(pool, {
                email: finalEmail || buyerEmail,
                fbc: postbackFbc,
                fbp: postbackFbp,
                utmSource,
                fbclid: body.fbclid || venda.fbclid || null,
            });
            if (inheritedMz.inherited) {
                if (!postbackFbc && inheritedMz.fbc) postbackFbc = inheritedMz.fbc;
                if (!postbackFbp && inheritedMz.fbp) postbackFbp = inheritedMz.fbp;
                if (!monetizzeUtmSource && inheritedMz.utmSource) monetizzeUtmSource = inheritedMz.utmSource;
            }
        } catch (inhErr) {
            console.log(`⚠️ Monetizze inherit attribution: ${inhErr.message}`);
        }
        
        // Store transaction in database with funnel_language and funnel_source
        try {
            await pool.queryRetry(`
                INSERT INTO transactions (
                    transaction_id, email, phone, name, product, value, 
                    monetizze_status, status, raw_data, funnel_language, funnel_source, created_at,
                    fbc, fbp, visitor_id, gclid
                ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, COALESCE($12, NOW()), $13, $14, $15, $16)
                ON CONFLICT (transaction_id) 
                DO UPDATE SET 
                    monetizze_status = $7,
                    status = $8,
                    raw_data = $9,
                    funnel_language = $10,
                    funnel_source = $11,
                    phone = COALESCE($3, transactions.phone),
                    fbc = COALESCE($13, transactions.fbc),
                    fbp = COALESCE($14, transactions.fbp),
                    visitor_id = COALESCE($15, transactions.visitor_id),
                    gclid = COALESCE($16, transactions.gclid),
                    updated_at = NOW()
            `, [
                transactionId,
                finalEmail || buyerEmail,
                finalPhone,
                buyerName,
                productName,
                transactionValue,
                String(statusCode),
                mappedStatus,
                JSON.stringify(req.body),
                funnelLanguage,
                funnelSource,
                saleDate,
                postbackFbc || null,
                postbackFbp || null,
                resolvedVid || null,
                null
            ]);
            console.log(`✅ Transaction saved: ${transactionId}`);
            kickResolveByEmail(pool, finalEmail || buyerEmail);
            // Ponte de créditos: produto de crédito + aprovado -> credita no console.
            if (isCreditProduct(productName, productCode)) {
                forwardCreditRechargeToConsole(req.body, mappedStatus); // fire-and-forget
            }
        } catch (dbError) {
            console.error(`❌ DB ERROR saving transaction: ${dbError.message}`);
            console.error(`❌ DB ERROR details:`, { transactionId, email: finalEmail || buyerEmail, product: productName, value: transactionValue });
            // Log error to postback_logs
            pool.query(`INSERT INTO postback_logs (content_type, body, created_at) VALUES ('DB_ERROR', $1, NOW())`, 
                [JSON.stringify({ error: dbError.message, transactionId, email: finalEmail || buyerEmail, rawBody })]).catch(() => {});
            throw dbError; // Re-throw to be caught by outer catch
        }
        
        // Try to match with existing lead and update status + products
        const emailForLead = finalEmail || buyerEmail;
        if (emailForLead) {
            const purchaseValue = parseFloat(transactionValue) || 0;
            
            // Build product identifier (type + truncated name)
            const productIdentifier = `${productType}:${(productName || '').substring(0, 50)}`;
            
            const leadUpdate = await pool.query(`
                UPDATE leads 
                SET status = CASE 
                    WHEN $1 = 'approved' THEN 'converted'
                    WHEN $1 IN ('cancelled', 'refunded', 'chargeback') AND status != 'converted' THEN 'lost'
                    WHEN $1 = 'pending_payment' AND status NOT IN ('converted', 'lost') THEN 'contacted'
                    ELSE status
                END,
                notes = COALESCE(notes, '') || E'\n[Monetizze] ' || $2 || ' - ' || NOW()::text,
                products_purchased = CASE 
                    WHEN $1 = 'approved' THEN 
                        CASE 
                            WHEN products_purchased IS NULL THEN ARRAY[$4]::TEXT[]
                            WHEN NOT ($4 = ANY(products_purchased)) THEN array_append(products_purchased, $4)
                            ELSE products_purchased
                        END
                    ELSE products_purchased
                END,
                total_spent = CASE 
                    WHEN $1 = 'approved' THEN COALESCE(total_spent, 0) + $5
                    WHEN $1 IN ('refunded', 'chargeback') THEN GREATEST(COALESCE(total_spent, 0) - $5, 0)
                    ELSE total_spent
                END,
                first_purchase_at = CASE 
                    WHEN $1 = 'approved' AND first_purchase_at IS NULL THEN NOW()
                    ELSE first_purchase_at
                END,
                last_purchase_at = CASE 
                    WHEN $1 = 'approved' THEN NOW()
                    ELSE last_purchase_at
                END,
                -- Backfill FB attribution from the postback when the funnel never
                -- captured it (keeps upsell cloaking / CAPI accurate for edge traffic).
                fbc = COALESCE(fbc, $6),
                fbp = COALESCE(fbp, $7),
                utm_source = COALESCE(utm_source, $8),
                utm_content = COALESCE(utm_content, $9),
                visitor_id = COALESCE(visitor_id, $10),
                updated_at = NOW()
                WHERE LOWER(email) = LOWER($3)
                RETURNING id, email, status, products_purchased, total_spent
            `, [mappedStatus, mappedStatus, emailForLead, productIdentifier, purchaseValue,
                postbackFbc || null, postbackFbp || null, utmSource, utmContent, resolvedVid || null]);
            
            if (leadUpdate.rows.length > 0) {
                const lead = leadUpdate.rows[0];
                console.log(`✅ Lead updated: ${emailForLead} -> ${mappedStatus} | Products: ${lead.products_purchased?.join(', ') || 'none'} | Total: R$${lead.total_spent}`);
            } else {
                console.log(`⚠️ No matching lead found for: ${emailForLead}`);
                // Auto-create lead from postback if approved (customer bought without going through lead capture)
                if (mappedStatus === 'approved') {
                    try {
                        // Landing URL: busca o primeiro evento do visitante
                        let _mzLanding = null;
                        if (resolvedVid) {
                            try { const _lr = await pool.query(`SELECT page_url FROM funnel_events WHERE visitor_id = $1 AND page_url IS NOT NULL AND page_url <> '' ORDER BY created_at ASC LIMIT 1`, [resolvedVid]); _mzLanding = _lr.rows[0]?.page_url || null; } catch (_) {}
                        }
                        const newLead = await pool.query(`
                            INSERT INTO leads (email, name, whatsapp, status, funnel_language, funnel_source, 
                                products_purchased, total_spent, first_purchase_at, last_purchase_at, 
                                fbc, fbp, utm_source, utm_content, visitor_id,
                                created_at, updated_at, email_checkout, landing_url)
                            VALUES (LOWER($1), $2, $3, 'converted', $4, $5, 
                                ARRAY[$6]::TEXT[], $7, NOW(), NOW(),
                                $8, $9, $10, $11, $12,
                                NOW(), NOW(), $13, $14)
                            RETURNING id, email
                        `, [emailForLead, buyerName || '', finalPhone || '', funnelLanguage, funnelSource, 
                            productIdentifier, purchaseValue,
                            postbackFbc || null, postbackFbp || null, utmSource, utmContent, resolvedVid || null,
                            emailForLead ? emailLookalike(emailForLead) : null, _mzLanding]);
                        console.log(`✅ New lead auto-created from Monetizze postback: ${emailForLead} (id: ${newLead.rows[0]?.id})`);
                    } catch (insertErr) {
                        console.error(`⚠️ Error auto-creating lead from Monetizze postback: ${insertErr.message}`);
                    }
                }
            }
        }
        
        // ==================== FACEBOOK CONVERSIONS API EVENTS ====================
        // Recarga de crédito: NÃO dispara Purchase (mesmo critério do PerfectPay).
        const skipCreditCapi = isCreditProduct(productName, productCode);
        if (skipCreditCapi) {
            console.log(`🚫 Monetizze credit-recharge (product="${productName}", code=${productCode || '?'}) — skipping Pixel/CAPI/Google Purchase.`);
        }

        if (!skipCreditCapi && (resolvedVid || postbackFbc || postbackFbp)) {
            console.log(`📊 CAPI: Custom tracking params from postback: vid=${resolvedVid || 'none'}, fbc=${postbackFbc ? 'Yes' : 'No'}, fbp=${postbackFbp ? 'Yes' : 'No'}`);
        }
        
        // Try to get enriched data from the lead record (IP, userAgent, fbc, fbp, country, city)
        // Quality score depends heavily on fbc, fbp, ip, user_agent - we need the lead to have them
        // ENHANCED: 5-level fallback matching for maximum attribution coverage
        let leadData = null;
        let matchMethod = 'none';
        const emailForCAPI = finalEmail || buyerEmail;
        
        try {
            // ===== LEVEL 1: Match by email in leads table =====
            if (emailForCAPI) {
                const leadResult = await pool.query(
                    `SELECT ip_address, user_agent, fbc, fbp, gclid, country, country_code, city, state, name, target_gender, whatsapp, visitor_id, funnel_language, referrer 
                     FROM leads WHERE LOWER(email) = LOWER($1) ORDER BY created_at DESC LIMIT 1`,
                    [emailForCAPI]
                );
                if (leadResult.rows.length > 0) {
                    leadData = leadResult.rows[0];
                    matchMethod = 'email';
                }
            }
            
            // ===== LEVEL 2: Match by phone in leads table =====
            if (!leadData && buyerPhone) {
                const digitsOnly = (s) => (s || '').replace(/\D/g, '');
                const buyerDigits = digitsOnly(buyerPhone);
                if (buyerDigits.length >= 10) {
                    const phoneResult = await pool.query(
                        `SELECT ip_address, user_agent, fbc, fbp, gclid, country, country_code, city, state, name, target_gender, whatsapp, visitor_id, funnel_language, referrer 
                         FROM leads 
                         WHERE REGEXP_REPLACE(COALESCE(whatsapp, ''), '\\D', '', 'g') = $1 
                            OR REGEXP_REPLACE(COALESCE(whatsapp, ''), '\\D', '', 'g') LIKE $2 
                         ORDER BY created_at DESC LIMIT 1`,
                        [buyerDigits, '%' + buyerDigits.slice(-10)]
                    );
                    if (phoneResult.rows.length > 0) {
                        leadData = phoneResult.rows[0];
                        matchMethod = 'phone';
                    }
                }
            }
            
            // ===== LEVEL 3: Match by visitor_id in leads table =====
            if (!leadData && resolvedVid) {
                const vidLeadResult = await pool.query(
                    `SELECT ip_address, user_agent, fbc, fbp, gclid, country, country_code, city, state, name, target_gender, whatsapp, visitor_id, funnel_language, referrer 
                     FROM leads WHERE visitor_id = $1 ORDER BY created_at DESC LIMIT 1`,
                    [resolvedVid]
                );
                if (vidLeadResult.rows.length > 0) {
                    leadData = vidLeadResult.rows[0];
                    matchMethod = 'visitor_id_lead';
                }
            }
            
            // ===== LEVEL 4: Match by visitor_id in funnel_events (get fbc/fbp from page visits) =====
            if (!leadData && resolvedVid) {
                const vidEventResult = await pool.query(
                    `SELECT ip_address, user_agent, fbc, fbp 
                     FROM funnel_events 
                     WHERE visitor_id = $1 AND (fbc IS NOT NULL OR fbp IS NOT NULL)
                     ORDER BY created_at DESC LIMIT 1`,
                    [resolvedVid]
                );
                if (vidEventResult.rows.length > 0) {
                    const eventRow = vidEventResult.rows[0];
                    leadData = {
                        ip_address: eventRow.ip_address,
                        user_agent: eventRow.user_agent,
                        fbc: eventRow.fbc,
                        fbp: eventRow.fbp,
                        country_code: null, city: null, state: null,
                        name: buyerName, target_gender: null,
                        whatsapp: buyerPhone, visitor_id: resolvedVid,
                        funnel_language: funnelLanguage, referrer: null
                    };
                    matchMethod = 'visitor_id_events';
                }
            }
            
            // ===== LEVEL 4B: Match by visitor_id in capi_event_logs (first PageView fbc/fbp) =====
            if (!leadData && resolvedVid) {
                const capiResult = await pool.query(
                    `SELECT ip_address, user_agent, fbc, fbp 
                     FROM capi_event_logs 
                     WHERE visitor_id = $1 AND (fbc IS NOT NULL OR fbp IS NOT NULL)
                     ORDER BY created_at ASC LIMIT 1`,
                    [resolvedVid]
                );
                if (capiResult.rows.length > 0) {
                    const row = capiResult.rows[0];
                    leadData = {
                        ip_address: row.ip_address,
                        user_agent: row.user_agent,
                        fbc: row.fbc,
                        fbp: row.fbp,
                        country_code: null, city: null, state: null,
                        name: buyerName, target_gender: null,
                        whatsapp: buyerPhone, visitor_id: resolvedVid,
                        funnel_language: funnelLanguage, referrer: null
                    };
                    matchMethod = 'visitor_id_capi_logs';
                }
            }

            // ===== LEVEL 4C: Match by visitor_id or email in mymoney_leads (Cash Club) =====
            if (!leadData && (resolvedVid || emailForCAPI)) {
                try {
                    const mmQ = resolvedVid
                        ? await pool.query(`SELECT ip, user_agent, fbc, fbp, visitor_id FROM mymoney_leads WHERE visitor_id = $1 ORDER BY created_at DESC LIMIT 1`, [resolvedVid])
                        : await pool.query(`SELECT ip, user_agent, fbc, fbp, visitor_id FROM mymoney_leads WHERE LOWER(email) = LOWER($1) ORDER BY created_at DESC LIMIT 1`, [emailForCAPI]);
                    if (mmQ.rows.length > 0) {
                        const mm = mmQ.rows[0];
                        leadData = {
                            ip_address: mm.ip, user_agent: mm.user_agent,
                            fbc: mm.fbc, fbp: mm.fbp,
                            country_code: null, city: null, state: null,
                            name: buyerName, target_gender: null,
                            whatsapp: buyerPhone, visitor_id: mm.visitor_id || resolvedVid,
                            funnel_language: funnelLanguage, referrer: null
                        };
                        matchMethod = 'mymoney_leads';
                    }
                } catch (_) { /* tabela pode não existir ainda */ }
            }

            // ===== LEVEL 5: Match by IP address in funnel_events (last 48h) =====
            if (!leadData) {
                const clientIp = req.headers['x-forwarded-for']?.split(',')[0] || req.ip;
                // Only try IP matching if we have a real IP (not localhost)
                if (clientIp && clientIp !== '127.0.0.1' && clientIp !== '::1') {
                    // Try to find a recent funnel event from the same IP
                    const ipEventResult = await pool.query(
                        `SELECT ip_address, user_agent, fbc, fbp, visitor_id 
                         FROM funnel_events 
                         WHERE ip_address = $1 AND (fbc IS NOT NULL OR fbp IS NOT NULL)
                         AND created_at > NOW() - INTERVAL '48 hours'
                         ORDER BY created_at DESC LIMIT 1`,
                        [clientIp]
                    );
                    if (ipEventResult.rows.length > 0) {
                        const eventRow = ipEventResult.rows[0];
                        leadData = {
                            ip_address: eventRow.ip_address,
                            user_agent: eventRow.user_agent,
                            fbc: eventRow.fbc,
                            fbp: eventRow.fbp,
                            country_code: null, city: null, state: null,
                            name: buyerName, target_gender: null,
                            whatsapp: buyerPhone, visitor_id: eventRow.visitor_id,
                            funnel_language: funnelLanguage, referrer: null
                        };
                        matchMethod = 'ip_events';
                    }
                }
            }
            
            // ===== LEVEL 6: Use fbc/fbp from checkout URL params (passed via Monetizze) =====
            if (!leadData && (postbackFbc || postbackFbp)) {
                leadData = {
                    ip_address: null,
                    user_agent: null,
                    fbc: postbackFbc,
                    fbp: postbackFbp,
                    country_code: null, city: null, state: null,
                    name: buyerName, target_gender: null,
                    whatsapp: buyerPhone, visitor_id: resolvedVid,
                    funnel_language: funnelLanguage, referrer: null
                };
                matchMethod = 'postback_params';
            }
            
            // ===== ENRICHMENT: If lead found but missing fbc/fbp, try to fill from other sources =====
            if (leadData && (!leadData.fbc || !leadData.fbp)) {
                // Try postback params first
                if (!leadData.fbc && postbackFbc) leadData.fbc = postbackFbc;
                if (!leadData.fbp && postbackFbp) leadData.fbp = postbackFbp;
                
                // Try funnel_events by visitor_id
                if ((!leadData.fbc || !leadData.fbp) && leadData.visitor_id) {
                    const enrichResult = await pool.query(
                        `SELECT fbc, fbp FROM funnel_events 
                         WHERE visitor_id = $1 AND (fbc IS NOT NULL OR fbp IS NOT NULL)
                         ORDER BY created_at DESC LIMIT 1`,
                        [leadData.visitor_id]
                    );
                    if (enrichResult.rows.length > 0) {
                        if (!leadData.fbc && enrichResult.rows[0].fbc) leadData.fbc = enrichResult.rows[0].fbc;
                        if (!leadData.fbp && enrichResult.rows[0].fbp) leadData.fbp = enrichResult.rows[0].fbp;
                        console.log(`📊 CAPI: Enriched lead with fbc/fbp from funnel_events (visitor_id: ${leadData.visitor_id})`);
                    }
                }
                // Try capi_event_logs by visitor_id (captures fbc/fbp from first PageView)
                if ((!leadData.fbc || !leadData.fbp) && leadData.visitor_id) {
                    const capiEnrich = await pool.query(
                        `SELECT fbc, fbp, ip_address, user_agent FROM capi_event_logs 
                         WHERE visitor_id = $1 AND (fbc IS NOT NULL OR fbp IS NOT NULL)
                         ORDER BY created_at ASC LIMIT 1`,
                        [leadData.visitor_id]
                    );
                    if (capiEnrich.rows.length > 0) {
                        if (!leadData.fbc && capiEnrich.rows[0].fbc) leadData.fbc = capiEnrich.rows[0].fbc;
                        if (!leadData.fbp && capiEnrich.rows[0].fbp) leadData.fbp = capiEnrich.rows[0].fbp;
                        if (!leadData.ip_address && capiEnrich.rows[0].ip_address) leadData.ip_address = capiEnrich.rows[0].ip_address;
                        if (!leadData.user_agent && capiEnrich.rows[0].user_agent) leadData.user_agent = capiEnrich.rows[0].user_agent;
                        console.log(`📊 CAPI: Enriched lead with fbc/fbp from capi_event_logs (visitor_id: ${leadData.visitor_id})`);
                    }
                }
            }
            
            if (leadData) {
                console.log(`📊 CAPI: Lead matched via [${matchMethod}] - IP=${leadData.ip_address ? 'Yes' : 'No'}, UA=${leadData.user_agent ? 'Yes' : 'No'}, fbc=${leadData.fbc ? 'Yes' : 'No'}, fbp=${leadData.fbp ? 'Yes' : 'No'}, Country=${leadData.country_code || 'No'}, Gender=${leadData.target_gender || 'No'}, VisitorID=${leadData.visitor_id || 'No'}`);
            } else {
                console.log(`📊 CAPI: No lead found after all 6 fallback levels. Purchase will be sent with minimal parameters.`);
            }
        } catch (leadErr) {
            console.error('⚠️ Error fetching lead data for CAPI:', leadErr.message);
        }

        // Funil de Instagram grava em insta_stalker_leads (não em `leads`): completa
        // cidade/estado/gênero-do-alvo/IP que os matches acima não enxergam.
        try { leadData = await enrichLeadFromInsta(leadData, { email: emailForCAPI, visitorId: resolvedVid }); } catch (_e) {}
        
        // User data for Facebook CAPI - enriched with lead data (more params = better match quality)
        const fbUserData = {
            email: emailForCAPI,
            phone: leadData?.whatsapp || finalPhone || buyerPhone,  // Prefer WhatsApp from lead (has country code)
            firstName: fullerNamePP(leadData?.name, buyerName),
            // Add enriched data from lead record
            ip: leadData?.ip_address || null,
            userAgent: leadData?.user_agent || null,
            fbc: postbackFbc || leadData?.fbc || null,
            fbp: postbackFbp || leadData?.fbp || null,
            country: leadData?.country_code || null,
            city: leadData?.city || null,
            state: leadData?.state || null,  // State/province for better matching
            // Gênero do comprador = oposto do alvo que ele informou no funil.
            gender: genderFromTarget(leadData?.target_gender),
            externalId: leadData?.visitor_id || null,  // Cross-device tracking
            referrer: leadData?.referrer || null  // HTTP referrer for attribution
        };
        // Completa cidade/estado pelo IP quando o lead não tinha.
        await fillGeoFromIP(fbUserData);
        
        // Check if this is a new or returning customer
        // BUGFIX: exclude the CURRENT transaction (already inserted into transactions above) so the
        // first-ever purchase is correctly classified as 'new_customer_to_business'. Without the
        // transaction_id != $2 filter, the current transaction is counted and every buyer is marked
        // as 'existing_customer_to_business'.
        let customerSegmentation = 'new_customer_to_business';
        if (emailForCAPI) {
            try {
                const prevPurchases = await pool.query(
                    `SELECT COUNT(*) as count FROM transactions WHERE LOWER(email) = LOWER($1) AND status = 'approved' AND transaction_id != $2`,
                    [emailForCAPI, transactionId]
                );
                if (parseInt(prevPurchases.rows[0]?.count || 0) > 0) {
                    customerSegmentation = 'existing_customer_to_business';
                }
            } catch (segErr) {
                // Non-blocking
            }
        }
        
        // Convert Monetizze value to USD so pixel and Facebook see one currency (same as frontend).
        // CRITICAL: Only convert when Monetizze tells us the sale is in BRL. International products
        // (venda.moeda === "USD") already arrive in dollars and MUST NOT be re-converted, otherwise
        // we underreport revenue to Facebook by ~82% (e.g. $97 -> $17.46).
        const brlToUsdRate = parseFloat(process.env.CONVERSION_BRL_TO_USD || '0.18');
        const rawValue = parseFloat(transactionValue) || 0;
        const isUSDSale = transactionCurrency === 'USD';
        const valueUSD = isUSDSale
            ? Math.round(rawValue * 100) / 100
            : Math.round((rawValue * brlToUsdRate) * 100) / 100;
        if (rawValue > 0) {
            if (isUSDSale) {
                console.log(`📤 CAPI: Sale already in USD (${transactionCurrency}) → keeping $${valueUSD}`);
            } else {
                console.log(`📤 CAPI: Converting R$${rawValue} → $${valueUSD} USD (rate ${brlToUsdRate})`);
            }
        }

        // Custom data for Facebook CAPI - enriched with all available data (USD = same as frontend pixel)
        const fbCustomData = {
            content_name: productName,
            content_ids: [productCode || chave_unica],
            content_type: 'product',
            content_category: productType || 'digital_product',  // Product category
            value: valueUSD,
            currency: 'USD',
            order_id: chave_unica,  // Transaction ID for tracking
            num_items: 1,  // Number of items
            customer_segmentation: customerSegmentation  // New vs returning customer
        };
        
        // Build event_source_url based on funnel language AND source
        // MUST match the domain where the pixel fires (frontend uses window.location.href)
        let eventSourceUrl;
        if (funnelSource === 'perfectpay') {
            eventSourceUrl = funnelLanguage === 'es' 
                ? 'https://go.zappdetect.com/espanhol/' 
                : funnelLanguage === 'pt'
                ? 'https://go.zappdetect.com/portugues/'
                : funnelLanguage === 'fr'
                ? 'https://go.zappdetect.com/frances/'
                : funnelLanguage === 'it'
                ? 'https://go.zappdetect.com/italiano/'
                : funnelLanguage === 'de'
                ? 'https://go.zappdetect.com/alemao/'
                : 'https://go.zappdetect.com/ingles/';
        } else if (funnelSource === 'affiliate') {
            eventSourceUrl = funnelLanguage === 'es' 
                ? 'https://afiliado.whatstalker.com/espanhol/' 
                : 'https://afiliado.whatstalker.com/ingles/';
        } else {
            eventSourceUrl = funnelLanguage === 'es' 
                ? 'https://espanhol.zappdetect.com/' 
                : funnelLanguage === 'pt'
                ? 'https://portugues.zappdetect.com/'
                : funnelLanguage === 'fr'
                ? 'https://go.zappdetect.com/frances/'
                : funnelLanguage === 'it'
                ? 'https://go.zappdetect.com/italiano/'
                : funnelLanguage === 'de'
                ? 'https://go.zappdetect.com/alemao/'
                : 'https://ingles.zappdetect.com/';
        }
        
        // Generate event_id for deduplication (transaction-based)
        // For Purchase: use SAME event_id for status 2 and 6 to prevent Facebook counting twice
        const eventId = `monetizze_${chave_unica}_${statusCode}`;
        const purchaseEventIdFixed = `monetizze_${chave_unica}_purchase`; // Status-agnostic for dedup
        
        try {
            // statusStr already defined above (before isFinalized check)
            if (skipCreditCapi) {
                // Purchase/Refund CAPI skipped — credit recharge is not a funnel sale
            } else {
            
            // Options with language for correct pixel selection
            // Include actual sale time so Facebook gets the correct event_time
            const capiOptions = { language: funnelLanguage, eventTime: saleDate || null };
            // Produto do funil de Instagram -> Purchase vai para o pixel dedicado GRAM SPY.
            if (isInstaProduct(productName, productCode)) {
                // Pixel dedicado POR IDIOMA quando configurado (INSTA_PIXEL_ID_<LANG> +
                // INSTA_PIXEL_TOKEN_<LANG>); senao cai no GRAM SPY - 2026 (EN) padrao.
                // Assim cada campanha (ex.: PT) reporta no proprio pixel/conta de anuncios.
                const instaLang = String(funnelLanguage || 'en').toUpperCase();
                const instaPixelId = process.env['INSTA_PIXEL_ID_' + instaLang] || (INSTA_PIXELS.en && INSTA_PIXELS.en.id);
                const instaPixelToken = process.env['INSTA_PIXEL_TOKEN_' + instaLang] || (INSTA_PIXELS.en && INSTA_PIXELS.en.token);
                if (instaPixelId && instaPixelToken) {
                    capiOptions.pixelIds = [instaPixelId];
                    capiOptions.accessToken = instaPixelToken;
                    console.log(`📸 Insta product (${instaLang}) -> routing CAPI to pixel ${instaPixelId}`);
                }
            }
            applyTinderCapiPixel(capiOptions, productName, productCode);

            // Pixel próprio do DOMÍNIO de origem (gestor com pixel — ex.: zapstalker,
            // onde o produtor tem produtos próprios). O postback não traz o host, então
            // resolvemos pelo visitor_id (sck/src) → funnel_events.page_url. Se o host
            // tem pixel próprio, o Purchase/Refund vai pra ele (senão fica no padrão).
            // DOMÍNIO de ORIGEM da venda.
            // 1) `aff_host` carimbado pelo checkout do funil no metadata: é o host onde
            //    o anúncio pousou e a fonte mais confiável — existe mesmo quando o
            //    visitante nunca gerou evento de funil.
            // 2) Fallback: o postback não traz o host, então resolvemos pelo visitor_id
            //    (sck/src) → funnel_events.page_url.
            // Se o host tem pixel próprio, o Purchase/Refund vai pra ele (senão, padrão).
            try {
                const _mdHost = (typeof metadata !== 'undefined' && metadata) || body.metadata || {};
                const _carimbo = String((_mdHost.aff_host || _mdHost.affHost) || '').trim().toLowerCase();
                if (_carimbo) {
                    const domId = require('../services/afiliado-dominio').aplicarNoCapi(capiOptions, _carimbo);
                    if (domId) {
                        eventSourceUrl = `https://${_carimbo}/`;
                        console.log(`📸 aff_host carimbado ${_carimbo} -> Purchase no pixel ${domId}`);
                    }
                }
            } catch (_carimbo) { /* fail-open */ }
            // Mapa produto → pixel declarado pelo afiliado (popup): fallback
            // determinístico quando não há aff_host carimbado nem visitante.
            try {
                const _mdPx = (typeof metadata !== 'undefined' && metadata) || body.metadata || {};
                const _carimboPx = String((_mdPx.aff_host || _mdPx.affHost) || '').trim().toLowerCase();
                const _semHost = !_carimboPx || !require('../services/afiliado-dominio').aplicarNoCapi({}, _carimboPx);
                if (_semHost) {
                    const _commPx = Array.isArray(body.commission)
                        ? (body.commission.find((c) => c && (c.affiliation_type_enum_key === 'affiliate' || String(c.affiliation_type_enum) === '5')) || {}).affiliation_code
                        : null;
                    const _srcPx = (_mdPx.src || _mdPx.ref || _commPx || '').toString().trim().toUpperCase();
                    const _pcodePx = String(productCode || (body.plan && body.plan.code) || '').toUpperCase();
                    if (_srcPx && (_pcodePx || productName)) {
                        const _dono = await pool.query(
                            `SELECT email FROM afiliado_codigos WHERE codigo = $1 LIMIT 1`, [_srcPx]
                        ).catch(() => ({ rows: [] }));
                        const _emailAf = _dono.rows[0] ? String(_dono.rows[0].email || '') : '';
                        if (_emailAf) {
                            const _m = await require('../services/afiliado-produto-pixel').pixelDoProduto(_emailAf, _pcodePx, productName, (body.plan && body.plan.name) || null);
                            if (_m) {
                                capiOptions.pixelIds = [_m.pixel_id];
                                capiOptions.accessToken = _m.pixel_token;
                                capiOptions.pixelName = 'pixel do produto';
                                eventSourceUrl = `https://${_m.host}/`;
                                console.log(`📸 mapa produto ${_pcodePx} -> ${_emailAf} -> ${_m.host} -> pixel ${_m.pixel_id}`);
                            }
                        }
                    }
                }
            } catch (_mapaPx) { /* fail-open */ }
            try {
                const _vid = (typeof postbackVid !== 'undefined' && postbackVid) || (typeof resolvedVid !== 'undefined' && resolvedVid) || null;
                if (_vid) {
                    const gd = require('../services/gestor-domains');
                    // Varre as ÚLTIMAS page_urls do visitante e usa a 1ª que resolve um
                    // pixel de domínio. Antes pegava só a MAIS recente (LIMIT 1): se o
                    // último evento caísse num host sem pixel (ex.: go.zappdetect.com),
                    // o Purchase do zapstalker voltava pro pixel global. Agora é robusto.
                    const ev = await pool.query(
                        `SELECT page_url FROM funnel_events
                          WHERE visitor_id = $1 AND page_url IS NOT NULL AND page_url LIKE 'http%' AND page_url NOT ILIKE '%/upsell/%'
                          ORDER BY created_at DESC LIMIT 10`, [_vid]).catch(() => ({ rows: [] }));
                    const lang = String(funnelLanguage || 'en').toLowerCase();
                    for (const row of ev.rows) {
                        let u; try { u = new URL(row.page_url); } catch (_) { continue; }
                        // Página de UPSELL (pós-compra) não decide o pixel: o Purchase é do
                        // pixel do domínio do FRONT, onde o anúncio pousou. Upsells em outro
                        // domínio com pixel próprio (ex.: oakandtruth) desviavam o Purchase
                        // pro pixel errado e a campanha não enxergava a venda.
                        if (/\/upsell\//i.test(u.pathname)) continue;
                        // NoVSL (novsl.lovetrackinsta.com): não é gestor nem afiliado,
                        // mas o event_source_url precisa refletir o domínio real do
                        // funil. O pixel já foi resolvido por isInstaProduct() acima.
                        if (u.hostname.endsWith('lovetrackinsta.com')) {
                            eventSourceUrl = row.page_url;
                            console.log(`📸 NoVSL domínio ${u.hostname} -> event_source_url atualizado`);
                            break;
                        }
                        try {
                            const domId = require('../services/afiliado-dominio').aplicarNoCapi(capiOptions, u.hostname);
                            if (domId) {
                                eventSourceUrl = row.page_url;
                                console.log(`📸 Domínio do afiliado ${u.hostname} -> Purchase no pixel ${domId}`);
                                break;
                            }
                        } catch (_dom) { /* fail-open */ }
                        const isInsta = u.pathname.includes('/instagram/');
                        const rota = isInsta ? `/instagram/${lang}` : `/whatsapp/${lang}`;
                        // AFILIADO: venda de Instagram num host de afiliado (tryfidelo) manda o
                        // Purchase pro pixel GRAM ANTIGO do idioma — o mesmo que o navegador/CAPI
                        // do funil dispara lá. Gated por host; só age se o token legado estiver em
                        // env (senão cai no padrão do produtor abaixo). Produtor nunca é tocado.
                        if (isInsta) {
                            try {
                                const affPix = require('../services/affiliate-pixel');
                                if (affPix.isAffiliateHost(u.hostname)) {
                                    const ap = affPix.affiliatePixel(lang);
                                    if (ap && ap.id && ap.token) {
                                        capiOptions.pixelIds = [ap.id];
                                        capiOptions.accessToken = ap.token;
                                        capiOptions.pixelName = 'GRAM afiliado';
                                        eventSourceUrl = row.page_url;
                                        console.log(`📸 Afiliado ${u.hostname} -> Purchase no pixel antigo ${ap.id}`);
                                        break;
                                    }
                                }
                            } catch (_e) { /* fail-open */ }
                        }
                        const px = gd.pixelForRequest(u.hostname, rota);
                        if (px && px.id && px.token) {
                            capiOptions.pixelIds = [px.id];
                            capiOptions.accessToken = px.token;
                            capiOptions.pixelName = px.name || null;
                            capiOptions.extraPixels = gd.extraPixelsForRequest(u.hostname, rota);
                            // Passa a page_url REAL como event_source_url: o
                            // sanitizeEventSourceUrl decide (domínio real + caminho
                            // neutro p/ hosts na allowlist tipo zapstalker; senão
                            // go.zappdetect). Recupera atribuição do Purchase.
                            eventSourceUrl = row.page_url;
                            console.log(`📸 Domínio ${u.hostname} -> CAPI no pixel próprio ${px.id}${px.name ? ' (' + px.name + ')' : ''}`);
                            break;
                        }
                    }
                }
            } catch (_e) { /* fail-open: mantém o pixel resolvido acima */ }

            // Pixel por BM (escopado): o lead guardou ad_pixel (do ?px do anúncio).
            // Se for um id válido no pool, o Purchase/Refund vai pro pixel daquela BM.
            try {
                const _vidPx = (typeof postbackVid !== 'undefined' && postbackVid) || (typeof resolvedVid !== 'undefined' && resolvedVid) || null;
                if (_vidPx) {
                    const pxPool = require('../services/cloak-pixel-pool');
                    const lr = await pool.query(`SELECT ad_pixel FROM (SELECT ad_pixel, created_at FROM leads WHERE visitor_id = $1 AND ad_pixel IS NOT NULL AND ad_pixel <> '' UNION ALL SELECT ad_pixel, created_at FROM insta_stalker_leads WHERE visitor_id = $1 AND ad_pixel IS NOT NULL AND ad_pixel <> '') x ORDER BY created_at DESC LIMIT 1`, [_vidPx]).catch(() => ({ rows: [] }));
                    const _pxFunnel = (typeof isInstaProduct === 'function' && isInstaProduct(productName, productCode)) ? 'instagram' : 'whatsapp';
                    const pxp = pxPool.resolve(lr.rows[0] && lr.rows[0].ad_pixel, _pxFunnel);
                    if (pxp && pxp.id && pxp.token) {
                        capiOptions.pixelIds = [pxp.id];
                        capiOptions.accessToken = pxp.token;
                        capiOptions.pixelName = pxp.name || null;
                        console.log(`📸 BM px ${pxp.id} (${pxp.name || '-'}) -> CAPI`);
                    }
                }
            } catch (_e2) { /* fail-open */ }

            if (applyVireonCapiPixel(capiOptions, productName, productCode, body)) {
                if (!/\/dfc(\/|$)/i.test(eventSourceUrl) && !/vireon/i.test(eventSourceUrl)) {
                    eventSourceUrl = 'https://vireonprotocol.pro/dfc/';
                }
                console.log(`📸 Vireon -> CAPI no pixel do /dfc`);
            }
            
            // Status 7 and 1: InitiateCheckout is already sent by the frontend (Browser Pixel + CAPI)
            // with proper event_id deduplication. Sending it again here from the postback would create
            // DUPLICATE events in the Ads Manager because the event_ids are different.
            // The frontend sends: Browser Pixel + CAPI (same eventID = 1 event after dedup)
            // If we also send here: CAPI with different eventID = Facebook counts as a 2nd event
            if (statusStr === '7' || statusStr === '1') {
                console.log(`ℹ️ Status ${statusStr}: InitiateCheckout NOT sent via postback (already sent by frontend to avoid duplicates)`);
            }
            
            // Status 2 or 6 = Aprovada/Completa -> DELAYED Purchase event
            // IMPORTANT: We delay sending CAPI Purchase by 30 seconds to give the enrichPurchase
            // mechanism (from upsell page) time to provide fbc/fbp data.
            // Flow: Postback arrives → transaction saved → buyer redirected to upsell → 
            //       enrichPurchase captures _fbc/_fbp from browser → sends to backend →
            //       backend updates transaction/lead → THEN the delayed catch-up sends CAPI with fbc/fbp
            // If enrichPurchase arrives within 30s, it triggers an IMMEDIATE catch-up (faster than the delay)
            if (statusStr === '2' || statusStr === '6') {
                
                // DEDUP CHECK: Skip if we already sent a Purchase for this transaction
                let alreadySent = false;
                try {
                    const dupCheck = await pool.query(
                        `SELECT id FROM capi_purchase_logs WHERE transaction_id = $1 AND capi_success = true LIMIT 1`,
                        [chave_unica]
                    );
                    alreadySent = dupCheck.rows.length > 0;
                } catch (dupErr) {
                    // Non-blocking - if check fails, proceed with delayed send
                }
                
                if (alreadySent) {
                    console.log(`⚠️ CAPI: Purchase already sent for transaction ${chave_unica} (status ${statusStr}) - SKIPPING to avoid duplicate`);
                } else if (await alreadyBoughtThisUpsell(pool, {
                    email: emailForCAPI,
                    productName,
                    productCode,
                    productType,
                    currentTransactionId: chave_unica,
                })) {
                    console.log(`🚫 Monetizze CAPI: Repeat upsell ${productType} for ${emailForCAPI} — skipping Purchase (already bought this SKU)`);
                    await markCapiSkipped(pool, {
                        transactionId: chave_unica, email: emailForCAPI, productName,
                        funnelLanguage, funnelSource, reason: 'skipped_repeat_upsell',
                    });
                } else if (!hasPaidMetaSignal({
                    fbc: fbUserData.fbc,
                    fbclid: body.fbclid || venda.fbclid || null,
                    utmSource: monetizzeUtmSource,
                })) {
                    console.log(`🚫 Monetizze CAPI: Purchase skipped for ${chave_unica} — no paid Meta signal (email/organic). Aligns with Utmify.`);
                    await markCapiSkipped(pool, {
                        transactionId: chave_unica, email: emailForCAPI, productName,
                        funnelLanguage, funnelSource, reason: 'skipped_not_meta',
                    });
                } else {
                    if (!isFinalized) {
                        console.log(`⚠️ Status ${statusStr} but dataFinalizada invalid (${dataFinalizada || 'empty'}) - Purchase will still be processed`);
                    }

                    const delayedTxId = chave_unica;
                    const delayedEmail = emailForCAPI;
                    // FAST PATH: when the postback already carries fbc/fbp (zs_fbc/zs_fbp) or we matched a
                    // lead that has them, there is no reason to wait for enrichPurchase. The delayed
                    // catch-up is throttled (concurrency lock + 30s min interval) and often only fires on
                    // the next periodic cron (~15 min later), so we send the Purchase to Facebook RIGHT NOW.
                    const hasFbData = !!(fbUserData.fbc || fbUserData.fbp) && valueUSD > 0;

                    if (hasFbData) {
                        // Funis BR (pixel dedicado BR, ex.: instatrack/zaptrack): Purchase
                        // em BRL com o valor real em R$ — sem conversão pra USD. Casa com a
                        // página e o InitiateCheckout (R$). Escopo: só quando o pixel final
                        // é o BR. Ajustável por env CAPI_BRL_PIXELS.
                        try {
                            const brlPixels = (process.env.CAPI_BRL_PIXELS || '1814732729676697')
                                .split(',').map(s => s.trim()).filter(Boolean);
                            const finalPixel = String((capiOptions.pixelIds && capiOptions.pixelIds[0]) || '');
                            if (finalPixel && brlPixels.includes(finalPixel)) {
                                fbCustomData.value = Math.round(rawValue * 100) / 100;
                                fbCustomData.currency = 'BRL';
                                console.log(`💱 CAPI: pixel BR ${finalPixel} -> Purchase em R$${fbCustomData.value} (BRL, sem conversão)`);
                            }
                        } catch (_eBRL) { /* fail-open: mantém USD */ }
                        console.log(`⚡ CAPI: fbc/fbp present for ${delayedTxId} (${delayedEmail}) - sending Purchase IMMEDIATELY (fbc=${fbUserData.fbc ? 'Yes' : 'No'}, fbp=${fbUserData.fbp ? 'Yes' : 'No'}, match=${matchMethod})`);
                        try {
                            const purchaseResults = await sendToFacebookCAPI('Purchase', fbUserData, fbCustomData, eventSourceUrl, purchaseEventIdFixed, capiOptions);
                            const firstResult = purchaseResults[0] || {};
                            const capiSuccess = firstResult.success === true;
                            const fbEventsReceived = firstResult.result?.events_received || 0;
                            const pixelId = firstResult.pixel || '';
                            const pixelName = capiOptions.pixelName || pixelNameForId(pixelId) || (funnelLanguage === 'es' ? 'PIXEL SPY ESPANHOL' : '[PABLO NOVO] - [SPY INGLES]');

                            console.log(`⚡ CAPI: Immediate Purchase result for ${delayedEmail}: ${capiSuccess ? '✅ SUCCESS' : '❌ FAILED'} (events_received: ${fbEventsReceived})`);

                            // Log it so the catch-up/cron won't resend (ON CONFLICT keeps dedup safe)
                            try {
                                await pool.query(`
                                    INSERT INTO capi_purchase_logs (
                                        transaction_id, email, product, value, currency,
                                        funnel_language, funnel_source, event_source_url, event_id,
                                        pixel_id, pixel_name,
                                        has_email, has_fbc, has_fbp, has_ip, has_user_agent,
                                        has_external_id, has_country, has_phone, lead_found,
                                        capi_success, capi_response, fb_events_received, match_method
                                    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24)
                                    ON CONFLICT (transaction_id) DO NOTHING
                                `, [
                                    chave_unica, emailForCAPI, productName,
                                    fbCustomData.value, fbCustomData.currency,
                                    funnelLanguage, funnelSource, eventSourceUrl, purchaseEventIdFixed,
                                    pixelId, pixelName,
                                    !!emailForCAPI, !!fbUserData.fbc, !!fbUserData.fbp, !!fbUserData.ip, !!fbUserData.userAgent,
                                    !!fbUserData.externalId, !!fbUserData.country, !!fbUserData.phone, !!leadData,
                                    capiSuccess, JSON.stringify(purchaseResults), fbEventsReceived, matchMethod
                                ]);
                            } catch (logErr) {
                                console.error(`CAPI: Error saving immediate Purchase log for ${chave_unica}:`, logErr.message);
                            }
                        } catch (sendErr) {
                            console.error(`CAPI: Immediate Purchase send error for ${chave_unica}:`, sendErr.message);
                        }

                        // TikTok Events API — fire-and-forget, nunca bloqueia o Meta CAPI
                        try {
                            const _ttDom = require('../services/afiliado-dominio').aplicarTiktok(
                                (() => { try { return new URL(eventSourceUrl).hostname; } catch(_){ return ''; } })()
                            );
                            if (_ttDom) {
                                const _ttEvt = require('../services/tiktok-events');
                                _ttEvt.sendPurchase({
                                    pixelId: _ttDom.pixelId, accessToken: _ttDom.accessToken,
                                    transactionId: chave_unica, email: emailForCAPI,
                                    phone: fbUserData.phone, value: fbCustomData.value,
                                    currency: fbCustomData.currency, url: eventSourceUrl,
                                    ip: fbUserData.ip, userAgent: fbUserData.userAgent,
                                    externalId: fbUserData.externalId,
                                }).then(r => console.log(`🎵 TikTok: ${chave_unica} -> ${_ttDom.pixelId} ${r.ok ? 'ok' : 'falhou'}`))
                                  .catch(e => console.error(`🎵 TikTok erro: ${e.message}`));
                            }
                        } catch (_ttErr) { /* TikTok nunca derruba o fluxo */ }

                        // Google Ads conversion has its own dedup table - fire it in parallel
                        sendMissingGoogleAdsPurchases().catch(err => console.error('Immediate Google Ads send error:', err.message));
                    } else {
                        // SLOW PATH: no fbc/fbp yet - wait 30s for enrichPurchase from the upsell page,
                        // then run the catch-up which re-matches the lead and sends with whatever it found.
                        console.log(`⏳ CAPI: No fbc/fbp yet for ${delayedTxId} (${delayedEmail}) - scheduling delayed Purchase in 30s (waiting for enrichPurchase)...`);
                        console.log(`⏳ CAPI: Current lead data: fbc=${leadData?.fbc ? 'Yes' : 'No'}, fbp=${leadData?.fbp ? 'Yes' : 'No'}, match=${matchMethod}`);

                        setTimeout(() => {
                            console.log(`⏰ CAPI: Delayed trigger for ${delayedTxId} (${delayedEmail}) - running catch-up now...`);
                            sendMissingCAPIPurchases().catch(err => console.error('Delayed CAPI catch-up error:', err.message));
                            sendMissingGoogleAdsPurchases().catch(err => console.error('Delayed Google Ads catch-up error:', err.message));
                        }, 30000);
                    }
                }
            }
            
            // Status 3 = Cancelled -> Send custom Cancel event
            if (statusStr === '3' || finalStatus === 'cancelled') {
                console.log('📤 Transaction cancelled - no Facebook event sent');
            }
            
            // Status 4 = Refund -> Refund event (custom)
            if (statusStr === '4' || finalStatus === 'refunded') {
                console.log(`📤 Sending Refund to Facebook CAPI (${funnelLanguage})...`);
                await sendToFacebookCAPI('Refund', fbUserData, fbCustomData, eventSourceUrl, `${eventId}_refund`, capiOptions);
            }
            
            // Status 8/9 = Chargeback -> Refund event (custom, same as refund for CAPI tracking)
            if (statusStr === '8' || statusStr === '9' || finalStatus === 'chargeback') {
                console.log(`📤 Sending Refund (chargeback) to Facebook CAPI (${funnelLanguage})...`);
                await sendToFacebookCAPI('Refund', fbUserData, fbCustomData, eventSourceUrl, `${eventId}_chargeback`, capiOptions);
            }

            } // end !skipCreditCapi
            
        } catch (capiError) {
            console.error('CAPI error (non-blocking):', capiError.message);
        }
        
        // Register refund/chargeback in refund_requests table for consolidated tracking
        if (mappedStatus === 'refunded' || mappedStatus === 'chargeback') {
            try {
                const refundProtocol = `MON-${chave_unica.substring(0, 12).toUpperCase()}`;
                const refundType = mappedStatus === 'chargeback' ? 'chargeback' : 'refund';
                
                // Check if already exists
                const existing = await pool.query(
                    'SELECT id FROM refund_requests WHERE transaction_id = $1',
                    [chave_unica]
                );
                
                if (existing.rows.length === 0) {
                    await pool.query(`
                        INSERT INTO refund_requests (
                            protocol, full_name, email, phone, product, reason, 
                            status, source, refund_type, transaction_id, value, funnel_language, created_at
                        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, NOW())
                    `, [
                        refundProtocol,
                        buyerName || 'N/A',
                        finalEmail,
                        buyerPhone || null,
                        productName,
                        refundType === 'chargeback' ? 'Chargeback - Disputa de cartão' : 'Reembolso via Monetizze',
                        'approved', // Monetizze already processed it
                        'monetizze',
                        refundType,
                        chave_unica,
                        parseFloat(transactionValue) || 0,
                        funnelLanguage
                    ]);
                    
                    console.log(`📥 ${refundType.toUpperCase()} registered: ${refundProtocol} - ${finalEmail} - ${productName}`);
                }
            } catch (refundError) {
                console.error('Error registering refund:', refundError.message);
            }
        }
        
        // Summary log for easy tracking in Railway
        console.log(`📋 POSTBACK SUMMARY: tx=${chave_unica} | email=${finalEmail || 'none'} | status=${statusStr} (${mappedStatus}) | product=${productName} | value=R$${transactionValue} | lang=${funnelLanguage} | source=${funnelSource} | match=${matchMethod} | CAPI_Purchase=${statusStr === '2' || statusStr === '6' ? 'YES' : 'NO'} | CAPI_IC=${statusStr === '1' || statusStr === '7' ? 'YES' : 'NO'}`);
        
        // ==================== ACTIVECAMPAIGN: Transaction Event ====================
        // Send transaction event to ActiveCampaign (async, non-blocking)
        if (finalEmail && mappedStatus) {
            setImmediate(async () => {
                try {
                    const acEventMap = {
                        'abandoned_checkout': 'checkout_abandoned',
                        'cancelled': 'sale_cancelled',
                        'refunded': 'sale_cancelled',
                        'chargeback': 'sale_cancelled',
                        'approved': 'sale_approved'
                    };
                    const acEvent = acEventMap[mappedStatus];
                    if (acEvent) {
                        await activeCampaign.processEvent(acEvent, funnelLanguage || 'en', {
                            email: finalEmail,
                            name: buyerName || '',
                            phone: buyerPhone || '',
                            productName: productName || '',
                            transactionValue: transactionValue || '0'
                        }, { funnelType: detectFunnelType(productName, productCode) });
                        console.log(`📧 ActiveCampaign: ${acEvent} event sent for ${finalEmail} (${funnelLanguage})`);
                    }
                } catch (acError) {
                    console.error('ActiveCampaign Monetizze event error (non-blocking):', acError.message);
                }
            });
        }

        // ==================== BACKEND DELIVERY EMAIL (front purchase) ====================
        // Para funis/idiomas sem automação no AC, o backend manda o e-mail de acesso.
        if (finalEmail && mappedStatus === 'approved' && productType === 'front') {
            setImmediate(async () => {
                try {
                    const r = await deliveryService.sendDeliveryEmail({
                        email: finalEmail,
                        funnelType: detectFunnelType(productName, productCode),
                        language: funnelLanguage,
                        productType,
                        name: buyerName || '',
                        phone: buyerPhone || '',
                        saleCode: chave_unica || ''
                    });
                    if (r.sent) console.log(`📦 Delivery email enviado p/ ${finalEmail} (${r.funnel}/${r.lang}) camp=${r.campaignId}`);
                    else console.log(`📦 Delivery skip (${finalEmail}): ${r.reason}${r.detail ? ' — ' + r.detail : ''}`);
                } catch (delErr) {
                    console.error('Delivery email error (non-blocking):', delErr.message);
                }
            });
        }

        // ==================== BÔNUS DE CRÉDITO RECOVERY_V4 (front) ====================
        // Comprou o front e veio da sequência de recuperação recovery_v4? Concede
        // o bônus de créditos prometido na cauda (e-mails 4-6), entregue via
        // owed_credits (creditado no cadastro). Fire-and-forget, fail-open,
        // idempotente por sale_code. Gated por RECOVERY_V4_BONUS_ENABLED.
        if (finalEmail && mappedStatus === 'approved' && productType === 'front') {
            setImmediate(() => {
                require('../services/recovery-front-bonus')
                    .grantIfEligible(finalEmail, chave_unica)
                    .catch(() => {});
            });
        }

        // ESTÁGIO DE COMPRA/ESTEIRA DO FUNIL (painel) — helper único (Monetizze + PerfectPay).
        // Só produtos da campanha ATUAL (2027) — bate com o dashboard e evita produto antigo.
        if (mappedStatus === 'approved' && /2027/.test(productName || '')) {
            setImmediate(() => markFunnelPurchaseStage({
                resolvedVid, leadVid: leadData && leadData.visitor_id,
                email: finalEmail || buyerEmail, phone: finalPhone || buyerPhone,
                productType, mappedStatus,
            }));
        }

        // ==================== CANCEL RECOVERY EMAIL FUNNEL ON PURCHASE ====================
        if (finalEmail && mappedStatus === 'approved') {
            setImmediate(async () => {
                try {
                    const cancelResult = await dispatchService.cancelEmailFunnel(finalEmail, 'sale_approved');
                    if (cancelResult.cancelled) {
                        console.log(`📧 Recovery email funnel cancelled for buyer ${finalEmail}: ${cancelResult.scheduledCancelled} emails cancelled, ${cancelResult.listsRemoved} lists cleaned`);
                    }
                } catch (cancelErr) {
                    console.error('Cancel recovery email funnel error (non-blocking):', cancelErr.message);
                }
            });
        }

        // Return success (Monetizze expects 200 OK)
        res.status(200).send('OK');
        
    } catch (error) {
        console.error('❌ Postback CRITICAL error:', error.message);
        console.error('❌ Stack:', error.stack);
        console.error('❌ Raw body was:', JSON.stringify(req.body || {}).substring(0, 500));
        
        // Log error to DB for persistent debugging
        try {
            await pool.query(`INSERT INTO postback_logs (content_type, body, created_at) VALUES ('CRITICAL_ERROR', $1, NOW())`, 
                [JSON.stringify({ 
                    error: error.message, 
                    stack: error.stack?.substring(0, 500),
                    bodyKeys: Object.keys(req.body || {}),
                    rawBody: req.body || {},
                    contentType: req.headers['content-type']
                })]);
        } catch (logErr) {
            console.error('Failed to log error to DB:', logErr.message);
        }
        
        // Erro transitório de banco -> 503 para a Monetizze reenviar (não perder venda).
        if (pool.isTransientDbError && pool.isTransientDbError(error)) {
            console.warn('⚠️ Monetizze: erro transitório de banco — respondendo 503 para forçar reenvio');
            return res.status(503).send('RETRY');
        }
        res.status(200).send('OK');
    }
});

// ==================== PERFECTPAY WEBHOOK API ====================
// Docs: https://support.perfectpay.com.br/doc/perfect-pay/postback/integracao-via-webhook-com-a-perfect-pay

// Nomeado (e não anônimo) porque a conferência diária com a API da PerfectPay
// reprocessa venda perdida chamando ESTE mesmo handler, pra entrega, atribuição
// e ponte de crédito ficarem num lugar só. Exposto em router.perfectpayHandler.
async function perfectpayWebhookHandler(req, res) {
    // Handle GET request for testing
    if (req.method === 'GET') {
        return res.json({ 
            status: 'ok', 
            message: 'PerfectPay webhook endpoint is working! Use POST to send transaction data.',
            timestamp: new Date().toISOString()
        });
    }
    
    try {
        const body = req.body || {};
        
        console.log('📥 PerfectPay Webhook received');
        console.log('📥 Content-Type:', req.headers['content-type']);
        console.log('📥 Body keys:', Object.keys(body));
        console.log('📥 Raw body:', JSON.stringify(body).substring(0, 1000));
        
        // Store webhook for debugging (also persist to DB)
        try {
            const webhookEntry = {
                timestamp: new Date().toISOString(),
                method: req.method,
                contentType: req.headers['content-type'],
                body: body,
                bodyKeys: Object.keys(body)
            };
            recentPerfectPayWebhooks.unshift(webhookEntry);
            if (recentPerfectPayWebhooks.length > 50) recentPerfectPayWebhooks.pop();
            
            // Persist to database for debugging (non-blocking)
            pool.query(`
                INSERT INTO postback_logs (content_type, body, created_at) 
                VALUES ($1, $2, NOW())
            `, ['perfectpay_webhook', JSON.stringify(body)]).catch(err => {
                console.log('PerfectPay webhook log DB error (non-blocking):', err.message);
            });
        } catch (debugErr) {
            console.log('Debug storage error:', debugErr.message);
        }
        
        // ==================== EXTRACT PERFECTPAY FIELDS ====================
        // PerfectPay webhook JSON structure:
        // token, code, sale_amount, sale_status_enum, sale_status_detail
        // product: { code, name, external_reference, guarantee }
        // plan: { code, name, quantity }
        // customer: { full_name, email, phone_area_code, phone_number, country, state, city }
        // metadata: { src, utm_source, utm_medium, utm_campaign, utm_term, utm_content }
        // commission: [{ affiliation_code, affiliation_type_enum, name, email, commission_amount }]
        
        const webhookToken = body.token || null;
        const transactionCode = body.code || `pp_auto_${Date.now()}`;
        const saleAmount = body.sale_amount || 0;
        const statusEnum = String(body.sale_status_enum || '0');
        const statusDetail = body.sale_status_detail || '';
        const installments = body.installments || 1;
        const paymentType = body.payment_type_enum || 0;
        const dateCreated = body.date_created || null;
        const dateApproved = body.date_approved || null;
        
        // Product info
        const product = body.product || {};
        const productCode = product.code || null;
        const productName = product.name || 'Unknown Product';
        const productExternalRef = product.external_reference || null;
        
        // Plan info
        const plan = body.plan || {};
        const planCode = plan.code || null;
        const planName = plan.name || null;
        
        // Customer info
        const customer = body.customer || {};
        const buyerName = customer.full_name || null;
        // Resolve look-alike -> e-mail REAL (ver handler Monetizze acima).
        let buyerEmail = customer.email || null;
        try {
            const resolvedPP = await resolveRealEmail(pool, buyerEmail);
            if (resolvedPP && resolvedPP !== buyerEmail) {
                console.log(`🔁 [PP] look-alike resolvido p/ e-mail real`);
                buyerEmail = resolvedPP;
            }
        } catch (e) { console.error('resolveRealEmail (PP) falhou:', e.message); }
        const buyerPhoneArea = customer.phone_area_code || '';
        const buyerPhoneNumber = customer.phone_number || '';
        const buyerPhone = buyerPhoneArea && buyerPhoneNumber 
            ? `+${buyerPhoneArea}${buyerPhoneNumber}` 
            : (buyerPhoneNumber || null);
        const buyerCountry = customer.country || null;
        const buyerState = customer.state || null;
        const buyerCity = customer.city || null;
        
        // Renovação de assinatura chega sem atribuição nenhuma (metadata null,
        // commission vazio, affiliateCode/Id null) e só com o originOrderId.
        // Restaura da venda de origem ANTES de qualquer leitura de atribuição:
        // sem isso o Purchase cai no gate como orgânico e a venda some do placar
        // do afiliado. Só age em renovação SEM código — front e upsell 1-clique
        // já trazem o commission e ficam intocados.
        let renovacaoOrigem = null;
        try {
            const lig = await ligarOrigemRenovacao(pool, {
                body,
                transactionId: `PP_${transactionCode}`,
                // Dicas para achar a origem quando o originOrderId não bate (UUID
                // de cobrança anterior / formato legado).
                email: buyerEmail,
                product: productName,
                antesDe: dateCreated ? new Date(String(dateCreated).replace(' ', 'T') + '-03:00') : null,
            });
            if (lig.origem) renovacaoOrigem = lig;
        } catch (ligErr) {
            console.log(`⚠️ Renovação: falha ao ligar origem: ${ligErr.message}`);
        }

        // Metadata (UTMs)
        const metadata = body.metadata || {};
        const utmSource = metadata.utm_source || null;
        const utmMedium = metadata.utm_medium || null;
        const utmCampaign = metadata.utm_campaign || null;
        const utmContent = metadata.utm_content || null;
        const utmTerm = metadata.utm_term || null;
        const metadataSrc = metadata.src || null;
        
        console.log('📥 PerfectPay Extracted:', { 
            transactionCode, 
            statusEnum, 
            statusDetail,
            saleAmount, 
            email: buyerEmail || 'none', 
            name: buyerName || 'none',
            productName,
            productCode,
            paymentType
        });
        
        // ==================== VALIDATE TOKEN ====================
        // Omitir o campo `token` não pode ser um jeito de pular a validação:
        // os 3.396 postbacks reais dos últimos 30 dias vieram TODOS com token,
        // então ausência aqui é POST forjado. Só vale quando a env está setada.
        //
        // A PerfectPay emite um Public token PRÓPRIO por URL cadastrada (e o
        // token da conta continua valendo enquanto a URL antiga vive). Com um
        // token só, cadastrar URL nova derrubava 100% dos postbacks em 403 até
        // alguém trocar a env — e o adaptador do Paggins injeta justamente
        // PERFECTPAY_WEBHOOK_TOKEN no payload interno, então trocar a env
        // sozinha quebrava o outro caminho. Por isso a validação aceita a
        // lista inteira: env principal + complementares (vírgula ou espaço).
        const tokensValidos = [
            process.env.PERFECTPAY_WEBHOOK_TOKEN,
            process.env.PERFECTPAY_WEBHOOK_TOKEN_EXTRA,
        ]
            .filter(Boolean)
            .flatMap((v) => String(v).split(/[\s,]+/))
            .map((v) => v.trim())
            .filter(Boolean);
        if (tokensValidos.length && !tokensValidos.includes(webhookToken)) {
            console.warn(`🚫 PerfectPay webhook rejeitado: token ${webhookToken ? 'diferente' : 'ausente'}`);
            return res.status(403).json({ error: 'Invalid webhook token' });
        }
        
        // ==================== MAP STATUS ====================
        // PerfectPay sale_status_enum:
        // 0 = none
        // 1 = pending (boleto pendente)
        // 2 = approved (venda aprovada)
        // 3 = in_process (revisão manual)
        // 4 = in_mediation (moderação)
        // 5 = rejected (rejeitado)
        // 6 = cancelled (cancelado)
        // 7 = refunded (devolvido)
        // 8 = authorized (autorizada)
        // 9 = charged_back (chargeback)
        // 10 = completed (30 dias após aprovação)
        // 11 = checkout_error
        // 12 = precheckout (abandono)
        // 13 = expired (boleto expirado)
        // 16 = in_review (em análise)
        
        const ppStatusMap = {
            '0': 'unknown',
            '1': 'pending_payment',
            '2': 'approved',
            '3': 'pending_payment',    // in_process -> treat as pending
            '4': 'pending_payment',    // in_mediation -> treat as pending
            '5': 'cancelled',          // rejected
            '6': 'cancelled',
            '7': 'refunded',
            '8': 'approved',           // authorized -> treat as approved
            '9': 'chargeback',
            '10': 'approved',          // completed -> treat as approved
            '11': 'cancelled',         // checkout_error
            '12': 'abandoned_checkout',// precheckout
            '13': 'cancelled',         // expired
            '16': 'pending_payment'    // in_review
        };
        
        // Also check sale_status_detail for additional info
        let mappedStatus = ppStatusMap[statusEnum] || 'unknown';
        const detailLower = (statusDetail || '').toLowerCase();
        
        if (detailLower.includes('chargeback') || detailLower.includes('charged_back')) {
            mappedStatus = 'chargeback';
        } else if (detailLower.includes('refund') || detailLower.includes('devolvid')) {
            mappedStatus = 'refunded';
        }
        
        console.log(`📥 PerfectPay Status: enum=${statusEnum} detail="${statusDetail}" -> mapped="${mappedStatus}"`);

        // ==================== DETECTA VENDA DE RECARGA DE CREDITOS ====================
        // Recargas de credito (top-up da carteira do console de espionagem) NAO sao
        // vendas do funil: nao devem disparar Pixel/CAPI/Google Purchase nem ser
        // atribuidas a leads/mentorados. Se a venda do front ja foi atribuida a um
        // mentorado, disparar um Purchase de credito depois quebraria a atribuicao
        // (o mentorado nao recebe comissao sobre creditos). O saldo eh creditado
        // pelo webhook proprio do console (e, para os produtos legados do SPA, abaixo).
        //
        // Sinais (qualquer um basta): external_reference do 1-clique (app:<uid>:<pkg>),
        // codigo de produto/plano da familia de creditos, ou nome contendo "credito".
        // OBS: os produtos de credito se chamam "N creditos gram espia" e colidiriam
        // com o detector de produto do Instagram (pixel Gram) — por isso a guarda
        // roda ANTES de qualquer selecao de pixel/CAPI.
        // `classifica` devolve o MOTIVO da decisão, não só o sim/não. Isso existe
        // porque o incidente de 29/ago foi silencioso: a decisão dependia do nome
        // do produto, o nome mudou por fora, e o comportamento do backend virou
        // sem um erro em log. Quando o código do produto não está cadastrado e
        // sobra só o nome para decidir, o aviso abaixo aparece — é o pedido de
        // "cadastra o código em credit-product.js" antes que uma renomeação
        // volte a mexer no fluxo sem ninguém ver.
        const credito = classificaCredito({
            productName, productCode, planCode, planName, productExternalRef,
        });
        const creditRecharge = credito.credito;
        if (credito.credito && credito.porNome) {
            console.warn(`⚠️ Crédito reconhecido SÓ PELO NOME (${credito.motivo}) — `
                + `product.code=${productCode || 'ausente'} plan.code=${planCode || 'ausente'} não estão em `
                + `credit-product.js. Rode _scripts/_credito-codigos.js e cadastre, senão uma renomeação `
                + `na PerfectPay muda este fluxo em silêncio.`);
        }

        // Recarga de credito: encerra aqui. Sem Pixel/CAPI/Google, sem gravar venda
        // e sem atribuir a lead — CREDITO NAO E AQUISICAO. Vale para TODOS os idiomas,
        // INCLUSIVE PT: o saldo continua sendo creditado pelo webhook proprio do console
        // (entrega do credito NAO depende deste caminho), so nao dispara Purchase.
        // Antes o PT tinha excecao p/ disparar Purchase da recarga; removida a pedido —
        // a compra do credito nao deve aparecer como venda/otimizacao na campanha.
        if (creditRecharge) {
            const creditUpsell = credito.upsell;
            console.log(`🚫 Credit-${creditUpsell ? 'upsell' : 'recharge'} sale detected (product="${productName}", code=${productCode || '?'}, ref=${productExternalRef || 'none'}, motivo=${credito.motivo}) — skipping Pixel/CAPI/Google + lead/sale attribution.`);
            pool.query(
                `INSERT INTO postback_logs (content_type, body, created_at) VALUES ($1, $2, NOW())`,
                [creditUpsell ? 'credit_upsell' : 'credit_recharge', JSON.stringify({
                    transactionCode, mappedStatus, saleAmount,
                    productCode, productName, planCode, planName,
                })],
            ).catch(() => {});

            // GRAVA A VENDA. Não disparar Pixel/CAPI para crédito é decisão certa
            // (crédito não é aquisição e um Purchase aqui quebraria a atribuição do
            // mentorado), mas "não avisar a Meta" e "não registrar a venda" são
            // coisas diferentes — e as duas estavam no mesmo return.
            //
            // O efeito colateral: de 30/ago a 4/set a PerfectPay aprovou 498 vendas
            // de crédito (US$ 22.060, ~US$ 110 mil/mês projetado) que nunca entraram
            // na tabela. O painel ficou cego justamente na receita de margem cheia,
            // que não divide comissão com mentorado. O dono achou que o upsell de
            // crédito tinha parado de vender; ele vendia 83 por dia.
            //
            // `funnel_source` marcado como credit_* deixa a origem inequívoca, e os
            // cards de funil já ignoram esta família via CREDITS_TX no funnel-registry.
            // Nada de kickResolveByEmail aqui: atribuição a lead segue de fora.
            try {
                let dataVenda = null;
                try {
                    if (dateCreated) {
                        const d = new Date(String(dateCreated).replace(' ', 'T') + '-03:00');
                        if (!isNaN(d.getTime())) dataVenda = d;
                    }
                } catch (_) { /* cai em NOW() */ }

                await pool.queryRetry(`
                    INSERT INTO transactions (
                        transaction_id, email, name, product, value,
                        monetizze_status, status, raw_data, funnel_language, funnel_source, created_at
                    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, COALESCE($11, NOW()))
                    ON CONFLICT (transaction_id) DO UPDATE SET
                        monetizze_status = EXCLUDED.monetizze_status,
                        status = EXCLUDED.status,
                        raw_data = EXCLUDED.raw_data,
                        updated_at = NOW()
                `, [
                    `PP_${transactionCode}`,
                    buyerEmail,
                    buyerName,
                    productName,
                    saleAmount,
                    `pp_${statusEnum}`,
                    mappedStatus,
                    JSON.stringify(body),
                    customer.language || null,
                    creditUpsell ? 'credit_upsell' : 'credit_recharge',
                    dataVenda,
                ]);
                console.log(`💾 Credit-${creditUpsell ? 'upsell' : 'recharge'} gravado: PP_${transactionCode} (${mappedStatus})`);
            } catch (errGrava) {
                console.log(`⚠️ Credit sale: falha ao gravar PP_${transactionCode}: ${errGrava.message}`);
            }

            // Recarga (p1–p5): ponte pro console creditar o saldo.
            // Upsell cu1–cu7: NÃO encaminha — não é pacote de recarga (o console
            // ignoraria, mas não misturamos os dois fluxos).
            if (!creditUpsell) {
                forwardCreditRechargeToConsole(req.body, mappedStatus);
            }
            // Recusa (enum 5): dispara o e-mail de recuperação em segundos —
            // link pro checkout completo (outro cartão/PIX), o downsell que a
            // PerfectPay não tem. Fire-and-forget; dedupe/guardas no serviço.
            if (statusEnum === '5') {
                sendCreditRefusalRecovery(pool, {
                    email: buyerEmail,
                    name: buyerName,
                    productCode,
                    productName,
                    planCode,
                    language: customer.language || null,
                    country: buyerCountry,
                    statusDetail,
                });
            }
            return res.json({
                status: 'ok',
                recharge: !creditUpsell,
                upsell: !!creditUpsell,
                tracking: 'skipped',
                saved: true,
                reason: creditUpsell ? 'credit_upsell_not_a_funnel_sale' : 'credit_recharge_not_a_funnel_sale',
            });
        }
        
        // ==================== DETERMINE FUNNEL LANGUAGE & SOURCE ====================
        // PerfectPay funnel is English by default (perfect.zappdetect.com/ingles)
        let funnelLanguage = 'en';
        let funnelSource = 'perfectpay';
        
        // Check UTM or product name for language hints
        const productNameLower = (productName || '').toLowerCase();
        const utmCampaignLower = (utmCampaign || '').toLowerCase();
        const utmSourceLower = (utmSource || '').toLowerCase();
        const utmMediumLower = (utmMedium || '').toLowerCase();
        const ppCodeStr = String(productCode || '').toUpperCase();
        // French PerfectPay product codes (front + up1-7) — strongest FR signal,
        // independent of UTMs or product-name wording.
        const frenchProductCodes = ['PPPBEGM6', 'PPPBEGMG', 'PPPBEGMH', 'PPPBEGMI', 'PPPBF334', 'PPPBF335', 'PPPBF336', 'PPPBF337'];
        // Italian PerfectPay product codes (front + up1-7).
        const italianProductCodes = ['PPPBEGM8', 'PPPBEGMJ', 'PPPBEGMK', 'PPPBEGML', 'PPPBF3O7', 'PPPBF3O8', 'PPPBF3O9', 'PPPBF3OA'];
        // German PerfectPay product codes (front + up1-7).
        const germanProductCodes = ['PPPBF3OE', 'PPPBF3OF', 'PPPBF3OG', 'PPPBF3OH', 'PPPBF3OI', 'PPPBF3OJ', 'PPPBF3OK', 'PPPBF3OL'];
        // Spanish Gram Espia (Instagram) product codes — front (Basic/Complete) + up1..up7.
        const spanishInstaProductCodes = ['PPLQQQ1DH', 'PPLQQQ1DI', 'PPPBF5IQ', 'PPPBF5IR', 'PPPBF5IS', 'PPPBF5IT', 'PPPBF5J0', 'PPPBF5J1', 'PPPBF5J2'];
        // French Gram Espion (Instagram) product codes — front (Basic/Complete) + up1..up7.
        const frenchInstaProductCodes = ['PPLQQQ1HQ', 'PPLQQQ1HR', 'PPPBF5LB', 'PPPBF5LC', 'PPPBF5LD', 'PPPBF5LE', 'PPPBF5LF', 'PPPBF5LG', 'PPPBF5LH'];
        // Portuguese Gram Espiao (Instagram) product codes — linha "| 2027" (instatrack.online):
        // front "Acesso Completo" + up1..up7 (Cofre, Rastreador, VIP, Invisível, Radar, Multiperfil, Analista).
        const portugueseInstaProductCodes = ['PPPBFLMI', 'PPPBFLMJ', 'PPPBFLMK', 'PPPBFLML', 'PPPBFLMM', 'PPPBFLMN', 'PPPBFLMO', 'PPPBFLMP'];
        if (spanishInstaProductCodes.includes(ppCodeStr)) {
            funnelLanguage = 'es';
        } else if (frenchInstaProductCodes.includes(ppCodeStr) || frenchProductCodes.includes(ppCodeStr)) {
            funnelLanguage = 'fr';
        } else if (portugueseInstaProductCodes.includes(ppCodeStr) ||
            // Sinais fortes de PT (checados ANTES do ramo ES por nome, pois nomes PT
            // como "Rastreador 360" / "Multiperfil" colidiriam com o ES). UTM da
            // campanha PT carrega "G-SPY.PT"; nomes PT usam "Espião"/"Espiao".
            utmCampaignLower.includes('g-spy.pt') || utmCampaignLower.includes('gspy.pt') ||
            utmSourceLower.includes('g-spy.pt') || utmSourceLower.includes('gspy.pt') ||
            utmContent && String(utmContent).toLowerCase().includes('pt-gd') ||
            productNameLower.includes('espião') || productNameLower.includes('espiao')) {
            funnelLanguage = 'pt';
        } else if (italianProductCodes.includes(ppCodeStr)) {
            funnelLanguage = 'it';
        } else if (germanProductCodes.includes(ppCodeStr)) {
            funnelLanguage = 'de';
        } else if (productNameLower.includes('infidelidad') || productNameLower.includes('recuperación') ||
            productNameLower.includes('visión total') || productNameLower.includes('vision total') ||
            productNameLower.includes('vip sin esperas') || productNameLower.includes('manto invisible') ||
            productNameLower.includes('sala en vivo') || productNameLower.includes('multi-dispositivo') ||
            productNameLower.includes('analista de comportamiento') ||
            productNameLower.includes('gram espía') || productNameLower.includes('gram espia') ||
            productNameLower.includes('bóveda') || productNameLower.includes('rastreador') ||
            productNameLower.includes('acceso vip') || productNameLower.includes('modo invisible') ||
            productNameLower.includes('radar de actividad') || productNameLower.includes('multiperfil') ||
            utmCampaign === 'es' || utmSource === 'es' || utmMediumLower.includes('funnel_es') ||
            utmCampaignLower.includes('funnel_es') || utmSourceLower.includes('funnel_es')) {
            funnelLanguage = 'es';
        } else if (utmCampaignLower === 'pt' || utmSourceLower === 'pt' || utmMediumLower === 'pt' ||
            utmCampaignLower.includes('portugues') || utmSourceLower.includes('portugues') || utmMediumLower.includes('portugues')) {
            funnelLanguage = 'pt';
        } else if (productNameLower.includes('accès vip') || productNameLower.includes('récupération') ||
            productNameLower.includes('vision totale') || productNameLower.includes('accès instantané') ||
            productNameLower.includes('cape invisible') || productNameLower.includes('salle en direct') ||
            productNameLower.includes('multi-appareil') || productNameLower.includes('analyste de comportement') ||
            productNameLower.includes('détecteur') || productNameLower.includes("d'infidélité") ||
            productNameLower.includes("pas d'attente") || productNameLower.includes('vip pas') ||
            productNameLower.includes('whats spy') && productNameLower.includes('français') ||
            utmCampaign === 'fr' || utmSource === 'fr' || utmMediumLower.includes('funnel_fr') ||
            utmCampaignLower.includes('funnel_fr') || utmSourceLower.includes('funnel_fr') ||
            utmCampaignLower.includes('frances') || utmSourceLower.includes('frances')) {
            funnelLanguage = 'fr';
        } else if (productNameLower.includes('infedeltà') || productNameLower.includes('rilevatore') ||
            productNameLower.includes('recupero totale') || productNameLower.includes('visione totale') ||
            productNameLower.includes('vip senza attesa') || productNameLower.includes('senza attese') ||
            productNameLower.includes('mantello') || productNameLower.includes('invisibilità') ||
            productNameLower.includes('sala dal vivo') || productNameLower.includes('in diretta') ||
            productNameLower.includes('multi-dispositivo') || productNameLower.includes('analista comportamentale') ||
            productNameLower.includes('whats spy') && productNameLower.includes('italiano') ||
            utmCampaign === 'it' || utmSource === 'it' || utmMediumLower.includes('funnel_it') ||
            utmCampaignLower.includes('funnel_it') || utmSourceLower.includes('funnel_it') ||
            utmCampaignLower.includes('italiano') || utmSourceLower.includes('italiano')) {
            funnelLanguage = 'it';
        } else if (productNameLower.includes('untreue') || productNameLower.includes('detektor') ||
            productNameLower.includes('wiederherstellung') || productNameLower.includes('vollzugriff') ||
            productNameLower.includes('vip ohne') || productNameLower.includes('ohne warten') ||
            productNameLower.includes('tarnkappe') || productNameLower.includes('unsichtbar') ||
            productNameLower.includes('live-raum') || productNameLower.includes('mehrgeräte') ||
            productNameLower.includes('multi-gerät') || productNameLower.includes('verhaltensanalyst') ||
            productNameLower.includes('whats spy') && productNameLower.includes('deutsch') ||
            utmCampaign === 'de' || utmSource === 'de' || utmMediumLower.includes('funnel_de') ||
            utmCampaignLower.includes('funnel_de') || utmSourceLower.includes('funnel_de') ||
            utmCampaignLower.includes('alemao') || utmSourceLower.includes('alemao') ||
            utmCampaignLower.includes('deutsch') || utmSourceLower.includes('deutsch')) {
            funnelLanguage = 'de';
        }
        
        // Identify product type (front/upsell1-7)
        // PerfectPay English: PPPBE8FE=Front, PPPBE8FH=UP1, PPPBE8FI=UP2, PPPBE8FJ=UP3
        // PerfectPay French:  PPPBEGM6=Front, PPPBEGMG=UP1, PPPBEGMH=UP2, PPPBEGMI=UP3,
        //                     PPPBF334=UP4, PPPBF335=UP5, PPPBF336=UP6, PPPBF337=UP7
        // (ppCodeStr already computed above)
        let productType = 'front';
        // NoVSL order bumps — NÃO disparam CAPI Purchase (não são front)
        if (ppCodeStr === 'PPPBFSSA' || ppCodeStr === 'PPPBFSSB') {
            productType = 'orderbump';
        } else if (ppCodeStr === 'PPPBE8FH' || ppCodeStr === 'PPPBEGMG' || ppCodeStr === 'PPPBEGMJ' || ppCodeStr === 'PPPBF3OF' || ppCodeStr === 'PPPBF591' || ppCodeStr === 'PPPBF5IQ' || ppCodeStr === 'PPPBF5LB' || ppCodeStr === 'PPPBFG5D' || ppCodeStr === 'PPPBFG55' || ppCodeStr === 'PPPBFIB1' || ppCodeStr === 'PPPBFIAN' || ppCodeStr === 'PPPBFLMJ' || ppCodeStr === 'PPPBFSK3' || ppCodeStr === 'PPPBFSJP' || productNameLower.includes('message vault') || productNameLower.includes('coffre à messages') || productNameLower.includes('coffre a messages') || productNameLower.includes('bóveda') || productNameLower.includes('boveda') || productNameLower.includes('recover') || productNameLower.includes('récupération') || productNameLower.includes('recupero totale') || productNameLower.includes('genesung') || productNameLower.includes('backup message')) {
            productType = 'upsell1';
        } else if (ppCodeStr === 'PPPBE8FI' || ppCodeStr === 'PPPBEGMH' || ppCodeStr === 'PPPBEGMK' || ppCodeStr === 'PPPBF3OG' || ppCodeStr === 'PPPBF592' || ppCodeStr === 'PPPBF5IR' || ppCodeStr === 'PPPBF5LC' || ppCodeStr === 'PPPBFG5E' || ppCodeStr === 'PPPBFG56' || ppCodeStr === 'PPPBFIB2' || ppCodeStr === 'PPPBFIAO' || ppCodeStr === 'PPPBFLMK' || productNameLower.includes('360') || productNameLower.includes('traqueur') || productNameLower.includes('tracker') || productNameLower.includes('rastreador') || productNameLower.includes('social') || productNameLower.includes('vision totale') || productNameLower.includes('visione totale') || productNameLower.includes('rundum-sicht') || productNameLower.includes('rundum')) {
            productType = 'upsell2';
        } else if (ppCodeStr === 'PPPBE8FJ' || ppCodeStr === 'PPPBEGMI' || ppCodeStr === 'PPPBEGML' || ppCodeStr === 'PPPBF3OH' || ppCodeStr === 'PPPBF593' || ppCodeStr === 'PPPBF5IS' || ppCodeStr === 'PPPBF5LD' || ppCodeStr === 'PPPBFG5F' || ppCodeStr === 'PPPBFG57' || ppCodeStr === 'PPPBFIB3' || ppCodeStr === 'PPPBFIAP' || ppCodeStr === 'PPPBFLML' || productNameLower.includes('instant') || productNameLower.includes('vip') || productNameLower.includes('priority') || productNameLower.includes('acceso vip') || productNameLower.includes("pas d'attente") || productNameLower.includes('nessuna attesa') || productNameLower.includes('keine wartezeit') || productNameLower.includes('wartezeit')) {
            productType = 'upsell3';
        } else if (ppCodeStr === 'PPPBF334' || ppCodeStr === 'PPPBF3O7' || ppCodeStr === 'PPPBF3OI' || ppCodeStr === 'PPPBF594' || ppCodeStr === 'PPPBF5IT' || ppCodeStr === 'PPPBF5LE' || ppCodeStr === 'PPPBFG5G' || ppCodeStr === 'PPPBFG58' || ppCodeStr === 'PPPBFIB4' || ppCodeStr === 'PPPBFIAQ' || ppCodeStr === 'PPPBFLMM' || productNameLower.includes('invisibility') || productNameLower.includes('invisible mode') || productNameLower.includes('modo invisible') || productNameLower.includes('invisible pro') || productNameLower.includes('cloak') || productNameLower.includes('manto invisible') || productNameLower.includes('mode fantôme') || productNameLower.includes('fantome') || productNameLower.includes('modalità invisibile') || productNameLower.includes('invisibile') || productNameLower.includes('unsichtbarkeitsmodus') || productNameLower.includes('unsichtbar')) {
            productType = 'upsell4';
        } else if (ppCodeStr === 'PPPBF335' || ppCodeStr === 'PPPBF3O8' || ppCodeStr === 'PPPBF3OJ' || ppCodeStr === 'PPPBF595' || ppCodeStr === 'PPPBF5J0' || ppCodeStr === 'PPPBF5LF' || ppCodeStr === 'PPPBFG5H' || ppCodeStr === 'PPPBFG59' || ppCodeStr === 'PPPBFIB5' || ppCodeStr === 'PPPBFIAR' || ppCodeStr === 'PPPBFLMN' || productNameLower.includes('live room') || productNameLower.includes('live access') || productNameLower.includes('live activity') || productNameLower.includes('activity radar') || productNameLower.includes('radar de actividad') || productNameLower.includes('actividad en vivo') || productNameLower.includes('acceso en vivo') || productNameLower.includes('salle en direct') || productNameLower.includes('stanza in diretta') || productNameLower.includes('in diretta') || productNameLower.includes('live-raum')) {
            productType = 'upsell5';
        } else if (ppCodeStr === 'PPPBF336' || ppCodeStr === 'PPPBF3O9' || ppCodeStr === 'PPPBF3OK' || ppCodeStr === 'PPPBF596' || ppCodeStr === 'PPPBF5J1' || ppCodeStr === 'PPPBF5LG' || ppCodeStr === 'PPPBFG5I' || ppCodeStr === 'PPPBFG5A' || ppCodeStr === 'PPPBFIB6' || ppCodeStr === 'PPPBFIAS' || ppCodeStr === 'PPPBFLMO' || productNameLower.includes('multi-device') || productNameLower.includes('multi-profile') || productNameLower.includes('multi profile') || productNameLower.includes('multiperfil') || productNameLower.includes('licencia multi') || productNameLower.includes('multi-dispositivo') || productNameLower.includes('multi-appareil') || productNameLower.includes('multi-gerät')) {
            productType = 'upsell6';
        } else if (ppCodeStr === 'PPPBF337' || ppCodeStr === 'PPPBF3OA' || ppCodeStr === 'PPPBF3OL' || ppCodeStr === 'PPPBF597' || ppCodeStr === 'PPPBF5J2' || ppCodeStr === 'PPPBF5LH' || ppCodeStr === 'PPPBFG5J' || ppCodeStr === 'PPPBFG5B' || ppCodeStr === 'PPPBFIB7' || ppCodeStr === 'PPPBFIAT' || ppCodeStr === 'PPPBFLMP' || productNameLower.includes('behavior analyst') || productNameLower.includes('analista de comportamiento') || productNameLower.includes('analyste comportemental') || productNameLower.includes('analyste de comportement') || productNameLower.includes('analista comportamentale') || productNameLower.includes('verhaltensanalyst')) {
            productType = 'upsell7';
        }
        
        console.log(`🌐 PerfectPay Funnel: lang=${funnelLanguage}, source=${funnelSource}, type=${productType}`);
        
        // ==================== RESOLVE EMAIL ====================
        if (!buyerEmail) {
            console.log('❌ PerfectPay: No buyer email found in webhook');
            pool.query(`INSERT INTO postback_logs (content_type, body, created_at) VALUES ('PP_ERROR_NO_EMAIL', $1, NOW())`, 
                [JSON.stringify(body)]).catch(() => {});
            return res.status(200).json({ status: 'ok', message: 'No email found, skipped' });
        }
        
        // ==================== RESOLVE PHONE AND FUNNEL LANGUAGE FROM LEADS ====================
        let finalPhone = buyerPhone;
        try {
            const leadResult = await pool.query(
                `SELECT whatsapp, name, funnel_language FROM leads WHERE LOWER(email) = LOWER($1) ORDER BY created_at DESC LIMIT 1`,
                [buyerEmail]
            );
            if (leadResult.rows.length > 0) {
                const lead = leadResult.rows[0];
                if (lead.whatsapp) {
                    finalPhone = lead.whatsapp;
                    console.log(`📱 PerfectPay: Using WhatsApp from lead: ${finalPhone}`);
                }
                // Use lead's funnel_language when we couldn't detect from UTM (e.g. Portuguese/French funnel)
                if (funnelLanguage === 'en' && lead.funnel_language) {
                    const leadLang = (lead.funnel_language || '').toLowerCase();
                    if (leadLang === 'pt' || leadLang === 'pt-br') {
                        funnelLanguage = 'pt';
                        console.log(`🌐 PerfectPay: Using funnel language from lead: ${funnelLanguage}`);
                    } else if (leadLang === 'es') {
                        funnelLanguage = 'es';
                        console.log(`🌐 PerfectPay: Using funnel language from lead: ${funnelLanguage}`);
                    } else if (leadLang === 'fr') {
                        funnelLanguage = 'fr';
                        console.log(`🌐 PerfectPay: Using funnel language from lead: ${funnelLanguage}`);
                    } else if (leadLang === 'it') {
                        funnelLanguage = 'it';
                        console.log(`🌐 PerfectPay: Using funnel language from lead: ${funnelLanguage}`);
                    } else if (leadLang === 'de') {
                        funnelLanguage = 'de';
                        console.log(`🌐 PerfectPay: Using funnel language from lead: ${funnelLanguage}`);
                    }
                }
            }
        } catch (leadErr) {
            console.log(`⚠️ PerfectPay: Error looking up lead WhatsApp: ${leadErr.message}`);
        }
        
        // ==================== EXTRACT TRACKING PARAMS ====================
        // PerfectPay sends the full FB attribution inside `metadata`: _fbc, _fbp,
        // fbclid, utm_* and src. The `src` field carries the funnel visitorId for
        // direct traffic, but for AFFILIATE sales PerfectPay overwrites it with the
        // affiliate code (e.g. "PPA259FW"). Never let an affiliate code masquerade
        // as the funnel visitor_id — it pollutes visitor_id and breaks lead matching.
        const isAffiliateCode = !!(metadataSrc && /^PPA/i.test(metadataSrc));
        // `sck` é o slot de tracking secundário que o checkout do funil preenche
        // com o visitor_id. Em venda de AFILIADO o `src` vira o código do afiliado
        // (PPA...), mas o `sck` sobrevive — então ele é a fonte confiável do vid.
        const metadataSck = metadata.sck || metadata.SCK || body.sck || null;
        const sckVid = (metadataSck && !/^PPA/i.test(metadataSck)) ? metadataSck : null;
        const postbackVid = sckVid || ((metadataSrc && !isAffiliateCode) ? metadataSrc : null);

        // Read Facebook click/browser ids straight from metadata (this is where
        // PerfectPay actually puts them). Previously these were ignored, so every
        // PerfectPay sale lost its fbc/fbp unless a matching funnel lead supplied it.
        let postbackFbc = metadata._fbc || metadata.fbc || metadata.zs_fbc || body.zs_fbc || null;
        let postbackFbp = metadata._fbp || metadata.fbp || metadata.zs_fbp || body.zs_fbp || null;

        // Rebuild fbc from a raw fbclid if the cookie value wasn't forwarded
        if (!postbackFbc && metadata.fbclid) {
            postbackFbc = `fb.1.${Date.now()}.${metadata.fbclid}`;
        }

        // Last-resort: fbc/fbp sometimes encoded inside utm_content
        if (!postbackFbc && utmContent) {
            const fbcMatch = utmContent.match(/fb\.1\.\d+\.\w+/);
            if (fbcMatch) postbackFbc = fbcMatch[0];
        }

        // Upsell 1-clique: PerfectPay muitas vezes não manda _fbc/UTM de novo.
        // Herda da venda do front (mesmo e-mail, últimas 2h).
        let effectiveUtmSource = utmSource;
        let effectiveFbclid = metadata.fbclid || null;
        let effectiveAtk = metadata.atk || null;
        try {
            const inherited = await inheritMetaAttribution(pool, {
                email: buyerEmail,
                fbc: postbackFbc,
                fbp: postbackFbp,
                utmSource,
                fbclid: effectiveFbclid,
                atk: effectiveAtk,
            });
            if (inherited.inherited) {
                if (!postbackFbc && inherited.fbc) {
                    postbackFbc = inherited.fbc;
                    console.log(`📎 PerfectPay: inherited fbc from prior sale (upsell/1-click)`);
                }
                if (!postbackFbp && inherited.fbp) postbackFbp = inherited.fbp;
                if (!effectiveUtmSource && inherited.utmSource) effectiveUtmSource = inherited.utmSource;
                if (!effectiveFbclid && inherited.fbclid) effectiveFbclid = inherited.fbclid;
                if (!effectiveAtk && inherited.atk) effectiveAtk = inherited.atk;
            }
        } catch (inhErr) {
            console.log(`⚠️ PerfectPay inherit attribution: ${inhErr.message}`);
        }
        
        // ==================== PARSE DATES ====================
        // PerfectPay date format: "2019-04-10 18:50:56" in BRT (America/Sao_Paulo, UTC-3)
        let saleDate = null;
        try {
            if (dateCreated) {
                saleDate = new Date(dateCreated.replace(' ', 'T') + '-03:00');
                if (isNaN(saleDate.getTime())) saleDate = null;
            }
        } catch (e) { saleDate = null; }

        // ==================== RESTORE OWNED-CAMPAIGN ATTRIBUTION ====================
        // Our recovery/blast/remarketing links carry utm_source=email_blast_v4_xx
        // (plus fb/main variants). PerfectPay echoes it in metadata.utm_source, but
        // the webhook default is the generic 'perfectpay', which flattens every
        // channel into one bucket — the 100%-margin EMAIL engine becomes invisible
        // and CAPI loses the real event_source_url. When the buyer came from one of
        // OUR owned sources, tag the real source. Affiliate sales (src=PPA…) are
        // intentionally left untouched (their accounting is keyed off the
        // commission array, not funnel_source), so we skip them explicitly.
        // Os motores do ActiveCampaign mandam utm_source=ActiveCampaign e
        // ac_blast_insta*, que não casavam com nenhum dos dois padrões e caíam no
        // balde genérico — justamente o canal cuja receita precisamos medir.
        if (funnelSource === 'perfectpay' && utmSource && !isAffiliateCode) {
            const us = String(utmSource).trim();
            if (/^(email|blast|nudge|remarket|fb|main|ig|tiktok|ac_blast|activecampaign)/i.test(us) ||
                /email_blast|blast_v4|_nudge|remarket/i.test(us)) {
                funnelSource = us.slice(0, 60);
                console.log(`🎯 PerfectPay: owned-campaign source restored → ${funnelSource}`);
            }
        }

        // A coluna era VARCHAR(20) e o bloco acima guarda até 60 caracteres do
        // utm_source ("email_blast_cross_gram…"): o INSERT falhava com "value too
        // long", devolvia 200 e a PerfectPay não reenviava. Foram 305 postbacks
        // perdidos desde 28/08, 111 deles vendas aprovadas. A coluna agora tem
        // 100 (init-database); o corte aqui garante que isso não volte a
        // derrubar uma venda, e vale também pro lead e pro log de CAPI abaixo.
        if (funnelSource) funnelSource = String(funnelSource).slice(0, 100);

        // ==================== SAVE TRANSACTION ====================
        const transactionId = `PP_${transactionCode}`;
        
        console.log(`💾 PerfectPay: Saving transaction: ${transactionId} for ${buyerEmail}`);
        
        try {
            await pool.queryRetry(`
                INSERT INTO transactions (
                    transaction_id, email, phone, name, product, value, 
                    monetizze_status, status, raw_data, funnel_language, funnel_source, created_at,
                    fbc, fbp, visitor_id, gclid
                ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, COALESCE($12, NOW()), $13, $14, $15, $16)
                ON CONFLICT (transaction_id) 
                DO UPDATE SET 
                    monetizze_status = $7,
                    status = $8,
                    raw_data = $9,
                    funnel_language = $10,
                    funnel_source = $11,
                    phone = COALESCE($3, transactions.phone),
                    fbc = COALESCE($13, transactions.fbc),
                    fbp = COALESCE($14, transactions.fbp),
                    visitor_id = COALESCE($15, transactions.visitor_id),
                    gclid = COALESCE($16, transactions.gclid),
                    updated_at = NOW()
            `, [
                transactionId,
                buyerEmail,
                finalPhone,
                buyerName,
                productName,
                saleAmount,
                `pp_${statusEnum}`,
                mappedStatus,
                JSON.stringify(body),
                funnelLanguage,
                funnelSource,
                saleDate,
                postbackFbc || null,
                postbackFbp || null,
                postbackVid || null,
                null
            ]);
            console.log(`✅ PerfectPay: Transaction saved: ${transactionId}`);
            kickResolveByEmail(pool, buyerEmail);

            // Painel ao vivo (/ao-vivo): compra aprovada entra no feed e no KPI de
            // vendas. Só enum 2/8 (aprovada/autorizada) — o 10 "completed" chega 30
            // dias depois com o mesmo id e não é venda nova. Memória só; fail-open.
            if (mappedStatus === 'approved' && (statusEnum === '2' || statusEnum === '8')) {
                try {
                    const livePresence = require('../lib/live-presence');
                    const raw = parseFloat(saleAmount) || 0;
                    const isBRL = (body.currency_enum || 0) === 1;
                    const usd = isBRL ? Math.round(raw * parseFloat(process.env.CONVERSION_BRL_TO_USD || '0.18') * 100) / 100 : raw;
                    const channel = isInstaProduct(productName, productCode) ? 'insta'
                        : isTinderProduct(productName, productCode) ? 'tinder' : 'whatsapp';
                    const cc = (buyerCountry && /^[A-Za-z]{2}$/.test(String(buyerCountry))) ? String(buyerCountry).toUpperCase() : null;
                    livePresence.pushPurchase({
                        tx: transactionId, funnel: `${channel}-${funnelLanguage || 'en'}`,
                        value: usd, currency: 'USD', product: productName, product_type: productType,
                        cc, vid: postbackVid || null, utm_campaign: utmCampaign || null,
                    });
                } catch (_) { /* nunca derruba o postback */ }
            }
        } catch (dbError) {
            console.error(`❌ PerfectPay DB ERROR: ${dbError.message}`);
            pool.query(`INSERT INTO postback_logs (content_type, body, created_at) VALUES ('PP_DB_ERROR', $1, NOW())`, 
                [JSON.stringify({ error: dbError.message, transactionId, email: buyerEmail, body })]).catch(() => {});
            throw dbError;
        }
        
        // ==================== UPDATE LEAD ====================
        if (buyerEmail) {
            const purchaseValue = parseFloat(saleAmount) || 0;
            const productIdentifier = `${productType}:${(productName || '').substring(0, 50)}`;

            // URL da jornada: funnel_events (WhatsApp/Insta) e, no Cash Club,
            // mymoney_leads.page_url. Sem isso o painel mostra "—" mesmo com a
            // URL gravada no lead do /csc.
            let _ppLanding = null;
            try {
                if (postbackVid) {
                    const _lr = await pool.query(`SELECT page_url FROM funnel_events WHERE visitor_id = $1 AND page_url IS NOT NULL AND page_url <> '' ORDER BY created_at ASC LIMIT 1`, [postbackVid]);
                    _ppLanding = _lr.rows[0]?.page_url || null;
                }
                if (!_ppLanding) {
                    const _mm = await pool.query(`SELECT page_url FROM mymoney_leads WHERE LOWER(email) = LOWER($1) AND page_url IS NOT NULL AND page_url <> '' ORDER BY created_at DESC LIMIT 1`, [buyerEmail]);
                    _ppLanding = _mm.rows[0]?.page_url || null;
                }
            } catch (_) { /* tabela pode não existir ainda */ }
            
            try {
                const leadUpdate = await pool.query(`
                    UPDATE leads 
                    SET status = CASE 
                        WHEN $1 = 'approved' THEN 'converted'
                        WHEN $1 IN ('cancelled', 'refunded', 'chargeback') AND status != 'converted' THEN 'lost'
                        WHEN $1 = 'pending_payment' AND status NOT IN ('converted', 'lost') THEN 'contacted'
                        ELSE status
                    END,
                    notes = COALESCE(notes, '') || E'\n[PerfectPay] ' || $2 || ' - ' || NOW()::text,
                    products_purchased = CASE 
                        WHEN $1 = 'approved' THEN 
                            CASE 
                                WHEN products_purchased IS NULL THEN ARRAY[$4]::TEXT[]
                                WHEN NOT ($4 = ANY(products_purchased)) THEN array_append(products_purchased, $4)
                                ELSE products_purchased
                            END
                        ELSE products_purchased
                    END,
                    total_spent = CASE 
                        WHEN $1 = 'approved' THEN COALESCE(total_spent, 0) + $5
                        WHEN $1 IN ('refunded', 'chargeback') THEN GREATEST(COALESCE(total_spent, 0) - $5, 0)
                        ELSE total_spent
                    END,
                    first_purchase_at = CASE 
                        WHEN $1 = 'approved' AND first_purchase_at IS NULL THEN NOW()
                        ELSE first_purchase_at
                    END,
                    last_purchase_at = CASE 
                        WHEN $1 = 'approved' THEN NOW()
                        ELSE last_purchase_at
                    END,
                    -- Backfill FB attribution from the postback metadata when the
                    -- funnel never captured it (typical for affiliate traffic).
                    fbc = COALESCE(fbc, $6),
                    fbp = COALESCE(fbp, $7),
                    utm_source = COALESCE(utm_source, $8),
                    utm_medium = COALESCE(utm_medium, $9),
                    utm_campaign = COALESCE(utm_campaign, $10),
                    utm_content = COALESCE(utm_content, $11),
                    utm_term = COALESCE(utm_term, $12),
                    visitor_id = COALESCE(visitor_id, $13),
                    landing_url = COALESCE(landing_url, $14),
                    updated_at = NOW()
                    WHERE LOWER(email) = LOWER($3)
                    RETURNING id, email, status, products_purchased, total_spent
                `, [mappedStatus, mappedStatus, buyerEmail, productIdentifier, purchaseValue,
                    postbackFbc || null, postbackFbp || null, utmSource, utmMedium, utmCampaign,
                    utmContent, utmTerm, postbackVid || null, _ppLanding]);
                
                if (leadUpdate.rows.length > 0) {
                    const lead = leadUpdate.rows[0];
                    console.log(`✅ PerfectPay Lead updated: ${buyerEmail} -> ${mappedStatus} | Products: ${lead.products_purchased?.join(', ') || 'none'} | Total: $${lead.total_spent}`);
                } else {
                    console.log(`⚠️ PerfectPay: No matching lead found for: ${buyerEmail}`);
                    // Auto-create lead from PerfectPay postback if approved
                    if (mappedStatus === 'approved') {
                        try {
                            const newLead = await pool.query(`
                                INSERT INTO leads (email, name, whatsapp, status, funnel_language, funnel_source,
                                    products_purchased, total_spent, first_purchase_at, last_purchase_at,
                                    fbc, fbp, utm_source, utm_medium, utm_campaign, utm_content, utm_term, visitor_id,
                                    created_at, updated_at, email_checkout, landing_url)
                                VALUES (LOWER($1), $2, $3, 'converted', $4, $5,
                                    ARRAY[$6]::TEXT[], $7, NOW(), NOW(),
                                    $8, $9, $10, $11, $12, $13, $14, $15,
                                    NOW(), NOW(), $16, $17)
                                RETURNING id, email
                            `, [buyerEmail, buyerName || '', finalPhone || '', funnelLanguage, funnelSource,
                                productIdentifier, purchaseValue,
                                postbackFbc || null, postbackFbp || null, utmSource, utmMedium, utmCampaign,
                                utmContent, utmTerm, postbackVid || null,
                                buyerEmail ? emailLookalike(buyerEmail) : null, _ppLanding]);
                            console.log(`✅ New lead auto-created from PerfectPay postback: ${buyerEmail} (id: ${newLead.rows[0]?.id})`);
                        } catch (insertErr) {
                            console.error(`⚠️ PerfectPay: Error auto-creating lead: ${insertErr.message}`);
                        }
                    }
                }
            } catch (leadErr) {
                console.error(`⚠️ PerfectPay: Error updating lead: ${leadErr.message}`);
            }
        }

        // ==================== TINDER FUNNEL: mark converted ====================
        // Produto Tinder Detect aprovado -> marca o lead do funil do Tinder como
        // convertido (tira da fila de recuperação e alimenta o funil do admin).
        // Casa por e-mail (lead-capture) ou visitor_id (cta manda `vid`).
        if (mappedStatus === 'approved' && isTinderProduct(productName, productCode)) {
            try {
                const upd = await pool.query(`
                    UPDATE tinder_spy_leads
                       SET converted = true, converted_at = COALESCE(converted_at, NOW())
                     WHERE id = (
                        SELECT id FROM tinder_spy_leads
                         WHERE (email IS NOT NULL AND LOWER(email) = LOWER($1))
                            OR ($2 <> '' AND visitor_id = $2)
                         ORDER BY created_at DESC LIMIT 1
                     )
                `, [buyerEmail || '', postbackVid || '']);
                if (upd.rowCount > 0) {
                    console.log(`🔥 Tinder lead marked CONVERTED (${buyerEmail || postbackVid})`);
                } else {
                    const affLabel = (typeof isAffiliateCode !== 'undefined' && isAffiliateCode) ? 'affiliate' : 'direct';
                    const handleGuess = (metadataSrc && !/^[A-Za-z0-9]{6,10}$/.test(metadataSrc))
                        ? String(metadataSrc).replace(/^@+/, '').slice(0, 40).toLowerCase()
                        : `(${affLabel}/checkout)`;
                    try {
                        const ins = await pool.query(`
                            INSERT INTO tinder_spy_leads (
                                ig_handle, username_searched, name, email, phone,
                                country, city, state,
                                utm_source, utm_medium, utm_campaign, utm_content, utm_term,
                                language, converted, converted_at, contact_captured_at,
                                furthest_step, furthest_step_rank, reached_checkout_at, created_at,
                                email_checkout, visitor_id
                            ) VALUES ($1, $1, $2, LOWER($3), $4, $5, $6, $7, $8, $9, $10, $11, $12,
                                      'en', true, NOW(), NOW(), 'checkout', 7, NOW(), NOW(),
                                      $13, $14)
                            RETURNING id
                        `, [
                            handleGuess || 'unknown',
                            buyerName || null,
                            buyerEmail || null,
                            buyerPhone || null,
                            buyerCountry || null,
                            buyerCity || null,
                            buyerState || null,
                            utmSource || null,
                            utmMedium || null,
                            utmCampaign || null,
                            utmContent || null,
                            utmTerm || null,
                            buyerEmail ? emailLookalike(buyerEmail) : null,
                            postbackVid || null,
                        ]);
                        console.log(`🔥 Tinder lead AUTO-CREATED from ${affLabel} purchase: ${buyerEmail || 'no email'} (id: ${ins.rows[0]?.id})`);
                    } catch (insErr) {
                        console.error('Tinder auto-create lead error:', insErr.message);
                    }
                }
            } catch (e) {
                console.error('Tinder converted mark error (non-blocking):', e.message);
            }
        }

        // ==================== INSTA FUNNEL: mark converted ====================
        // Produto Gram Detect aprovado -> marca o lead do funil de Instagram como
        // convertido (dashboard/funil e metricas de blast dependem disso).
        if (mappedStatus === 'approved' && isInstaProduct(productName, productCode)) {
            try {
                const upd = await pool.query(`
                    UPDATE insta_stalker_leads
                    SET converted = true, converted_at = COALESCE(converted_at, NOW())
                    WHERE id = (
                        SELECT id FROM insta_stalker_leads
                        WHERE (email IS NOT NULL AND LOWER(email) = LOWER($1))
                           OR ($2 <> '' AND visitor_id = $2)
                        ORDER BY created_at DESC LIMIT 1
                    )
                `, [buyerEmail || '', postbackVid || '']);
                if (upd.rowCount > 0) {
                    console.log(`📸 Insta lead marked CONVERTED (${buyerEmail || postbackVid})`);
                } else {
                    // Sem lead correspondente (típico de venda de AFILIADO / link direto
                    // pro checkout, onde o comprador nunca passou pelo lead-capture do
                    // nosso funil). Cria a linha convertida com os dados da PerfectPay
                    // pra que a venda + o lead apareçam no painel Insta Stalker.
                    const affLabel = (typeof isAffiliateCode !== 'undefined' && isAffiliateCode) ? 'affiliate' : 'direct';
                    const usernameGuess = (metadataSrc && !/^[A-Za-z0-9]{6,10}$/.test(metadataSrc))
                        ? metadataSrc.slice(0, 250)
                        : `(${affLabel}/checkout)`;
                    try {
                        const ins = await pool.query(`
                            INSERT INTO insta_stalker_leads (
                                username_searched, name, email, phone,
                                country, city, state,
                                utm_source, utm_medium, utm_campaign, utm_content, utm_term,
                                language, converted, converted_at, contact_captured_at,
                                furthest_step, furthest_step_rank, reached_checkout_at, created_at,
                                email_checkout
                            ) VALUES ($1, $2, LOWER($3), $4, $5, $6, $7, $8, $9, $10, $11, $12,
                                      'en', true, NOW(), NOW(), 'checkout', 7, NOW(), NOW(),
                                      $13)
                            RETURNING id
                        `, [
                            usernameGuess,
                            buyerName || null,
                            buyerEmail || null,
                            buyerPhone || null,
                            buyerCountry || null,
                            buyerCity || null,
                            buyerState || null,
                            utmSource || null,
                            utmMedium || null,
                            utmCampaign || null,
                            utmContent || null,
                            utmTerm || null,
                            buyerEmail ? emailLookalike(buyerEmail) : null
                        ]);
                        console.log(`📸 Insta lead AUTO-CREATED from ${affLabel} purchase: ${buyerEmail || 'no email'} (id: ${ins.rows[0]?.id})`);
                    } catch (insErr) {
                        console.error('Insta auto-create lead error:', insErr.message);
                    }
                }
            } catch (e) {
                console.error('Insta converted update error:', e.message);
            }

            // Entrega por WhatsApp (idempotente, gated por INSTA_WHATSAPP_DELIVERY).
            // Fire-and-forget: nunca bloqueia nem derruba o postback.
            try {
                const waUsername = (metadataSrc && !/^[A-Za-z0-9]{6,10}$/.test(metadataSrc) && !/^PPA/i.test(metadataSrc))
                    ? metadataSrc.slice(0, 60)
                    : null;
                sendInstaReportWhatsApp({
                    transactionId,
                    phone: buyerPhone,
                    name: buyerName,
                    username: waUsername,
                    lang: funnelLanguage || 'en'
                }).catch(err => console.error('insta-whatsapp hook error:', err.message));
            } catch (waErr) {
                console.error('insta-whatsapp hook error:', waErr.message);
            }
        }
        
        // ==================== FACEBOOK CAPI ====================
        try {
            // Try to get enriched data from the lead record
            let leadData = null;
            let matchMethod = 'none';
            
            if (buyerEmail) {
                const leadResult = await pool.query(
                    `SELECT ip_address, user_agent, fbc, fbp, gclid, country, country_code, city, state, name, target_gender, whatsapp, visitor_id, funnel_language, referrer 
                     FROM leads WHERE LOWER(email) = LOWER($1) ORDER BY created_at DESC LIMIT 1`,
                    [buyerEmail]
                );
                if (leadResult.rows.length > 0) {
                    leadData = leadResult.rows[0];
                    matchMethod = 'email';
                }
            }

            if (!leadData && isTinderProduct(productName, productCode)) {
                const tinderLead = await pool.query(
                    `SELECT ip_address, user_agent, fbc, fbp, gclid, country, country_code, city, state, name, target_gender,
                            COALESCE(phone_number, phone) AS whatsapp, visitor_id, language AS funnel_language, referrer
                       FROM tinder_spy_leads
                      WHERE (email IS NOT NULL AND LOWER(email) = LOWER($1))
                         OR ($2 <> '' AND visitor_id = $2)
                      ORDER BY created_at DESC LIMIT 1`,
                    [buyerEmail || '', postbackVid || '']
                );
                if (tinderLead.rows.length > 0) {
                    leadData = tinderLead.rows[0];
                    matchMethod = 'tinder_lead';
                }
            }

            // Cash Club grava em mymoney_leads. Completa IP/UA/fbc/fbp quando o
            // match em `leads` veio vazio ou incompleto (espelho atrasado).
            if (buyerEmail && (!leadData || !leadData.ip_address || !leadData.user_agent || !leadData.fbc || !leadData.fbp)) {
                try {
                    const mmQ = await pool.query(
                        `SELECT ip, user_agent, fbc, fbp, visitor_id FROM mymoney_leads
                          WHERE LOWER(email) = LOWER($1)
                             OR ($2 <> '' AND visitor_id = $2)
                          ORDER BY created_at DESC LIMIT 1`,
                        [buyerEmail, postbackVid || '']
                    );
                    if (mmQ.rows.length > 0) {
                        const mm = mmQ.rows[0];
                        if (!leadData) {
                            leadData = {
                                ip_address: mm.ip, user_agent: mm.user_agent,
                                fbc: mm.fbc, fbp: mm.fbp,
                                country_code: null, city: null, state: null,
                                name: buyerName, target_gender: null,
                                whatsapp: buyerPhone, visitor_id: mm.visitor_id || postbackVid,
                                funnel_language: funnelLanguage, referrer: null
                            };
                            matchMethod = 'mymoney_leads';
                        } else {
                            if (!leadData.ip_address && mm.ip) leadData.ip_address = mm.ip;
                            if (!leadData.user_agent && mm.user_agent) leadData.user_agent = mm.user_agent;
                            if (!leadData.fbc && mm.fbc) leadData.fbc = mm.fbc;
                            if (!leadData.fbp && mm.fbp) leadData.fbp = mm.fbp;
                            if (!leadData.visitor_id && mm.visitor_id) leadData.visitor_id = mm.visitor_id;
                        }
                    }
                } catch (_) { /* tabela pode não existir ainda */ }
            }
            
            // Enrichment from funnel_events if needed
            if (leadData && (!leadData.fbc || !leadData.fbp) && leadData.visitor_id) {
                const enrichResult = await pool.query(
                    `SELECT fbc, fbp FROM funnel_events 
                     WHERE visitor_id = $1 AND (fbc IS NOT NULL OR fbp IS NOT NULL)
                     ORDER BY created_at DESC LIMIT 1`,
                    [leadData.visitor_id]
                );
                if (enrichResult.rows.length > 0) {
                    if (!leadData.fbc && enrichResult.rows[0].fbc) leadData.fbc = enrichResult.rows[0].fbc;
                    if (!leadData.fbp && enrichResult.rows[0].fbp) leadData.fbp = enrichResult.rows[0].fbp;
                }
            }
            
            // Funil de Instagram grava em insta_stalker_leads: completa cidade/estado/
            // gênero-do-alvo/IP que o match por `leads` não enxerga (compradores Gram).
            try { leadData = await enrichLeadFromInsta(leadData, { email: buyerEmail, visitorId: postbackVid }); } catch (_e) {}

            if (leadData) {
                console.log(`📊 PerfectPay CAPI: Lead matched via [${matchMethod}] - fbc=${leadData.fbc ? 'Yes' : 'No'}, fbp=${leadData.fbp ? 'Yes' : 'No'}`);
            }
            
            const fbUserData = {
                email: buyerEmail,
                phone: leadData?.whatsapp || finalPhone || buyerPhone,
                firstName: fullerNamePP(leadData?.name, buyerName),
                ip: leadData?.ip_address || customer.ip || null,
                userAgent: leadData?.user_agent || customer.user_agent || null,
                fbc: postbackFbc || leadData?.fbc || null,
                fbp: postbackFbp || leadData?.fbp || null,
                country: leadData?.country_code || buyerCountry || null,
                city: leadData?.city || buyerCity || null,
                state: leadData?.state || buyerState || null,
                // Gênero do comprador = oposto do alvo que ele informou no funil.
                gender: genderFromTarget(leadData?.target_gender),
                externalId: leadData?.visitor_id || postbackVid || null
            };
            // Obs.: a Compra PerfectPay sai pelo catch-up (sendMissingCAPIPurchases),
            // que já completa cidade/estado pelo IP. Aqui o fbUserData serve só ao
            // Refund, então não chamamos IPinfo (evita latência no ACK do webhook).
            
            // Convert to USD (PerfectPay may send in USD already for international products)
            const valueRaw = parseFloat(saleAmount) || 0;
            // Check if currency is BRL (currency_enum 1) or assume USD for international
            const currencyEnum = body.currency_enum || 0;
            const isBRL = currencyEnum === 1;
            const brlToUsdRate = parseFloat(process.env.CONVERSION_BRL_TO_USD || '0.18');
            const valueUSD = isBRL ? Math.round((valueRaw * brlToUsdRate) * 100) / 100 : valueRaw;
            
            const fbCustomData = {
                content_name: productName,
                content_ids: [productCode || transactionCode],
                content_type: 'product',
                content_category: productType || 'digital_product',
                value: valueUSD,
                currency: 'USD',
                order_id: transactionId,
                num_items: 1
            };
            
            let eventSourceUrl = isTinderProduct(productName, productCode)
                ? 'https://go.zappdetect.com/tinder-en/'
                : funnelLanguage === 'es' 
                ? 'https://go.zappdetect.com/espanhol/' 
                : funnelLanguage === 'pt'
                ? 'https://go.zappdetect.com/portugues/'
                : funnelLanguage === 'fr'
                ? 'https://go.zappdetect.com/frances/'
                : funnelLanguage === 'it'
                ? 'https://go.zappdetect.com/italiano/'
                : funnelLanguage === 'de'
                ? 'https://go.zappdetect.com/alemao/'
                : 'https://go.zappdetect.com/ingles/';
            const eventId = `perfectpay_${transactionCode}_${statusEnum}`;
            const capiOptions = { language: funnelLanguage, eventTime: saleDate || null };
            // Produto do funil de Instagram -> Purchase vai para o pixel dedicado GRAM SPY.
            if (isInstaProduct(productName, productCode)) {
                // Pixel dedicado POR IDIOMA quando configurado (INSTA_PIXEL_ID_<LANG> +
                // INSTA_PIXEL_TOKEN_<LANG>); senao cai no GRAM SPY - 2026 (EN) padrao.
                // Assim cada campanha (ex.: PT) reporta no proprio pixel/conta de anuncios.
                const instaLang = String(funnelLanguage || 'en').toUpperCase();
                const instaPixelId = process.env['INSTA_PIXEL_ID_' + instaLang] || (INSTA_PIXELS.en && INSTA_PIXELS.en.id);
                const instaPixelToken = process.env['INSTA_PIXEL_TOKEN_' + instaLang] || (INSTA_PIXELS.en && INSTA_PIXELS.en.token);
                if (instaPixelId && instaPixelToken) {
                    capiOptions.pixelIds = [instaPixelId];
                    capiOptions.accessToken = instaPixelToken;
                    console.log(`📸 Insta product (${instaLang}) -> routing CAPI to pixel ${instaPixelId}`);
                }
            }
            applyTinderCapiPixel(capiOptions, productName, productCode);

            // Pixel próprio do DOMÍNIO de origem (gestor com pixel — ex.: zapstalker,
            // onde o produtor tem produtos próprios). O postback não traz o host, então
            // resolvemos pelo visitor_id (sck/src) → funnel_events.page_url. Se o host
            // tem pixel próprio, o Purchase/Refund vai pra ele (senão fica no padrão).
            // DOMÍNIO de ORIGEM da venda.
            // 1) `aff_host` carimbado pelo checkout do funil no metadata: é o host onde
            //    o anúncio pousou e a fonte mais confiável — existe mesmo quando o
            //    visitante nunca gerou evento de funil.
            // 2) Fallback: o postback não traz o host, então resolvemos pelo visitor_id
            //    (sck/src) → funnel_events.page_url.
            // Se o host tem pixel próprio, o Purchase/Refund vai pra ele (senão, padrão).
            try {
                const _mdHost = (typeof metadata !== 'undefined' && metadata) || body.metadata || {};
                const _carimbo = String((_mdHost.aff_host || _mdHost.affHost) || '').trim().toLowerCase();
                if (_carimbo) {
                    const domId = require('../services/afiliado-dominio').aplicarNoCapi(capiOptions, _carimbo);
                    if (domId) {
                        eventSourceUrl = `https://${_carimbo}/`;
                        console.log(`📸 aff_host carimbado ${_carimbo} -> Purchase no pixel ${domId}`);
                    }
                }
            } catch (_carimbo) { /* fail-open */ }
            // Mapa produto → pixel declarado pelo afiliado (popup): fallback
            // determinístico quando não há aff_host carimbado nem visitante.
            try {
                const _mdPx = (typeof metadata !== 'undefined' && metadata) || body.metadata || {};
                const _carimboPx = String((_mdPx.aff_host || _mdPx.affHost) || '').trim().toLowerCase();
                const _semHost = !_carimboPx || !require('../services/afiliado-dominio').aplicarNoCapi({}, _carimboPx);
                if (_semHost) {
                    const _commPx = Array.isArray(body.commission)
                        ? (body.commission.find((c) => c && (c.affiliation_type_enum_key === 'affiliate' || String(c.affiliation_type_enum) === '5')) || {}).affiliation_code
                        : null;
                    const _srcPx = (_mdPx.src || _mdPx.ref || _commPx || '').toString().trim().toUpperCase();
                    const _pcodePx = String(productCode || (body.plan && body.plan.code) || '').toUpperCase();
                    if (_srcPx && (_pcodePx || productName)) {
                        const _dono = await pool.query(
                            `SELECT email FROM afiliado_codigos WHERE codigo = $1 LIMIT 1`, [_srcPx]
                        ).catch(() => ({ rows: [] }));
                        const _emailAf = _dono.rows[0] ? String(_dono.rows[0].email || '') : '';
                        if (_emailAf) {
                            const _m = await require('../services/afiliado-produto-pixel').pixelDoProduto(_emailAf, _pcodePx, productName, (body.plan && body.plan.name) || null);
                            if (_m) {
                                capiOptions.pixelIds = [_m.pixel_id];
                                capiOptions.accessToken = _m.pixel_token;
                                capiOptions.pixelName = 'pixel do produto';
                                eventSourceUrl = `https://${_m.host}/`;
                                console.log(`📸 mapa produto ${_pcodePx} -> ${_emailAf} -> ${_m.host} -> pixel ${_m.pixel_id}`);
                            }
                        }
                    }
                }
            } catch (_mapaPx) { /* fail-open */ }
            try {
                const _vid = (typeof postbackVid !== 'undefined' && postbackVid) || (typeof resolvedVid !== 'undefined' && resolvedVid) || null;
                if (_vid) {
                    const gd = require('../services/gestor-domains');
                    // Varre as ÚLTIMAS page_urls do visitante e usa a 1ª que resolve um
                    // pixel de domínio. Antes pegava só a MAIS recente (LIMIT 1): se o
                    // último evento caísse num host sem pixel (ex.: go.zappdetect.com),
                    // o Purchase do zapstalker voltava pro pixel global. Agora é robusto.
                    const ev = await pool.query(
                        `SELECT page_url FROM funnel_events
                          WHERE visitor_id = $1 AND page_url IS NOT NULL AND page_url LIKE 'http%' AND page_url NOT ILIKE '%/upsell/%'
                          ORDER BY created_at DESC LIMIT 10`, [_vid]).catch(() => ({ rows: [] }));
                    const lang = String(funnelLanguage || 'en').toLowerCase();
                    for (const row of ev.rows) {
                        let u; try { u = new URL(row.page_url); } catch (_) { continue; }
                        // Página de UPSELL (pós-compra) não decide o pixel: o Purchase é do
                        // pixel do domínio do FRONT, onde o anúncio pousou. Upsells em outro
                        // domínio com pixel próprio (ex.: oakandtruth) desviavam o Purchase
                        // pro pixel errado e a campanha não enxergava a venda.
                        if (/\/upsell\//i.test(u.pathname)) continue;
                        // NoVSL (novsl.lovetrackinsta.com): não é gestor nem afiliado,
                        // mas o event_source_url precisa refletir o domínio real do
                        // funil. O pixel já foi resolvido por isInstaProduct() acima.
                        if (u.hostname.endsWith('lovetrackinsta.com')) {
                            eventSourceUrl = row.page_url;
                            console.log(`📸 NoVSL domínio ${u.hostname} -> event_source_url atualizado`);
                            break;
                        }
                        try {
                            const domId = require('../services/afiliado-dominio').aplicarNoCapi(capiOptions, u.hostname);
                            if (domId) {
                                eventSourceUrl = row.page_url;
                                console.log(`📸 Domínio do afiliado ${u.hostname} -> Purchase no pixel ${domId}`);
                                break;
                            }
                        } catch (_dom) { /* fail-open */ }
                        const isInsta = u.pathname.includes('/instagram/');
                        const rota = isInsta ? `/instagram/${lang}` : `/whatsapp/${lang}`;
                        // AFILIADO: venda de Instagram num host de afiliado (tryfidelo) manda o
                        // Purchase pro pixel GRAM ANTIGO do idioma — o mesmo que o navegador/CAPI
                        // do funil dispara lá. Gated por host; só age se o token legado estiver em
                        // env (senão cai no padrão do produtor abaixo). Produtor nunca é tocado.
                        if (isInsta) {
                            try {
                                const affPix = require('../services/affiliate-pixel');
                                if (affPix.isAffiliateHost(u.hostname)) {
                                    const ap = affPix.affiliatePixel(lang);
                                    if (ap && ap.id && ap.token) {
                                        capiOptions.pixelIds = [ap.id];
                                        capiOptions.accessToken = ap.token;
                                        capiOptions.pixelName = 'GRAM afiliado';
                                        eventSourceUrl = row.page_url;
                                        console.log(`📸 Afiliado ${u.hostname} -> Purchase no pixel antigo ${ap.id}`);
                                        break;
                                    }
                                }
                            } catch (_e) { /* fail-open */ }
                        }
                        const px = gd.pixelForRequest(u.hostname, rota);
                        if (px && px.id && px.token) {
                            capiOptions.pixelIds = [px.id];
                            capiOptions.accessToken = px.token;
                            capiOptions.pixelName = px.name || null;
                            capiOptions.extraPixels = gd.extraPixelsForRequest(u.hostname, rota);
                            // Passa a page_url REAL como event_source_url: o
                            // sanitizeEventSourceUrl decide (domínio real + caminho
                            // neutro p/ hosts na allowlist tipo zapstalker; senão
                            // go.zappdetect). Recupera atribuição do Purchase.
                            eventSourceUrl = row.page_url;
                            console.log(`📸 Domínio ${u.hostname} -> CAPI no pixel próprio ${px.id}${px.name ? ' (' + px.name + ')' : ''}`);
                            break;
                        }
                    }
                }
            } catch (_e) { /* fail-open: mantém o pixel resolvido acima */ }

            // Pixel por BM (escopado): o lead guardou ad_pixel (do ?px do anúncio).
            // Se for um id válido no pool, o Purchase/Refund vai pro pixel daquela BM.
            try {
                const _vidPx = (typeof postbackVid !== 'undefined' && postbackVid) || (typeof resolvedVid !== 'undefined' && resolvedVid) || null;
                if (_vidPx) {
                    const pxPool = require('../services/cloak-pixel-pool');
                    const lr = await pool.query(`SELECT ad_pixel FROM (SELECT ad_pixel, created_at FROM leads WHERE visitor_id = $1 AND ad_pixel IS NOT NULL AND ad_pixel <> '' UNION ALL SELECT ad_pixel, created_at FROM insta_stalker_leads WHERE visitor_id = $1 AND ad_pixel IS NOT NULL AND ad_pixel <> '') x ORDER BY created_at DESC LIMIT 1`, [_vidPx]).catch(() => ({ rows: [] }));
                    const _pxFunnel = (typeof isInstaProduct === 'function' && isInstaProduct(productName, productCode)) ? 'instagram' : 'whatsapp';
                    const pxp = pxPool.resolve(lr.rows[0] && lr.rows[0].ad_pixel, _pxFunnel);
                    if (pxp && pxp.id && pxp.token) {
                        capiOptions.pixelIds = [pxp.id];
                        capiOptions.accessToken = pxp.token;
                        capiOptions.pixelName = pxp.name || null;
                        console.log(`📸 BM px ${pxp.id} (${pxp.name || '-'}) -> CAPI`);
                    }
                }
            } catch (_e2) { /* fail-open */ }

            // Afiliado sem commission: a PerfectPay manda o código como
            // metadata.src (PPA…) e o array commission pode vir vazio. Sem isso a
            // venda não entra no placar do afiliado e o Purchase não vai pro pixel
            // dele. O código só é aceito se existir no mapa de afiliados.
            if (!(Array.isArray(body.commission) && body.commission.length)
                && metadataSrc && /^PPA[0-9A-Z]{3,}$/i.test(String(metadataSrc).trim())) {
                try {
                    const codigoSrc = String(metadataSrc).trim().toUpperCase();
                    const achou = await pool.query(`SELECT 1 FROM afiliado_codigos WHERE codigo = $1 LIMIT 1`, [codigoSrc]);
                    if (achou.rows.length) {
                        body.commission = [{
                            affiliation_code: codigoSrc,
                            affiliation_type_enum: '5',
                            affiliation_type_enum_key: 'affiliate',
                            commission_amount: 0,
                        }];
                        console.log(`🔖 PerfectPay: afiliado ${codigoSrc} recuperado do metadata.src (sem commission)`);
                    }
                } catch (_srcAff) { /* fail-open */ }
            }

            if (applyVireonCapiPixel(capiOptions, productName, productCode, body)) {
                if (!/\/dfc(\/|$)/i.test(eventSourceUrl) && !/vireon/i.test(eventSourceUrl)) {
                    eventSourceUrl = 'https://vireonprotocol.pro/dfc/';
                }
                console.log(`📸 Vireon -> CAPI no pixel do /dfc`);
            }
            
            // Status 12 and 1: InitiateCheckout already sent by frontend (Browser Pixel + CAPI)
            // Sending again here would create DUPLICATE events in Ads Manager
            if (statusEnum === '12' || statusEnum === '1') {
                console.log(`ℹ️ PerfectPay Status ${statusEnum}: InitiateCheckout NOT sent via postback (already sent by frontend)`);
            }
            
            // Status 2, 8, 10 = approved/authorized/completed -> Purchase
            if (statusEnum === '2' || statusEnum === '8' || statusEnum === '10') {
                // Dedup check
                let alreadySent = false;
                try {
                    const dupCheck = await pool.query(
                        `SELECT id FROM capi_purchase_logs WHERE transaction_id = $1 AND capi_success = true LIMIT 1`,
                        [transactionId]
                    );
                    alreadySent = dupCheck.rows.length > 0;
                } catch (dupErr) {}
                
                if (alreadySent) {
                    console.log(`⚠️ PerfectPay CAPI: Purchase already sent for ${transactionId} - SKIPPING`);
                } else if (!renovacaoOrigem && await alreadyBoughtThisUpsell(pool, {
                    email: buyerEmail,
                    productName,
                    productCode,
                    productType,
                    currentTransactionId: transactionId,
                })) {
                    // Renovação repete o MESMO produto do próprio assinante: o dedup
                    // de upsell engoliria todas as cobranças recorrentes, deixando a
                    // renovação sem Purchase para sempre. Por isso ele só vale para
                    // venda nova/upsell (renovacaoOrigem fica de fora).
                    console.log(`🚫 PerfectPay CAPI: Repeat upsell ${productType} for ${buyerEmail} — skipping Purchase (already bought this SKU)`);
                    await markCapiSkipped(pool, {
                        transactionId, email: buyerEmail, productName,
                        funnelLanguage, funnelSource, reason: 'skipped_repeat_upsell',
                    });
                } else if (!hasPaidMetaSignal({
                    fbc: fbUserData.fbc,
                    fbclid: effectiveFbclid,
                    utmSource: effectiveUtmSource,
                    atk: effectiveAtk,
                })) {
                    console.log(`🚫 PerfectPay CAPI: Purchase skipped for ${transactionId} — no paid Meta signal (email/organic). Aligns with Utmify.`);
                    await markCapiSkipped(pool, {
                        transactionId, email: buyerEmail, productName,
                        funnelLanguage, funnelSource, reason: 'skipped_not_meta',
                    });
                } else {
                    // Schedule delayed CAPI (same pattern as Monetizze - wait for enrichPurchase)
                    console.log(`⏳ PerfectPay CAPI: Scheduling delayed Purchase for ${transactionId} in 30s...`);
                    setTimeout(() => {
                        console.log(`⏰ PerfectPay CAPI: Delayed trigger for ${transactionId} - running catch-up...`);
                        sendMissingCAPIPurchases().catch(err => console.error('PerfectPay delayed CAPI error:', err.message));
                        sendMissingGoogleAdsPurchases().catch(err => console.error('PerfectPay delayed Google Ads error:', err.message));
                    }, 30000);
                }
            }
            
            // Status 7 = refunded
            if (statusEnum === '7' || mappedStatus === 'refunded') {
                console.log(`📤 PerfectPay: Sending Refund to Facebook CAPI...`);
                await sendToFacebookCAPI('Refund', fbUserData, fbCustomData, eventSourceUrl, `${eventId}_refund`, capiOptions);
            }
            
            // Status 9 = chargeback
            if (statusEnum === '9' || mappedStatus === 'chargeback') {
                console.log(`📤 PerfectPay: Sending Refund (chargeback) to Facebook CAPI...`);
                await sendToFacebookCAPI('Refund', fbUserData, fbCustomData, eventSourceUrl, `${eventId}_chargeback`, capiOptions);
            }
            
        } catch (capiError) {
            console.error('PerfectPay CAPI error (non-blocking):', capiError.message);
        }
        
        // ==================== REGISTER REFUND/CHARGEBACK ====================
        if (mappedStatus === 'refunded' || mappedStatus === 'chargeback') {
            try {
                const refundProtocol = `PP-${transactionCode.substring(0, 12).toUpperCase()}`;
                const refundType = mappedStatus === 'chargeback' ? 'chargeback' : 'refund';
                
                const existing = await pool.query(
                    'SELECT id FROM refund_requests WHERE transaction_id = $1',
                    [transactionId]
                );
                
                if (existing.rows.length === 0) {
                    await pool.query(`
                        INSERT INTO refund_requests (
                            protocol, full_name, email, phone, product, reason, 
                            status, source, refund_type, transaction_id, value, funnel_language, created_at
                        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, NOW())
                    `, [
                        refundProtocol,
                        buyerName || 'N/A',
                        buyerEmail,
                        buyerPhone || null,
                        productName,
                        refundType === 'chargeback' ? 'Chargeback - Disputa de cartão' : 'Reembolso via PerfectPay',
                        'approved',
                        'perfectpay',
                        refundType,
                        transactionId,
                        parseFloat(saleAmount) || 0,
                        funnelLanguage
                    ]);
                    console.log(`📥 PerfectPay ${refundType.toUpperCase()} registered: ${refundProtocol}`);
                }
            } catch (refundError) {
                console.error('PerfectPay refund registration error:', refundError.message);
            }
        }
        
        // Summary log
        console.log(`📋 PERFECTPAY SUMMARY: tx=${transactionId} | email=${buyerEmail || 'none'} | status=${statusEnum} (${mappedStatus}) | detail=${statusDetail} | product=${productName} | value=$${saleAmount} | lang=${funnelLanguage} | type=${productType}`);
        
        // ==================== ACTIVECAMPAIGN: PerfectPay Transaction Event ====================
        // Send transaction event to ActiveCampaign (async, non-blocking)
        if (buyerEmail && mappedStatus) {
            setImmediate(async () => {
                try {
                    const acEventMap = {
                        'abandoned_checkout': 'checkout_abandoned',
                        'cancelled': 'sale_cancelled',
                        'refunded': 'sale_cancelled',
                        'chargeback': 'sale_cancelled',
                        'approved': 'sale_approved'
                    };
                    const acEvent = acEventMap[mappedStatus];
                    if (acEvent) {
                        await activeCampaign.processEvent(acEvent, funnelLanguage || 'en', {
                            email: buyerEmail,
                            name: buyerName || '',
                            phone: buyerPhone || '',
                            productName: productName || '',
                            transactionValue: saleAmount || '0'
                        }, { funnelType: detectFunnelType(productName, productCode) });
                        console.log(`📧 ActiveCampaign: ${acEvent} event sent for ${buyerEmail} (${funnelLanguage}) [PerfectPay]`);
                    }
                } catch (acError) {
                    console.error('ActiveCampaign PerfectPay event error (non-blocking):', acError.message);
                }
            });
        }

        // ==================== RECUSA DE UPSELL DE FUNIL (comprador) ====================
        // O sale_cancelled do AC exclui de propósito quem já tem compra aprovada,
        // porque a copy dele diz "sua compra falhou, tente de novo" — mensagem
        // errada pra quem comprou o front e foi recusado no upsell. Resultado
        // medido em 30 dias: 2.713 pessoas (91/dia) sem e-mail nenhum, e é o
        // melhor público que existe, com US$108 já gastos em média cada.
        //
        // A guarda de "já comprou" e o dedupe ficam no serviço, que também
        // sorteia o grupo de controle. Fire-and-forget, nunca lança.
        if (statusEnum === '5' && buyerEmail && !isCreditProduct(productName, productCode)) {
            sendCreditRefusalRecovery(pool, {
                email: buyerEmail,
                name: buyerName,
                productCode,
                productName,
                planCode,
                language: funnelLanguage,
                country: buyerCountry,
                statusDetail,
                fluxo: 'funil',
            });
        }

        // ==================== BACKEND DELIVERY EMAIL (front purchase) ====================
        if (buyerEmail && mappedStatus === 'approved' && productType === 'front') {
            setImmediate(async () => {
                const sendTo = async (toEmail, tag) => {
                    try {
                        const r = await deliveryService.sendDeliveryEmail({
                            email: toEmail,
                            funnelType: detectFunnelType(productName, productCode),
                            language: funnelLanguage,
                            productType,
                            name: buyerName || '',
                            phone: buyerPhone || '',
                            // Raw PerfectPay sale_code (body.code) — matches what the
                            // console stores, so the signed access link ties the new
                            // account to this exact purchase (pp_sale_code).
                            saleCode: transactionCode || ''
                        });
                        if (r.sent) console.log(`📦 [PP] Delivery email enviado p/ ${toEmail}${tag} (${r.funnel}/${r.lang}) camp=${r.campaignId}`);
                        else console.log(`📦 [PP] Delivery skip (${toEmail}${tag}): ${r.reason}${r.detail ? ' — ' + r.detail : ''}`);
                    } catch (delErr) {
                        console.error(`PerfectPay delivery email error (${toEmail}${tag}, non-blocking):`, delErr.message);
                    }
                };
                // 1) email do CHECKOUT (buyerEmail já é o real, resolvido do lookalike)
                await sendTo(buyerEmail, '');
                // 2) email do FUNIL (se o lead trocou o email no checkout, entrega nos DOIS).
                //    O par liga checkout_real(email_original) -> funnel_email. O dedupe do
                //    serviço de entrega evita enviar duas vezes pro mesmo email.
                try {
                    const fq = await pool.query(
                        `SELECT funnel_email FROM checkout_email_pairs
                          WHERE LOWER(email_original) = LOWER($1) AND funnel_email IS NOT NULL
                          ORDER BY updated_at DESC LIMIT 1`, [buyerEmail]);
                    const funnelEmail = fq.rows[0] && fq.rows[0].funnel_email;
                    if (funnelEmail && funnelEmail.toLowerCase() !== String(buyerEmail).toLowerCase()) {
                        await sendTo(funnelEmail, ' [funil]');
                    }
                } catch (fe) { console.error('delivery funnel_email lookup (non-blocking):', fe.message); }
            });
        }

        // ESTÁGIO DE COMPRA/ESTEIRA DO FUNIL (painel) — go-forward p/ PerfectPay (processador real).
        // Só produtos da campanha ATUAL (2027).
        if (mappedStatus === 'approved' && /2027/.test(productName || '')) {
            setImmediate(() => markFunnelPurchaseStage({
                resolvedVid: postbackVid, leadVid: null,
                email: buyerEmail, phone: finalPhone || buyerPhone,
                productType, mappedStatus,
            }));
        }

        // ==================== CANCEL EMAIL FUNNEL ON PURCHASE ====================
        if (buyerEmail && mappedStatus === 'approved') {
            setImmediate(async () => {
                try {
                    const cancelResult = await dispatchService.cancelEmailFunnel(buyerEmail, 'sale_approved');
                    if (cancelResult.cancelled) {
                        console.log(`📧 PerfectPay: Email funnel cancelled for buyer ${buyerEmail}: ${cancelResult.scheduledCancelled} emails cancelled, ${cancelResult.listsRemoved} lists cleaned`);
                    }
                } catch (cancelErr) {
                    console.error('PerfectPay cancel email funnel error (non-blocking):', cancelErr.message);
                }
            });
        }
        
        // Return success (PerfectPay expects 200 OK)
        res.status(200).json({ status: 'ok' });
        
    } catch (error) {
        console.error('❌ PerfectPay Webhook CRITICAL error:', error.message);
        console.error('❌ Stack:', error.stack);
        
        try {
            await pool.query(`INSERT INTO postback_logs (content_type, body, created_at) VALUES ('PP_CRITICAL_ERROR', $1, NOW())`, 
                [JSON.stringify({ 
                    error: error.message, 
                    stack: error.stack?.substring(0, 500),
                    body: req.body || {}
                })]);
        } catch (logErr) {
            console.error('Failed to log PerfectPay error to DB:', logErr.message);
        }
        
        // Se foi erro TRANSITÓRIO de banco (ex.: "too many clients already",
        // conexão caiu/timeout), respondemos 503 DE PROPÓSITO: assim a PerfectPay
        // REENVIA o webhook mais tarde e a venda não se perde (foi o que aconteceu
        // com a venda do Bird — o banco engasgou e devolvíamos 200 = "entregue").
        // Para erros lógicos/permanentes seguimos com 200 pra não gerar retries infinitos.
        if (pool.isTransientDbError && pool.isTransientDbError(error)) {
            console.warn('⚠️ PerfectPay: erro transitório de banco — respondendo 503 para forçar reenvio do webhook');
            return res.status(503).json({ status: 'retry', message: 'transient db error, please retry' });
        }
        res.status(200).json({ status: 'ok' });
    }
}

// Admin: Fix PerfectPay transaction dates (BRT timezone correction)
router.post('/api/admin/fix-perfectpay-dates', authenticateToken, requireAdmin, async (req, res) => {
    try {
        // PerfectPay date_created is in BRT but was stored as UTC.
        // Re-parse from raw_data and store with correct timezone offset.
        const ppTransactions = await pool.query(`
            SELECT id, transaction_id, raw_data, created_at
            FROM transactions 
            WHERE funnel_source = 'perfectpay' AND transaction_id LIKE 'PP_%'
        `);
        
        let fixed = 0;
        let skipped = 0;
        const details = [];
        
        for (const tx of ppTransactions.rows) {
            const rawData = typeof tx.raw_data === 'string' ? JSON.parse(tx.raw_data) : tx.raw_data;
            const dateCreated = rawData?.date_created;
            
            if (!dateCreated) {
                skipped++;
                continue;
            }
            
            const correctedDate = new Date(dateCreated.replace(' ', 'T') + '-03:00');
            if (isNaN(correctedDate.getTime())) {
                skipped++;
                continue;
            }
            
            const oldDate = new Date(tx.created_at);
            const diffHours = Math.abs(correctedDate.getTime() - oldDate.getTime()) / (1000 * 60 * 60);
            
            if (diffHours > 0.1) {
                await pool.query(
                    'UPDATE transactions SET created_at = $1 WHERE id = $2',
                    [correctedDate, tx.id]
                );
                details.push({
                    transaction_id: tx.transaction_id,
                    old_created_at: tx.created_at,
                    new_created_at: correctedDate.toISOString(),
                    diff_hours: diffHours.toFixed(1)
                });
                fixed++;
            } else {
                skipped++;
            }
        }
        
        console.log(`🔧 PerfectPay date fix: ${fixed} fixed, ${skipped} skipped`);
        res.json({ success: true, fixed, skipped, total: ppTransactions.rows.length, details });
    } catch (error) {
        console.error('Error fixing PerfectPay dates:', error);
        res.status(500).json({ error: error.message });
    }
});

// Admin: Debug PerfectPay webhooks
router.get('/api/admin/debug/perfectpay-webhooks', authenticateToken, requireAdmin, async (req, res) => {
    try {
        const dbLogs = await pool.query(`
            SELECT id, content_type, body, created_at 
            FROM postback_logs 
            WHERE content_type LIKE 'perfectpay%' OR content_type LIKE 'PP_%'
            ORDER BY created_at DESC 
            LIMIT 30
        `);
        
        res.json({
            memoryCount: recentPerfectPayWebhooks.length,
            dbLogCount: dbLogs.rows.length,
            info: 'PerfectPay webhook debug. Configure webhook URL in PerfectPay dashboard.',
            webhookUrl: 'https://go.zappdetect.com/api/postback/perfectpay',
            alternateUrl: 'https://painel.xaimonitor.com/api/postback/perfectpay',
            recentWebhooks: recentPerfectPayWebhooks,
            dbLogs: dbLogs.rows
        });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

router.all('/api/postback/perfectpay', perfectpayWebhookHandler);

// ---- Helpers de mapeamento Paggins → PerfectPay (reuso do handler) ----
function pgStatusToEnum(status) {
    const s = String(status || '').toUpperCase();
    if (['PAID', 'APPROVED', 'COMPLETED', 'SUCCEEDED', 'SUCCESS'].includes(s)) return '2';
    if (['REFUNDED', 'REFUND'].includes(s)) return '7';
    if (['CHARGEBACK', 'CHARGED_BACK', 'DISPUTE'].includes(s)) return '9';
    if (['CANCELLED', 'CANCELED', 'VOID'].includes(s)) return '6';
    if (['FAILED', 'REFUSED', 'DECLINED', 'FAILURE'].includes(s)) return '5';
    if (['PENDING', 'WAITING', 'PROCESSING', 'IN_PROCESS'].includes(s)) return '1';
    return '0';
}

// Verifica a assinatura do webhook Paggins. Header `X-Paggins-Signature` no
// formato `t=<unix>,v1=<hmac>`, onde hmac = HMAC-SHA256(`${t}.${rawBody}`) com
// o secret `whsec_...`. Comparação timing-safe.
function verifyPagginsSignature(rawBuf, sigHeader, secret) {
    if (!secret) return { status: 'no_secret' };
    if (!sigHeader) return { status: 'no_header' };
    try {
        const parts = {};
        String(sigHeader).split(',').forEach((kv) => {
            const i = kv.indexOf('=');
            if (i > 0) parts[kv.slice(0, i).trim()] = kv.slice(i + 1).trim();
        });
        const t = parts.t;
        const v1 = parts.v1;
        if (!t || !v1) return { status: 'malformed' };
        const crypto = require('crypto');
        const signed = `${t}.${rawBuf.toString('utf8')}`;
        const expected = crypto.createHmac('sha256', secret).update(signed).digest('hex');
        const a = Buffer.from(expected);
        const b = Buffer.from(v1);
        const ok = a.length === b.length && crypto.timingSafeEqual(a, b);
        return { status: ok ? 'valid' : 'invalid' };
    } catch (e) {
        return { status: 'error', error: e.message };
    }
}

// Normaliza o pedido do Paggins (payload.data) para o formato que o
// perfectpayWebhookHandler espera, reusando toda a cadeia (transação, conversão
// insta, CAPI, entrega). kidshield = loja do funil Instagram EN: forçamos
// productName "Gram Detect" (dispara isInstaProduct → pixel/entrega gram + lang
// en) e o tier pelo orderType (MAIN=front, UPSELL/DOWNSELL=upsell).
function mapPagginsToPerfectPay(payload) {
    const d = (payload && payload.data) || {};
    const cv = d.conversionData || {};
    const cust = d.customer || {};
    const orderType = String(d.orderType || '').toUpperCase();
    const isUpsell = orderType === 'UPSELL' || orderType === 'DOWNSELL';
    const productName = isUpsell ? `Gram Detect ${d.productName || 'Upsell'}` : 'Gram Detect';
    // Valor do Purchase. O Paggins cobra na moeda LOCAL do comprador (INR/EUR/…,
    // Mercado Global), mas manda o preço base em originalPrice/originalCurrency
    // (USD). Mandar o valor local rotulado como USD inflava o Purchase no Meta
    // (₹4.882 virava US$4.882). Prefere o original; cai pro totalAmount local.
    const origCcy = String(d.originalCurrency || '').toUpperCase();
    let value;
    let ccy;
    if (origCcy && d.originalPrice != null) {
        value = d.originalPrice;
        ccy = origCcy;
    } else {
        value = (d.totalAmount != null ? d.totalAmount
            : (d.effectiveAmount != null ? d.effectiveAmount
                : (d.netAmount != null ? d.netAmount : 0)));
        ccy = String(d.effectiveCurrency || d.currency || 'USD').toUpperCase();
    }
    const sck = cv.sck || cv.cid || cv.clickid || null;
    const oid = d.globalOrderId || d.orderId || d.id || Date.now();
    return {
        token: process.env.PERFECTPAY_WEBHOOK_TOKEN || undefined,
        code: `PG_${oid}`,
        sale_amount: value,
        currency_enum: ccy === 'BRL' ? 1 : 2,
        sale_status_enum: pgStatusToEnum(d.status),
        sale_status_detail: `paggins:${(payload && payload.event) || ''}:${d.status || ''}`,
        date_created: null,
        product: { code: null, name: productName, external_reference: d.productId || null },
        plan: { code: null, name: d.productName || null },
        customer: {
            full_name: cust.fullName || null,
            email: cust.email || null,
            phone_area_code: '',
            phone_number: cust.phoneNumber || null,
            country: null, state: null, city: null,
            language: 'en',
        },
        metadata: {
            src: sck,
            sck: sck,
            utm_source: cv.utm_source || null,
            utm_medium: cv.utm_medium || null,
            utm_campaign: cv.utm_campaign || null,
            utm_content: cv.utm_content || null,
            utm_term: cv.utm_term || null,
            fbclid: cv.fbclid || null,
            gclid: cv.gclid || null,
        },
        // Afiliado: o Paggins manda affiliateCode/affiliateId/affiliateCommission
        // no data do webhook. Mapeamos para o formato commission[] que a PerfectPay
        // usa e que o afiliados-mapa.js lê para aprender códigos novos.
        commission: d.affiliateCode ? [{
            affiliation_code: d.affiliateCode,
            affiliation_type_enum: '5',
            affiliation_type_enum_key: 'affiliate',
            name: null,
            email: null,
            commission_amount: d.affiliateCommission || 0,
            _paggins_affiliate_id: d.affiliateId || null,
        }] : [],
        _paggins: payload,
    };
}

// Packs de crédito do console vendidos pelo Paggins (productId = id do checkout).
// O plan name codifica o crédito BASE (credits+bonus, sem o +50% da 1ª recarga),
// que é o que o packageByPlanName do console soma pra achar o pacote.
const PAGGINS_CREDIT_PRODUCTS = {
    'bebaee6b-c31f-4c0f-a8b0-884b6239e5f4': 'Gram Detect Credits 600+100',   // p2 · 1.050
    '0fc8f785-0b59-4d7d-8f5c-c1acf3386858': 'Gram Detect Credits 1500+300',  // p3 · 2.700
    '02fc4fb0-6868-4d92-b978-629fec0b8dcd': 'Gram Detect Credits 5000+1000', // p4 · 9.000
};
function isPagginsCredit(d) {
    return !!(d && (PAGGINS_CREDIT_PRODUCTS[d.productId] || /credit/i.test(d.productName || '')));
}

// ==================== PAGGINS WEBHOOK (migração PerfectPay→Paggins) ====================
// FASE 1 — CAPTURA: a central de ajuda do Paggins não publica o formato do payload
// nem o esquema de autenticação. Este handler só RECEBE, LOGA (postback_logs +
// buffer em memória) e responde 200, pra capturarmos o JSON real numa venda de
// teste. Depois montamos o parsing completo (status → Purchase CAPI/pixel/Google
// + entrega por e-mail + atribuição), espelhando perfectpayWebhookHandler.
async function pagginsWebhookHandler(req, res) {
    if (req.method === 'GET') {
        // Dump dos payloads capturados, protegido pelo SECRET do webhook (mesma
        // chave usada pra validar a assinatura). Lê do banco (postback_logs), então
        // sobrevive a redeploy. Uso: GET /api/postback/paggins?dump=<whsec_...>.
        // Só habilita se PAGGINS_WEBHOOK_SECRET estiver na env (comparação timing-safe).
        const dumpTok = req.query && req.query.dump ? String(req.query.dump) : '';
        if (dumpTok) {
            const secret = process.env.PAGGINS_WEBHOOK_SECRET || '';
            let okTok = false;
            try {
                const crypto = require('crypto');
                const a = Buffer.from(dumpTok);
                const b = Buffer.from(secret);
                okTok = !!secret && a.length === b.length && crypto.timingSafeEqual(a, b);
            } catch (_e) { okTok = false; }
            if (!okTok) return res.status(403).json({ error: 'invalid dump token' });
            try {
                const dbLogs = await pool.query(`
                    SELECT id, body, created_at FROM postback_logs
                    WHERE content_type = 'paggins_webhook'
                    ORDER BY created_at DESC LIMIT 20
                `);
                return res.json({
                    phase: 'capture',
                    memory: recentPagginsWebhooks,
                    db: dbLogs.rows,
                });
            } catch (e) {
                return res.status(500).json({ error: e.message });
            }
        }
        return res.json({
            status: 'ok',
            message: 'Paggins webhook endpoint is working! Use POST to send order/payment events.',
            phase: 'capture',
            timestamp: new Date().toISOString(),
        });
    }
    // ===== POST: processa (adaptador → perfectpayWebhookHandler) =====
    // O body chega como Buffer (rota montada com express.raw no server.js, pra
    // termos os bytes exatos da assinatura). Fallback: objeto já parseado.
    let rawBuf = null;
    let payload = {};
    try {
        if (Buffer.isBuffer(req.body)) {
            rawBuf = req.body;
            payload = JSON.parse(rawBuf.toString('utf8') || '{}');
        } else if (typeof req.body === 'string') {
            rawBuf = Buffer.from(req.body);
            payload = JSON.parse(req.body || '{}');
        } else {
            payload = req.body || {};
            rawBuf = Buffer.from(JSON.stringify(payload));
        }
    } catch (e) {
        payload = {};
        rawBuf = Buffer.isBuffer(req.body) ? req.body : Buffer.from('');
    }

    const event = (payload && payload.event) || req.headers['x-paggins-event'] || '';
    const data = (payload && payload.data) || {};
    // Pedido cancelado às vezes chega com o evento certo e o status ainda PAID.
    // Sem isto o dedup via "já aprovado" e a semana continuava cobrando.
    if (/cancel/i.test(String(event))) {
        const st = String(data.status || '').toUpperCase();
        if (!['REFUNDED', 'REFUND', 'PARTIALLY_REFUNDED', 'CHARGEBACK', 'CHARGED_BACK', 'DISPUTE'].includes(st)) {
            data.status = 'CANCELLED';
        }
    }
    const sig = verifyPagginsSignature(rawBuf, req.headers['x-paggins-signature'] || '', process.env.PAGGINS_WEBHOOK_SECRET);

    // Log de captura (não-bloqueante) — mantém o dump funcionando + status da assinatura.
    try {
        const entry = {
            timestamp: new Date().toISOString(),
            event,
            sig: sig.status,
            headers: {
                'x-paggins-signature': req.headers['x-paggins-signature'] || null,
                'x-paggins-event': req.headers['x-paggins-event'] || null,
                'user-agent': req.headers['user-agent'] || null,
            },
            body: payload,
        };
        recentPagginsWebhooks.unshift(entry);
        if (recentPagginsWebhooks.length > 50) recentPagginsWebhooks.pop();
        pool.query(
            `INSERT INTO postback_logs (content_type, body, created_at) VALUES ($1, $2, NOW())`,
            ['paggins_webhook', JSON.stringify({ event, sig: sig.status, headers: entry.headers, body: payload })]
        ).catch(() => {});
    } catch (_e) {}

    console.log(`📥 Paggins webhook: event=${event} status=${data.status || '?'} sig=${sig.status} order=${data.globalOrderId || data.orderId || '?'}`);

    // Assinatura inválida: só BLOQUEIA com PAGGINS_WEBHOOK_STRICT=1. Enquanto
    // confirmamos o formato da chave com um evento real, roda em log-only.
    if (sig.status === 'invalid' && process.env.PAGGINS_WEBHOOK_STRICT === '1') {
        console.warn('🚫 Paggins webhook rejeitado: assinatura inválida (strict).');
        return res.status(403).json({ error: 'invalid signature' });
    }

    // Evento de teste do Paggins: não dispara Purchase/entrega.
    if (data.isTest === true || event === 'webhook.test') {
        return res.status(200).json({ received: true, test: true, sig: sig.status });
    }

    // Sem e-mail não dá pra atribuir/entregar — loga e aceita (não reenfileira).
    if (!data.customer || !data.customer.email) {
        console.log('⚠️ Paggins webhook sem customer.email — ignorado.');
        return res.status(200).json({ received: true, skipped: 'no_email', sig: sig.status });
    }

    const _statusEnum = pgStatusToEnum(data.status);
    const _oid = data.globalOrderId || data.orderId || data.id || null;

    // RECARGA DE CRÉDITO (console): não é venda do funil — não pode virar
    // Purchase/entrega do Instagram nem conversão de lead. Repassa ao console
    // (/api/recharge/webhook) no formato PerfectPay que ele já entende; ele
    // credita a carteira (idempotente por sale code) achando a conta pelo
    // e-mail do checkout (look-alike) + pacote.
    if (isPagginsCredit(data)) {
        const mapped = _statusEnum === '2' ? 'approved'
            : _statusEnum === '7' ? 'refunded'
                : _statusEnum === '9' ? 'chargeback'
                    : _statusEnum === '6' ? 'cancelled' : 'pending';
        const ppBody = {
            code: `PG_${_oid}`,
            sale_status_enum: _statusEnum,
            sale_status_detail: `paggins:${event}:${data.status || ''}`,
            sale_amount: data.totalAmount,
            product: { code: data.productId || null, name: data.productName || null },
            plan: { name: PAGGINS_CREDIT_PRODUCTS[data.productId] || data.productName || null },
            customer: { email: data.customer.email, full_name: data.customer.fullName || null },
        };
        forwardCreditRechargeToConsole(ppBody, mapped);
        // Grava na tabela transactions pra histórico completo e análises.
        // Idempotente pelo transaction_id (ON CONFLICT DO UPDATE pro status mudar).
        const creditTxId = `PP_PG_${_oid}`;
        const creditProduct = PAGGINS_CREDIT_PRODUCTS[data.productId] || data.productName || 'Paggins Credit';
        try {
            await pool.query(`
                INSERT INTO transactions (transaction_id, email, product, value, status, funnel_source, funnel_language, raw_data, created_at, updated_at)
                VALUES ($1, $2, $3, $4, $5, 'credit_recharge', 'en', $6, NOW(), NOW())
                ON CONFLICT (transaction_id) DO UPDATE SET status = EXCLUDED.status, updated_at = NOW()
            `, [creditTxId, data.customer.email, creditProduct, data.totalAmount || 0, mapped, JSON.stringify(data)]);
        } catch (_e) { console.error('🪙 credit tx save:', _e.message); }
        console.log(`🪙 Paggins CRÉDITO: ${ppBody.code} (${ppBody.plan.name}) ${mapped} → console + transactions`);
        return res.status(200).json({ received: true, credit: true, status: mapped, sig: sig.status });
    }

    // Dedup anti multi-evento: o Paggins dispara vários eventos pro MESMO pedido
    // (order.processing + order.paid + payment.succeeded…). Pedido já aprovado:
    // ignora novos "pagos" (1 Purchase só) e também "pendentes" atrasados — um
    // order.created que chega DEPOIS do pago rebaixava a venda pra 'unknown'.
    // Refund/chargeback/cancel passam (mudam o status de verdade).
    if (['2', '0', '1'].includes(_statusEnum) && _oid) {
        try {
            const ex = await pool.query(
                `SELECT 1 FROM transactions WHERE transaction_id = $1 AND status = 'approved' LIMIT 1`,
                [`PP_PG_${_oid}`]
            );
            if (ex.rows.length) {
                console.log(`↩️ Paggins dedup: pedido ${_oid} já aprovado — ${event} ignorado.`);
                return res.status(200).json({ received: true, deduped: true, sig: sig.status });
            }
        } catch (_e) { /* fail-open: processa */ }
    }

    // Responde 200 IMEDIATAMENTE para a Paggins não dar timeout (limite 10s).
    // O processamento pesado (DB, CAPI, entrega) roda em background.
    res.status(200).json({ received: true, sig: sig.status });

    // Background: normaliza e reusa o handler da PerfectPay.
    // Cria um res fake que não tenta escrever na conexão já fechada.
    const fakeRes = {
        _headerSent: true,
        statusCode: 200,
        status() { return fakeRes; },
        json() { return fakeRes; },
        send() { return fakeRes; },
        end() { return fakeRes; },
        setHeader() { return fakeRes; },
        getHeader() { return null; },
        writeHead() { return fakeRes; },
    };
    setImmediate(async () => {
        try {
            req.body = mapPagginsToPerfectPay(payload);
            await perfectpayWebhookHandler(req, fakeRes);
        } catch (e) {
            console.error('Paggins→PP background error:', e.message);
        }
    });
}

// Admin: Debug Paggins webhooks (ver payload real capturado na venda de teste)
router.get('/api/admin/debug/paggins-webhooks', authenticateToken, requireAdmin, async (req, res) => {
    try {
        const dbLogs = await pool.query(`
            SELECT id, content_type, body, created_at
            FROM postback_logs
            WHERE content_type = 'paggins_webhook'
            ORDER BY created_at DESC
            LIMIT 30
        `);
        res.json({
            phase: 'capture',
            memoryCount: recentPagginsWebhooks.length,
            dbLogCount: dbLogs.rows.length,
            info: 'Cadastre este endpoint em Paggins → Extensões → Webhooks e faça uma venda de teste.',
            webhookUrl: 'https://go.zappdetect.com/api/postback/paggins',
            recentWebhooks: recentPagginsWebhooks,
            dbLogs: dbLogs.rows,
        });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

router.all('/api/postback/paggins', pagginsWebhookHandler);

/**
 * POST /api/admin/perfectpay/reconcile { inicio, fim, aplicar }
 *
 * Confere um intervalo com a API da PerfectPay e reprocessa o que faltar pelo
 * handler acima. Sem `aplicar:true` só conta o que está fora, sem gravar.
 * Datas em YYYY-MM-DD; padrão é hoje e ontem (America/Sao_Paulo).
 */
router.post('/api/admin/perfectpay/reconcile', authenticateToken, requireAdmin, async (req, res) => {
    try {
        const reconcile = require('../services/perfectpay-reconcile');
        const hoje = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Sao_Paulo' }));
        const iso = (d) => d.toISOString().slice(0, 10);
        const ontem = new Date(hoje); ontem.setDate(ontem.getDate() - 1);
        const { inicio = iso(ontem), fim = iso(hoje), aplicar = true } = req.body || {};
        const r = await reconcile.reconcilia({ inicio, fim, aplicar: aplicar !== false, handler: perfectpayWebhookHandler });
        console.log(`🔁 Reconcile ${inicio}..${fim}: ${JSON.stringify(r)}`);
        res.json({ ok: true, inicio, fim, ...r });
    } catch (e) {
        console.error('[reconcile] erro:', e.message);
        res.status(500).json({ ok: false, error: e.message });
    }
});

/**
 * POST /api/admin/perfectpay/exc-backfill { aplicar, limite }
 *
 * Manda o e-mail de acesso pras compras de front EXC (recuperação por e-mail:
 * PPPBFDCG/DCH/DCL/DCM) que nunca receberam — 52 ficaram de fora enquanto o
 * webhook falhava. Roda no servidor pra usar o Resend de produção; o dedupe do
 * próprio serviço de entrega evita mandar duas vezes. Sem `aplicar:true` só
 * conta. É pontual, mas fica como rota porque depende do env de envio daqui.
 */
router.post('/api/admin/perfectpay/exc-backfill', authenticateToken, requireAdmin, async (req, res) => {
    try {
        const EXC = ['PPPBFDCG', 'PPPBFDCH', 'PPPBFDCL', 'PPPBFDCM'];
        const aplicar = (req.body || {}).aplicar === true;
        const limite = Number((req.body || {}).limite) || (aplicar ? Infinity : 0);
        const lang = (p) => (/infidelidad|esp[ií]a|espanhol/i.test(p) ? 'es'
            : (/infidélité|espion/i.test(p) ? 'fr' : 'en'));
        const funil = (p) => (/gram|esp/i.test(p) ? 'gram' : 'spy');

        const { rows } = await pool.query(`
            SELECT LOWER(email) email, name, product, transaction_id
              FROM transactions
             WHERE status = 'approved' AND raw_data->'product'->>'code' = ANY($1)
             ORDER BY created_at`, [EXC]);

        const pend = [];
        for (const r of rows) {
            const fn = funil(r.product); const lg = lang(r.product);
            const dup = await pool.query(
                `SELECT 1 FROM ac_delivery_sent WHERE LOWER(email)=LOWER($1) AND funnel=$2 AND lang=$3 LIMIT 1`,
                [r.email, fn, lg]);
            if (!dup.rows.length) pend.push({ ...r, funnel: fn, lang: lg });
        }

        let ok = 0; let pulou = 0; let falha = 0; let n = 0;
        const detalhe = [];
        if (aplicar) {
            for (const p of pend) {
                if (n >= limite) break; n++;
                try {
                    const r = await deliveryService.sendDeliveryEmail({
                        email: p.email, funnelType: p.funnel, language: p.lang,
                        productType: 'front', name: p.name || '',
                        saleCode: p.transaction_id.replace(/^PP_/, ''),
                    });
                    if (r.sent) ok++; else { pulou++; detalhe.push(r.reason); }
                } catch (e) { falha++; detalhe.push(e.message); }
                await new Promise((r) => setTimeout(r, 300));
            }
        }
        const resumo = { ok: true, front_exc: rows.length, sem_acesso: pend.length, aplicar, enviados: ok, pulados: pulou, falhas: falha };
        if (detalhe.length) resumo.motivos = [...new Set(detalhe)].slice(0, 6);
        console.log(`📦 EXC backfill: ${JSON.stringify(resumo)}`);
        res.json(resumo);
    } catch (e) {
        console.error('[exc-backfill] erro:', e.message);
        res.status(500).json({ ok: false, error: e.message });
    }
});

// A conferência diária chama este handler; o server.js agenda o cron.
router.perfectpayHandler = perfectpayWebhookHandler;
router.recentPostbacks = recentPostbacks;
router.recentPerfectPayWebhooks = recentPerfectPayWebhooks;
router.pagginsHandler = pagginsWebhookHandler;
router.recentPagginsWebhooks = recentPagginsWebhooks;

// ───────────────────────────────────────────────────────────────────────────
// Marca o estágio de compra/esteira no funil (painel). Resolve o visitor_id por:
// vid direto → lead casado → e-mail → telefone. Só conta jornada no HOST zapstalker
// (afiliado tryfidelo/zappdetect nunca entra). Front→'compra'; upsell→'upsell1..7'.
// Idempotente por (vid, estágio). Chamado pelos DOIS handlers (Monetizze + PerfectPay).
async function markFunnelPurchaseStage({ resolvedVid, leadVid, email, phone, productType, mappedStatus }) {
    try {
        if (mappedStatus !== 'approved') return;
        let stageKey = null;
        if (productType === 'front') stageKey = 'compra';
        else { const m = /^upsell([1-7])$/.exec(productType || ''); if (m) stageKey = 'upsell' + m[1]; }
        if (!stageKey) return;
        let vid = resolvedVid || leadVid || null;
        const emailLc = (email || '').trim().toLowerCase();
        const phoneDigits = (phone || '').replace(/\D/g, '');
        if (!vid && emailLc) {
            const r = await pool.query(`SELECT visitor_id FROM leads WHERE LOWER(email)=$1 AND visitor_id IS NOT NULL ORDER BY created_at DESC LIMIT 1`, [emailLc]);
            if (r.rows.length) vid = r.rows[0].visitor_id;
        }
        if (!vid && phoneDigits.length >= 8) {
            const r = await pool.query(`SELECT visitor_id FROM leads WHERE REGEXP_REPLACE(COALESCE(whatsapp,''),'\\D','','g') LIKE $1 AND visitor_id IS NOT NULL ORDER BY created_at DESC LIMIT 1`, ['%' + phoneDigits.slice(-10)]);
            if (r.rows.length) vid = r.rows[0].visitor_id;
        }
        if (!vid) { console.log(`🎯 Funil ${stageKey}: sem vid (email=${emailLc || 'none'}) — ignorado`); return; }
        const vr = await pool.query(
            `SELECT funnel, page_url FROM funnel_events
             WHERE visitor_id = $1 AND funnel ~ '^(insta|whatsapp)-'
               AND (page_url ILIKE '%//zapstalker.com/%' OR page_url ILIKE '%//www.zapstalker.com/%')
             ORDER BY created_at DESC LIMIT 1`, [vid]);
        if (!vr.rows.length) { console.log(`🎯 Funil ${stageKey}: vid ${vid} sem jornada zapstalker — ignorado`); return; }
        await pool.query(
            `INSERT INTO funnel_events (event, event_type, funnel, visitor_id, page_url, created_at)
             SELECT $4,$4,$1,$2,$3,NOW()
             WHERE NOT EXISTS (SELECT 1 FROM funnel_events WHERE visitor_id=$2 AND event_type=$4)`,
            [vr.rows[0].funnel, vid, vr.rows[0].page_url || null, stageKey]);
        console.log(`🎯 Funil: ${stageKey} registrado (${vr.rows[0].funnel}) vid=${vid}`);
    } catch (e) { console.error('markFunnelPurchaseStage error (non-blocking):', e.message); }
}

module.exports = router;
