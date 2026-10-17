/**
 * ZapSpy Entry Worker — camada de isca (Cloudflare Workers)
 *
 * Roda num domínio-isca barato. Decide se o visitante é bot ou humano e
 * redireciona pro destino certo:
 *   • Bot / sem token  → Safe Page (white page, domínio inofensivo)
 *   • Humano + token   → Offer Page (funil real, outro domínio)
 *
 * O domínio-isca é descartável: se o Meta queimar, registra outro, cola o
 * mesmo Worker, zero deploy no backend. A oferta (pixel/otimização) nunca
 * aparece em anúncio nenhum.
 *
 * ─── CONFIGURAÇÃO (env vars no Cloudflare Dashboard) ────────────────────
 *
 *   CID_SECRET        Segredo que "arma" o redirect (ex: d9sp98b4)
 *                     Vai no parâmetro &cid= da URL do anúncio.
 *
 *   ROUTES            JSON com o mapa de rotas. Cada chave é o "hash" que
 *                     vai no path (ex: /abc123/). Exemplo:
 *                     {
 *                       "spy_en": {
 *                         "offer": "https://ingles.zappdetect.com/",
 *                         "safe":  "https://lottousanews.com/zapingles/"
 *                       },
 *                       "spy_es": {
 *                         "offer": "https://espanhol.zappdetect.com/",
 *                         "safe":  "https://lottousanews.com/zapespanhol/"
 *                       }
 *                     }
 *
 *   DEFAULT_OFFER     Fallback offer se o hash não casar com ROUTES
 *   DEFAULT_SAFE      Fallback safe page
 *
 *   PASS_UTMS         "1" (default) = repassa utm_* pro offer
 *   LOG_HITS          "1" = loga no console (Workers Logs / Tail)
 *
 * ─── URL DO ANÚNCIO ─────────────────────────────────────────────────────
 *
 *   https://<isca>.com/<hash>/?cid=<CID_SECRET>&utm_source=facebook&...
 *
 *   O <hash> identifica qual funil/idioma. O <cid> arma o cloaker.
 *   Sem cid (ou errado) → safe page. Sempre.
 *
 * ─── COMO NÃO AFETA O QUE JÁ EXISTE ────────────────────────────────────
 *
 *   Este Worker roda no Cloudflare, fora do Render. O backend, cloaker,
 *   slugs e funis existentes continuam intactos. Campanhas antigas seguem
 *   com as URLs atuais; novas campanhas podem usar o domínio-isca.
 */

// ════════════════════════════════════════════════════════════════════════
// BOT DETECTION
// ════════════════════════════════════════════════════════════════════════

const BOT_UA_PATTERNS = [
  // Meta / Facebook
  /facebookexternalhit/i,
  /facebot/i,
  /facebook/i,
  /meta-externalagent/i,
  /meta-externalfetcher/i,
  // Google
  /googlebot/i,
  /google-inspectiontool/i,
  /adsbot-google/i,
  /mediapartners-google/i,
  // Social / preview
  /twitterbot/i,
  /linkedinbot/i,
  /whatsapp/i,
  /telegrambot/i,
  /slackbot/i,
  /discordbot/i,
  /pinterestbot/i,
  /snapchat/i,
  // Crawlers genéricos
  /bot\b/i,
  /crawl/i,
  /spider/i,
  /scraper/i,
  /curl/i,
  /wget/i,
  /python-requests/i,
  /java\//i,
  /httpclient/i,
  /okhttp/i,
  /headless/i,
  /phantom/i,
  /selenium/i,
  /puppeteer/i,
  /lighthouse/i,
  /pagespeed/i,
  /gtmetrix/i,
  /semrush/i,
  /ahrefs/i,
  /mj12bot/i,
  /dotbot/i,
  /bytespider/i,
];

function isBot(userAgent) {
  if (!userAgent || userAgent.length < 10) return true;
  return BOT_UA_PATTERNS.some((re) => re.test(userAgent));
}

// ASNs de datacenter / cloud / hosting + Meta. Comprador real navega por
// operadora móvel ou provedor residencial; tráfego vindo destes ASNs é
// scanner/crawler/VPN de datacenter — manda pra white. O Cloudflare entrega
// o ASN em request.cf.asn de graça em qualquer plano.
const DATACENTER_ASNS = new Set([
  32934, 63293,       // Meta / Facebook
  16509, 14618, 8987, // Amazon AWS
  15169, 396982, 139070, 139190, // Google / Google Cloud
  8075, 8068, 8069,   // Microsoft / Azure
  14061,              // DigitalOcean
  16276,              // OVH
  24940,              // Hetzner
  20473, 63949,       // Vultr / Linode (Akamai)
  45102, 37963,       // Alibaba
  132203, 45090,      // Tencent
  46606,              // Unified Layer
  26496,              // GoDaddy
  12876,              // Scaleway / Online
  51167,              // Contabo
]);

// ASNs de egress de serviços de privacidade de CONSUMIDOR: iCloud Private Relay
// (Apple) e Cloudflare WARP saem por Cloudflare (13335); o Private Relay também
// usa Fastly (54113) e Akamai (20940). Comprador real de iPhone/Safari navega
// por aqui. Como o `cid` secreto JÁ foi validado antes deste check, relay + cid
// válido = comprador real (scanner não tem o cid secreto) — então liberamos.
// Kill switch sem redeploy: ALLOW_CONSUMER_RELAY=0 volta a bloquear.
const CONSUMER_RELAY_ASNS = new Set([13335, 54113, 20940]);

function isDatacenterOrVerifiedBot(request, env) {
  const cf = request.cf || {};
  // Bot verificado que o Cloudflare já conhece (Googlebot, facebookexternalhit…)
  if (cf.botManagement && cf.botManagement.verifiedBot) return true;
  // Score de bot (quando disponível): <=30 é muito provável bot
  if (cf.botManagement && typeof cf.botManagement.score === 'number' && cf.botManagement.score > 0 && cf.botManagement.score <= 30) return true;
  const asn = Number(cf.asn || 0);
  // Relay de consumidor (Private Relay/WARP) + cid válido = comprador real.
  const allowRelay = !env || String(env.ALLOW_CONSUMER_RELAY || '1') !== '0';
  if (asn && CONSUMER_RELAY_ASNS.has(asn)) return allowRelay ? false : true;
  // ASN de datacenter/cloud/Meta
  if (asn && DATACENTER_ASNS.has(asn)) return true;
  return false;
}

// Robô do próprio Meta (crawler de revisão/preview do anúncio). Não é clique
// pago — o painel separa isso dos bloqueios "de verdade".
const META_ASNS = new Set([32934, 63293]);
const META_UA_RE = /facebookexternalhit|facebot|meta-externalagent|meta-externalfetcher/i;
function isMetaRequest(request) {
  const asn = Number((request.cf || {}).asn || 0);
  return META_ASNS.has(asn) || META_UA_RE.test(request.headers.get('user-agent') || '');
}

// Geo-targeting OPCIONAL. Se GEO_ALLOW estiver vazio, permite todos os países
// (comportamento padrão). Se preenchido (ex: "US,GB,CA,AU"), só esses países
// veem a oferta; o resto cai na white. Por rota: route.geo sobrepõe o global.
function geoAllowed(request, env) {
  const cf = request.cf || {};
  const country = String(cf.country || request.headers.get('cf-ipcountry') || '').toUpperCase();
  const raw = (env.GEO_ALLOW || '').trim();
  if (!raw) return true; // sem restrição
  const allow = raw.split(',').map((s) => s.trim().toUpperCase()).filter(Boolean);
  if (!allow.length) return true;
  return allow.includes(country);
}

// Prefetch/preview do navegador — não é o clique real
function isPrefetch(request) {
  const purpose = request.headers.get('purpose') || request.headers.get('x-purpose') || '';
  const fetchMode = request.headers.get('sec-fetch-mode') || '';
  if (/prefetch|preview/i.test(purpose)) return true;
  if (fetchMode === 'no-cors') return true; // prefetch típico
  return false;
}

// ════════════════════════════════════════════════════════════════════════
// ROUTE RESOLUTION
// ════════════════════════════════════════════════════════════════════════

function parseRoutes(env) {
  try {
    return JSON.parse(env.ROUTES || '{}');
  } catch {
    return {};
  }
}

function resolveRoute(pathname, env) {
  const routes = parseRoutes(env);

  // Extrai o hash do path: /spy_en/ → "spy_en", /spy_en → "spy_en"
  const hash = pathname.replace(/^\/+|\/+$/g, '').split('/')[0] || '';

  if (hash && routes[hash]) {
    return { hash, ...routes[hash] };
  }

  // Fallback
  return {
    hash: hash || '_default',
    offer: env.DEFAULT_OFFER || '',
    safe: env.DEFAULT_SAFE || '',
  };
}

// ════════════════════════════════════════════════════════════════════════
// UTM PASSTHROUGH
// ════════════════════════════════════════════════════════════════════════

function appendUtms(targetUrl, sourceUrl, env) {
  // Passa a query string CRUA (sem re-codificar) pra preservar | e outros
  // caracteres que o UTMify/tracking espera. URLSearchParams.set() re-codifica
  // | → %7C, o que quebra o tracking.
  const src = new URL(sourceUrl);
  const dst = new URL(targetUrl);

  // Coleta params crus da URL de origem (exceto cid)
  const rawParams = [];
  for (const [k, v] of src.searchParams) {
    if (k === 'cid') continue;
    rawParams.push(k + '=' + encodeURIComponent(v).replace(/%7C/gi, '|'));
  }

  // Adiciona o ew (handshake com o cloaker do zapstalker)
  const ew = (env.EW_SECRET || '').trim();
  if (ew) rawParams.push('ew=' + encodeURIComponent(ew));

  const base = dst.origin + dst.pathname;
  return rawParams.length ? base + '?' + rawParams.join('&') : base;
}

// ════════════════════════════════════════════════════════════════════════
// JS CHALLENGE — anti-automação (opt-in: CHALLENGE_ENABLED=1)
//
// Serve uma página intermediária que roda fingerprinting JS. Navegadores
// headless (Puppeteer/Playwright/Selenium usados pelo Meta pra revisar)
// travam porque: (a) navigator.webdriver é true; (b) plugins.length=0;
// (c) HeadlessChrome no UA. Um comprador real num celular passa em <0.5s.
//
// O pass é um HMAC-SHA256 do minuto atual (time-based, sem estado).
// O Worker valida o pass + seta cookie _zp_v (1h). Com cookie, pula o
// challenge nas próximas requests.
// ════════════════════════════════════════════════════════════════════════

async function hmacHex(key, data) {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(key),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(data));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function minuteNonce() { return String(Math.floor(Date.now() / 60000)); }

async function generatePass(secret) {
  return hmacHex(secret, 'zp_challenge_' + minuteNonce());
}

async function validatePass(pass, secret) {
  const cur = await hmacHex(secret, 'zp_challenge_' + minuteNonce());
  const prev = await hmacHex(secret, 'zp_challenge_' + String(Math.floor(Date.now() / 60000) - 1));
  return pass === cur || pass === prev;
}

function hasChallengePass(request) {
  const cookies = request.headers.get('cookie') || '';
  return /_zp_v=1/.test(cookies);
}

function challengeHtml(pass) {
  const encoded = btoa(pass);
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Redirecting...</title>
<style>*{margin:0}body{display:flex;align-items:center;justify-content:center;min-height:100vh;background:#f9fafb;font-family:system-ui,-apple-system,sans-serif;color:#374151}
.c{text-align:center}.sp{width:28px;height:28px;border:3px solid #e5e7eb;border-top:3px solid #10b981;border-radius:50%;animation:s .7s linear infinite;margin:0 auto 16px}
@keyframes s{to{transform:rotate(360deg)}}</style></head><body>
<div class="c"><div class="sp"></div><p>Verifying your connection...</p></div>
<script>
(function(){
  try{
    var w=navigator.webdriver,h=/HeadlessChrome|PhantomJS|Puppeteer|Selenium/i.test(navigator.userAgent);
    var p=navigator.plugins&&navigator.plugins.length>0;
    var s=screen.width>100&&screen.height>100;
    var m=/Mobi|Android|iPhone|iPad/i.test(navigator.userAgent);
    if(w||h||(!(p||m)&&!s)){return;}
    var d=atob("${encoded}");
    var u=new URL(location.href);u.searchParams.set('_zp_pass',d);
    location.replace(u.toString());
  }catch(e){}
})();
</script></body></html>`;
}

// ════════════════════════════════════════════════════════════════════════
// REVERSE PROXY — esconde zapstalker por completo (opt-in: PROXY_MODE=1)
//
// Em vez de redirect 302, o Worker busca o conteúdo do zapstalker e serve
// como se fosse o domínio-isca. O zapstalker NUNCA aparece no browser, no
// pixel, em lugar nenhum. O Meta só vê o domínio-isca.
//
// Usa o header X-ZP-Proxy (server-side, nunca no browser) pra o cloaker
// do zapstalker servir o funil direto (sem o dance de cookie do ew).
//
// Paths proxied: /_zp/* (assets), /api/* (CAPI/tracking), /shared/* etc.
// ════════════════════════════════════════════════════════════════════════

const PROXY_PREFIX = '/_zp';
const PROXY_PATHS = ['/api/', '/shared/', '/insta-stalker/shared/', '/whatsapp/shared/', '/familyguard/'];

function isProxySubrequest(pathname) {
  if (pathname.startsWith(PROXY_PREFIX + '/')) return true;
  return PROXY_PATHS.some((p) => pathname.startsWith(p));
}

async function proxyToOrigin(request, pathname, env) {
  const origin = (env.PROXY_ORIGIN || 'https://zapstalker.com').replace(/\/+$/, '');
  const ew = (env.EW_SECRET || '').trim();

  let targetPath = pathname;
  if (targetPath.startsWith(PROXY_PREFIX + '/')) {
    targetPath = targetPath.slice(PROXY_PREFIX.length); // strip /_zp
  }

  const targetUrl = origin + targetPath;
  const headers = new Headers(request.headers);
  headers.set('Host', new URL(origin).host);
  if (ew) headers.set('X-ZP-Proxy', ew);
  headers.delete('cf-connecting-ip');

  const resp = await fetch(targetUrl, {
    method: request.method,
    headers,
    body: ['GET', 'HEAD'].includes(request.method) ? undefined : request.body,
    redirect: 'follow',
  });

  const newHeaders = new Headers(resp.headers);
  newHeaders.delete('set-cookie');
  return new Response(resp.body, { status: resp.status, headers: newHeaders });
}

async function proxyOfferHtml(request, route, env) {
  const origin = (env.PROXY_ORIGIN || 'https://zapstalker.com').replace(/\/+$/, '');
  const ew = (env.EW_SECRET || '').trim();
  const offerPath = new URL(route.offer).pathname;

  const headers = new Headers();
  headers.set('Host', new URL(origin).host);
  headers.set('User-Agent', request.headers.get('user-agent') || '');
  headers.set('Accept', 'text/html');
  if (ew) headers.set('X-ZP-Proxy', ew);

  const resp = await fetch(origin + offerPath, { headers, redirect: 'follow' });
  let html = await resp.text();

  // Injeta <base> pra que os assets relativos resolvam via /_zp
  const basePath = PROXY_PREFIX + offerPath;
  if (!/<base\s/i.test(html)) {
    html = html.replace(/<head([^>]*)>/i, `<head$1><base href="${basePath}">`);
  }

  // Rewrite referências absolutas ao origin (se houver)
  const originHost = new URL(origin).host;
  html = html.replace(new RegExp('https?://' + originHost.replace('.', '\\.'), 'gi'), PROXY_PREFIX);

  const newHeaders = new Headers(resp.headers);
  newHeaders.set('content-type', 'text/html; charset=utf-8');
  newHeaders.delete('content-length');
  newHeaders.delete('set-cookie');
  newHeaders.set('cache-control', 'no-cache');

  return new Response(html, { status: 200, headers: newHeaders });
}

// ════════════════════════════════════════════════════════════════════════
// MAIN HANDLER
// ════════════════════════════════════════════════════════════════════════

// ════════════════════════════════════════════════════════════════════════
// HIT TRACKING — beacon fire-and-forget pro backend
// ════════════════════════════════════════════════════════════════════════

function sendHitBeacon(ctx, env, data) {
  const origin = (env.PROXY_ORIGIN || 'https://zapstalker.com').replace(/\/+$/, '');
  ctx.waitUntil(
    fetch(origin + '/api/entry-hit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    }).catch(() => {})
  );
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const ua = request.headers.get('user-agent') || '';
    const secret = (env.CID_SECRET || '').trim();
    const proxyMode = env.PROXY_MODE === '1';
    const challengeEnabled = env.CHALLENGE_ENABLED === '1';
    const log = env.LOG_HITS === '1';

    // ── PROXY SUBREQUESTS (assets, API) ──────────────────────────────
    // Com PROXY_MODE, assets/APIs do funil são servidos via /_zp/* e /api/*
    // sem precisar de cid — o cookie _zp_v prova que o visitante já passou.
    if (proxyMode && isProxySubrequest(url.pathname)) {
      return proxyToOrigin(request, url.pathname, env);
    }

    // ── RESOLVE ROTA ─────────────────────────────────────────────────
    const cid = url.searchParams.get('cid') || '';
    const route = resolveRoute(url.pathname, env);

    if (!route.safe && !route.offer) {
      return new Response('Not configured', { status: 503 });
    }

    // ── DECISÃO ──────────────────────────────────────────────────────
    let destination = 'safe';
    let reason = '';

    if (!secret) {
      destination = 'offer';
      reason = 'no_secret_configured';
    } else if (!cid || !cid.startsWith(secret)) {
      // startsWith: gestor às vezes cola a URL 2-3x no Meta e o cid vira
      // "<segredo>https://...". Ainda exige o segredo, mas não perde o comprador.
      destination = 'safe';
      reason = cid ? 'cid_wrong' : 'cid_missing';
    } else if (isBot(ua)) {
      destination = 'safe';
      reason = 'bot_ua';
    } else if (isDatacenterOrVerifiedBot(request, env)) {
      destination = 'safe';
      reason = 'datacenter_asn';
    } else if (isPrefetch(request)) {
      destination = 'safe';
      reason = 'prefetch';
    } else if (!geoAllowed(request, env)) {
      destination = 'safe';
      reason = 'geo_blocked';
    } else {
      destination = 'offer';
      reason = 'human_valid';
    }

    // ── JS CHALLENGE (antes de servir a oferta) ──────────────────────
    if (destination === 'offer' && challengeEnabled && secret) {
      // Se já tem cookie de verificação → pula o challenge
      if (!hasChallengePass(request)) {
        // Verificar _zp_pass na URL (visitante voltando do challenge JS)
        const passParam = url.searchParams.get('_zp_pass') || '';
        if (passParam && await validatePass(passParam, secret)) {
          // Pass válido → seta cookie e continua pra oferta (limpa o param da URL)
          reason = 'challenge_passed';
          const clean = new URL(url);
          clean.searchParams.delete('_zp_pass');
          const cookieHeader = '_zp_v=1; Path=/; Max-Age=3600; Secure; HttpOnly; SameSite=Lax';

          if (proxyMode) {
            const resp = await proxyOfferHtml(request, route, env);
            const newResp = new Response(resp.body, resp);
            newResp.headers.append('Set-Cookie', cookieHeader);
            return logAndReturn(newResp, log, request, route, destination, reason, ctx, env);
          }

          const target = appendUtms(route.offer, clean.toString(), env);
          return logAndReturn(
            new Response(null, { status: 302, headers: { Location: target, 'Set-Cookie': cookieHeader } }),
            log, request, route, destination, reason, ctx, env
          );
        }
        // Sem pass → servir a página de challenge
        reason = 'challenge_served';
        destination = 'challenge';
        const pass = await generatePass(secret);
        return logAndReturn(
          new Response(challengeHtml(pass), { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } }),
          log, request, route, destination, reason, ctx, env
        );
      }
      reason = 'challenge_cookie';
    }

    // ── SERVE ────────────────────────────────────────────────────────
    const targetBase = destination === 'offer' ? route.offer : route.safe;
    if (!targetBase) {
      const fallback = destination === 'offer' ? route.safe : route.offer;
      if (fallback) return Response.redirect(fallback, 302);
      return new Response('Route not configured', { status: 503 });
    }

    // PROXY MODE: serve conteúdo do zapstalker sob o domínio-isca
    if (destination === 'offer' && proxyMode) {
      const resp = await proxyOfferHtml(request, route, env);
      return logAndReturn(resp, log, request, route, destination, reason, ctx, env);
    }

    // REDIRECT MODE (padrão): 302 pro destino
    const target = destination === 'offer'
      ? appendUtms(targetBase, request.url, env)
      : targetBase;

    return logAndReturn(
      Response.redirect(target, 302),
      log, request, route, destination, reason, ctx, env
    );
  },
};

function logAndReturn(response, log, request, route, destination, reason, ctx, env) {
  const country = request.headers.get('cf-ipcountry') || '?';
  if (log) {
    const cf = request.cf || {};
    console.log(JSON.stringify({
      ts: new Date().toISOString(), hash: route.hash, dest: destination, reason,
      ua: (request.headers.get('user-agent') || '').slice(0, 80),
      ip: request.headers.get('cf-connecting-ip') || '?', country, asn: cf.asn || '?',
    }));
  }
  // Hit tracking: beacon pro backend (fire-and-forget, não atrasa o redirect)
  if (ctx && env && destination !== 'challenge') {
    sendHitBeacon(ctx, env, {
      path: new URL(request.url).pathname,
      hash: route.hash, dest: destination, reason, country,
      meta: isMetaRequest(request),
    });
  }
  return response;
}
