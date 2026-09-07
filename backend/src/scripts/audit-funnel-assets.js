'use strict';

/**
 * Audita asset quebrado em funil servido por rota nova.
 *
 * POR QUE ISSO EXISTE: as páginas dos funis pedem js/css/imagem por caminho
 * RELATIVO (`../js/x`, `../../shared/js/x`). Logo a PROFUNDIDADE da URL faz
 * parte do contrato: montar a mesma pasta em outra profundidade faz todo
 * relativo apontar pro lugar errado. Aconteceu em tryfidelo.com — `light/`
 * montado em `/whatsapp/{lang}/` fez `../js/x` cair em `/whatsapp/js/x` e
 * nove scripts sumirem, entre eles funnel-config.js.
 *
 * O HTML continua 200 nesse cenário, então checar status da PÁGINA não detecta
 * nada. Só resolvendo cada asset contra a URL da página o furo aparece.
 *
 * Uso:
 *   CLOAKING_BYPASS_TOKEN=... node backend/src/scripts/audit-funnel-assets.js [base]
 *
 * Sai com código 1 se achar asset quebrado, pra poder virar check de CI.
 */

const BASE = (process.argv[2] || 'https://tryfidelo.com').replace(/\/$/, '');
// Sem o token o cloaker devolve a white page (FamilyGuard) em vez do funil, e o
// audit passaria auditando a pagina errada — verde enganoso. Exige explicito.
const TOKEN = process.env.CLOAKING_BYPASS_TOKEN;
if (!TOKEN) {
    console.error('Falta CLOAKING_BYPASS_TOKEN no ambiente. Sem ele o cloaker serve a white page e o audit nao ve o funil.');
    process.exit(2);
}
const LANGS = ['en', 'es', 'pt', 'fr', 'de', 'it'];

// Páginas por funil. Caminho relativo à raiz do idioma.
const WHATSAPP_PAGES = [
    'light/',
    'light/phone.html',
    'light/account.html',
    'light/conversas.html',
    'light/cta-unified.html',
    'upsell/up1/',
    'upsell/up2/',
    'upsell/up3/',
    'upsell/up4/',
    'upsell/up5/',
    'upsell/up6/',
    'upsell/up7/',
];

const INSTAGRAM_PAGES = [
    '',
    'analyzing.html',
    'feed.html',
    'cta.html',
    'direct.html',
    'upsell/up1/',
    'upsell/up2/',
    'upsell/up3/',
    'upsell/up4/',
    'upsell/up5/',
    'upsell/up6/',
    'upsell/up7/',
];

function withToken(url) {
    return url + (url.includes('?') ? '&' : '?') + 'cb=' + encodeURIComponent(TOKEN);
}

/** Extrai src/href local (ignora absoluto http e data:). */
function extractAssets(html) {
    const out = new Set();
    const re = /(?:src|href)\s*=\s*["']([^"']+)["']/gi;
    let m;
    while ((m = re.exec(html)) !== null) {
        const raw = m[1].trim();
        if (!raw) continue;
        if (/^(https?:)?\/\//i.test(raw)) continue;
        if (/^(data:|mailto:|tel:|javascript:|#)/i.test(raw)) continue;
        // Só o que quebra a página se faltar.
        if (!/\.(js|css|png|jpe?g|webp|svg|gif|woff2?|mp4)(\?|$)/i.test(raw)) continue;
        out.add(raw);
    }
    return [...out];
}

async function head(url) {
    try {
        // Alguns hosts não respondem HEAD em estático; GET com range é mais seguro.
        const r = await fetch(url, { headers: { Range: 'bytes=0-0' }, redirect: 'follow' });
        return r.status;
    } catch (e) {
        return 'ERR';
    }
}

async function auditPage(pageUrl, label) {
    const res = { label, pageUrl, pageStatus: null, broken: [], checked: 0 };
    let html;
    try {
        const r = await fetch(withToken(pageUrl), { redirect: 'follow' });
        res.pageStatus = r.status;
        res.finalUrl = r.url;
        if (!r.ok) return res;
        html = await r.text();
    } catch (e) {
        res.pageStatus = 'ERR';
        return res;
    }

    // Resolve relativo contra a URL FINAL (depois de redirect) — é o que o
    // browser faz, e é justamente onde o bug de profundidade se manifesta.
    const baseForResolve = res.finalUrl || pageUrl;
    const assets = extractAssets(html);
    res.checked = assets.length;

    for (const a of assets) {
        let abs;
        try {
            abs = new URL(a, baseForResolve).toString();
        } catch (e) {
            res.broken.push({ asset: a, status: 'URL_INVALIDA' });
            continue;
        }
        if (!abs.startsWith(BASE)) continue; // asset de terceiro
        const st = await head(abs);
        if (st !== 200 && st !== 206) {
            res.broken.push({ asset: a, resolved: abs.replace(BASE, ''), status: st });
        }
    }
    return res;
}

(async () => {
    const targets = [];
    for (const l of LANGS) {
        for (const p of WHATSAPP_PAGES) {
            targets.push([`${BASE}/whatsapp/${l}/${p}`, `whatsapp/${l} ${p || '(raiz)'}`]);
        }
    }
    for (const l of LANGS) {
        for (const p of INSTAGRAM_PAGES) {
            targets.push([`${BASE}/instagram/${l}/${p}`, `instagram/${l} ${p || '(raiz)'}`]);
        }
    }

    console.log(`Auditando ${targets.length} páginas em ${BASE}\n`);

    const falhas = [];
    let okPages = 0;
    let semPagina = 0;

    for (const [url, label] of targets) {
        const r = await auditPage(url, label);
        if (r.pageStatus !== 200) {
            semPagina++;
            console.log(`[PAGINA ${r.pageStatus}] ${label}`);
            falhas.push(r);
            continue;
        }
        if (r.broken.length > 0) {
            console.log(`[ASSET QUEBRADO] ${label}  (${r.broken.length}/${r.checked})`);
            for (const b of r.broken) {
                console.log(`    ${b.status}  ${b.asset}  ->  ${b.resolved || '?'}`);
            }
            falhas.push(r);
        } else {
            okPages++;
            console.log(`[ok] ${label}  (${r.checked} assets)`);
        }
    }

    console.log(`\n${'='.repeat(60)}`);
    console.log(`paginas ok           : ${okPages}`);
    console.log(`paginas nao servidas : ${semPagina}`);
    console.log(`paginas com quebra   : ${falhas.length - semPagina}`);
    process.exit(falhas.length > 0 ? 1 : 0);
})();
