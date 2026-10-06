'use strict';
// SEO + coerência da white page (blog CyberShield).
// Injeta canonical / hreflang / Open Graph / JSON-LD usando SEMPRE o host real
// da requisição — nunca um domínio fixo. Isso evita o "tell" de página montada
// (canonical/sitemap apontando para outro domínio) e deixa o blog coerente em
// tryfidelo.com, oakandtruth.com, zapstalker.com e qualquer outro host.

const fs = require('fs');
const path = require('path');

const CS_ROOT = path.join(__dirname, '..', '..', '..', 'perfectpay', 'cybershield');
const MIRROR_LANGS = ['en', 'fr', 'it', 'de']; // árvores com nomes de arquivo iguais
const ALL_LANGS = ['pt', 'en', 'es', 'fr', 'it', 'de'];

function sanitizeHost(host) {
    const h = String(host || '').toLowerCase().split(':')[0].trim();
    if (!/^[a-z0-9.-]+$/.test(h) || !h.includes('.')) return null;
    return h.replace(/^www\./, '');
}

function langFromPath(pathname) {
    const m = String(pathname || '').match(/\/cybershield\/(en|es|fr|it|de)(\/|$)/);
    return m ? m[1] : 'pt';
}

// Caminho "limpo" do canonical: /cybershield/.../x.html -> mantém, index.html -> dir
function cleanBlogPath(pathname) {
    let p = String(pathname || '');
    p = p.split('?')[0].split('#')[0];
    p = p.replace(/index\.html$/i, '');
    if (!p.startsWith('/cybershield')) p = '/cybershield' + (p.startsWith('/') ? p : '/' + p);
    return p;
}

// Para páginas das árvores espelho (en/fr/it/de) devolve o caminho equivalente
// em cada idioma. Para pt/es (nomes de arquivo diferentes) só a própria página.
function alternatesFor(pathname, host) {
    const clean = cleanBlogPath(pathname);
    const alts = [];
    const mHome = clean.match(/^\/cybershield\/(en|fr|it|de)\/?$/);
    const mInner = clean.match(/^\/cybershield\/(en|fr|it|de)\/(.+)$/);
    if (clean === '/cybershield/' || clean === '/cybershield') {
        // home pt
        alts.push(['pt', '/cybershield/']);
        alts.push(['en', '/cybershield/en/']);
        alts.push(['es', '/cybershield/es/']);
        alts.push(['fr', '/cybershield/fr/']);
        alts.push(['it', '/cybershield/it/']);
        alts.push(['de', '/cybershield/de/']);
    } else if (mHome) {
        alts.push(['pt', '/cybershield/']);
        alts.push(['en', '/cybershield/en/']);
        alts.push(['es', '/cybershield/es/']);
        alts.push(['fr', '/cybershield/fr/']);
        alts.push(['it', '/cybershield/it/']);
        alts.push(['de', '/cybershield/de/']);
    } else if (mInner) {
        const rest = mInner[2];
        for (const l of MIRROR_LANGS) alts.push([l, `/cybershield/${l}/${rest}`]);
    }
    return alts.map(([l, p]) => [l, `https://${host}${p}`]);
}

function esc(s) {
    return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function extractTitle(html) {
    const m = html.match(/<title>([\s\S]*?)<\/title>/i);
    return m ? m[1].trim() : 'CyberShield';
}
function extractDesc(html) {
    const m = html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["']/i);
    return m ? m[1].trim() : '';
}

function buildHead(html, { host, pathname, lang }) {
    host = sanitizeHost(host) || host;
    const canonical = `https://${host}${cleanBlogPath(pathname)}`;
    const title = extractTitle(html);
    const desc = extractDesc(html);
    const ogImg = `https://${host}/cybershield/og.svg`;
    const isArticle = /\/(articles|artigos|articulos)\//.test(pathname);
    const alts = alternatesFor(pathname, host);

    let out = '';
    out += `\n<link rel="canonical" href="${esc(canonical)}">`;
    for (const [l, href] of alts) {
        out += `\n<link rel="alternate" hreflang="${l}" href="${esc(href)}">`;
    }
    if (alts.length) {
        const en = alts.find(a => a[0] === 'en');
        if (en) out += `\n<link rel="alternate" hreflang="x-default" href="${esc(en[1])}">`;
    }
    out += `\n<meta property="og:type" content="${isArticle ? 'article' : 'website'}">`;
    out += `\n<meta property="og:site_name" content="CyberShield">`;
    out += `\n<meta property="og:title" content="${esc(title)}">`;
    if (desc) out += `\n<meta property="og:description" content="${esc(desc)}">`;
    out += `\n<meta property="og:url" content="${esc(canonical)}">`;
    out += `\n<meta property="og:image" content="${esc(ogImg)}">`;
    out += `\n<meta name="twitter:card" content="summary_large_image">`;

    const org = {
        '@context': 'https://schema.org',
        '@type': 'Organization',
        name: 'CyberShield',
        url: `https://${host}/cybershield/`,
        logo: `https://${host}/cybershield/favicon.svg`
    };
    const site = {
        '@context': 'https://schema.org',
        '@type': 'WebSite',
        name: 'CyberShield',
        url: `https://${host}/cybershield/`,
        inLanguage: lang
    };
    out += `\n<script type="application/ld+json">${JSON.stringify(org)}</script>`;
    out += `\n<script type="application/ld+json">${JSON.stringify(site)}</script>`;
    if (isArticle) {
        const article = {
            '@context': 'https://schema.org',
            '@type': 'Article',
            headline: title.replace(/\s*\|\s*CyberShield.*$/i, '').trim(),
            inLanguage: lang,
            author: { '@type': 'Organization', name: 'CyberShield' },
            publisher: org,
            mainEntityOfPage: canonical
        };
        out += `\n<script type="application/ld+json">${JSON.stringify(article)}</script>`;
    }
    return out;
}

// Injeta o bloco SEO antes de </head>, sem duplicar se já houver canonical nosso.
function injectCsSeo(html, opts) {
    try {
        if (!html || html.indexOf('</head>') === -1) return html;
        if (html.indexOf('data-cs-seo="1"') !== -1) return html;
        const head = buildHead(html, opts);
        return html.replace(/<\/head>/i, `<meta data-cs-seo="1">${head}\n</head>`);
    } catch (_) {
        return html;
    }
}

function buildRobots(host) {
    const h = sanitizeHost(host) || host;
    return `User-agent: *\nAllow: /\n\nSitemap: https://${h}/sitemap.xml\n`;
}

// Lista de URLs do blog (uma vez, do disco). Mapeia arquivo -> caminho canônico.
let _urlCache = null;
function listBlogUrls() {
    if (_urlCache) return _urlCache;
    const urls = [];
    function walk(dir, rel) {
        let entries;
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return; }
        for (const e of entries) {
            if (e.isDirectory()) {
                walk(path.join(dir, e.name), rel + e.name + '/');
            } else if (e.name.endsWith('.html') && e.name !== '404.html') {
                let p = '/cybershield/' + rel + e.name;
                p = p.replace(/index\.html$/i, '');
                urls.push(p);
            }
        }
    }
    walk(CS_ROOT, '');
    _urlCache = Array.from(new Set(urls)).sort();
    return _urlCache;
}

function buildSitemap(host) {
    const h = sanitizeHost(host) || host;
    const urls = listBlogUrls();
    let xml = '<?xml version="1.0" encoding="UTF-8"?>\n';
    xml += '<urlset xmlns="http://www.sitemap.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n'.replace('www.sitemap.org', 'www.sitemaps.org');
    for (const p of urls) {
        xml += '  <url>\n';
        xml += `    <loc>https://${h}${p}</loc>\n`;
        const alts = alternatesFor(p, h);
        for (const [l, href] of alts) {
            xml += `    <xhtml:link rel="alternate" hreflang="${l}" href="${esc(href)}"/>\n`;
        }
        xml += '  </url>\n';
    }
    xml += '</urlset>\n';
    return xml;
}

module.exports = { injectCsSeo, buildRobots, buildSitemap, langFromPath, cleanBlogPath, sanitizeHost };
