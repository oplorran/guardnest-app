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
  const dst = new URL(targetUrl);

  if (env.PASS_UTMS !== '0') {
    const src = new URL(sourceUrl);
    for (const [k, v] of src.searchParams) {
      // Passa UTMs, fbclid e outros params úteis, exceto o cid (segredo da isca)
      if (k === 'cid') continue;
      if (!dst.searchParams.has(k)) {
        dst.searchParams.set(k, v);
      }
    }
  }

  // Handshake com o cloaker do zapstalker: avisa que o tráfego JÁ foi filtrado
  // aqui na borda. O cloaker reconhece o ?ew=, serve o funil direto e redireciona
  // pra URL limpa (remove o ew antes do pixel disparar). Só aplicado na oferta.
  const ew = (env.EW_SECRET || '').trim();
  if (ew) dst.searchParams.set('ew', ew);

  return dst.toString();
}

// ════════════════════════════════════════════════════════════════════════
// MAIN HANDLER
// ════════════════════════════════════════════════════════════════════════

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const ua = request.headers.get('user-agent') || '';
    const cid = url.searchParams.get('cid') || '';
    const secret = (env.CID_SECRET || '').trim();

    // Resolve a rota pelo hash no path
    const route = resolveRoute(url.pathname, env);

    // Sem safe page configurada = não tem pra onde mandar bot
    if (!route.safe && !route.offer) {
      return new Response('Not configured', { status: 503 });
    }

    const log = env.LOG_HITS === '1';

    // ── DECISÃO ──────────────────────────────────────────────────────
    let destination = 'safe';
    let reason = '';

    if (!secret) {
      // Sem segredo configurado = tudo vai pra oferta (modo aberto)
      destination = 'offer';
      reason = 'no_secret_configured';
    } else if (!cid || cid !== secret) {
      // CID ausente ou errado → safe page (SEMPRE)
      destination = 'safe';
      reason = cid ? 'cid_wrong' : 'cid_missing';
    } else if (isBot(ua)) {
      // Bot com CID certo → safe (Meta reviewer pode ter o link do anúncio)
      destination = 'safe';
      reason = 'bot_ua';
    } else if (isPrefetch(request)) {
      // Prefetch do navegador → safe
      destination = 'safe';
      reason = 'prefetch';
    } else {
      // Humano + CID válido → OFERTA
      destination = 'offer';
      reason = 'human_valid';
    }

    const targetBase = destination === 'offer' ? route.offer : route.safe;

    if (!targetBase) {
      // Se falta a URL de destino, usa o outro
      const fallback = destination === 'offer' ? route.safe : route.offer;
      if (fallback) {
        return Response.redirect(fallback, 302);
      }
      return new Response('Route not configured', { status: 503 });
    }

    const target = destination === 'offer'
      ? appendUtms(targetBase, request.url, env)
      : targetBase;

    if (log) {
      console.log(JSON.stringify({
        ts: new Date().toISOString(),
        hash: route.hash,
        dest: destination,
        reason,
        ua: ua.slice(0, 80),
        ip: request.headers.get('cf-connecting-ip') || '?',
        country: request.headers.get('cf-ipcountry') || '?',
      }));
    }

    // Redirect 302 (não cacheia, Meta não segue 302 ao verificar a URL do anúncio)
    return Response.redirect(target, 302);
  },
};
