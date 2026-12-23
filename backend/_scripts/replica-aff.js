'use strict';

/**
 * Réplica dos funis e upsells em /aff
 * ===================================
 *
 * Gera `backend/public/aff/` com todos os canais e idiomas servidos hoje
 * (`/ingles`, `/insta-en`, `/tinder-en`, `/snap-en`, `/credits-*`) sob um
 * prefixo único, e reescreve as referências que não resolvem sob o prefixo.
 *
 * Por que copiar e não só montar `express.static`: as páginas pedem tudo por
 * caminho RELATIVO (`phone.html`, `../imagens`, `../../shared`). Um mount novo
 * resolve o HTML, mas `../imagens` do arquivo em `/aff/<canal>/<idioma>/` aponta
 * para uma pasta que só existe dentro da árvore copiada. Copiar mantém a
 * profundidade relativa.
 *
 * Estrutura (dois segmentos antes das páginas, como `/ingles/light/`):
 *   /aff/<canal>/<idioma>/...        ← páginas, light, quiz, upsell, imagens
 *   /aff/shared/...                  ← shared do WhatsApp (+ shared global)
 *   /aff/shared/<canal>/...          ← shared de Insta/Tinder/Snap
 *   /aff/js/...                      ← /js/upsell-rescue.js
 *
 * Os nomes de canal imitam os slugs que o próprio JS procura
 * (`/insta-stalker`, `/tinder-spy`, `/snap-stalker`): o detetor de canal
 * (zspy-rec/zspy-stage) casa nessas strings e `live-presence` já traz
 * `/insta-stalker/<lang>` na lista de prefixos de rota.
 *
 * As pastas `imagens/` são copiadas byte a byte. São idênticas entre idiomas
 * (conferido por MD5: 0 divergência nos 7), mas ficam por idioma porque as
 * páginas resolvem `../imagens` dentro do próprio idioma.
 *
 * Uso:
 *   node backend/_scripts/replica-aff.js            # gera
 *   node backend/_scripts/replica-aff.js --limpar   # apaga Canais e gera de novo
 *                                                 # (preserva /aff/lovetrack*)
 */

const fs = require('fs');
const path = require('path');

const RAIZ = path.join(__dirname, '..', '..');
const DESTINO = path.join(RAIZ, 'backend', 'public', 'aff');

// canal → (idioma → pasta de origem relativa a RAIZ)
const Canais = {
    whatsapp: {
        base: 'perfectpay',
        langs: {
            en: 'ingles', es: 'espanhol', pt: 'portugues', fr: 'frances',
            it: 'italiano', de: 'alemao',
            'es-iso': 'espanhol-iso', 'pt-iso': 'portugues-iso',
        },
    },
    'insta-stalker': {
        base: 'backend/public/insta-stalker',
        langs: {
            en: 'en', es: 'es', pt: 'pt', fr: 'fr', it: 'it', de: 'de',
            'es-iso': 'es-iso', 'pt-iso': 'pt-iso',
        },
    },
    'tinder-spy': { base: 'backend/public/tinder-spy', langs: { en: 'en' } },
    'snap-stalker': { base: 'backend/public/snap-stalker', langs: { en: 'en' } },
    credits: {
        base: 'backend/public/credits',
        langs: { en: 'en', es: 'es', pt: 'pt', fr: 'fr', it: 'it', de: 'de' },
    },
};

// Shared por canal. O do WhatsApp é o único pedido por caminho RELATIVO
// (`../shared`, `../../shared`), então fica na raiz de /aff/shared; os outros
// são referenciados de forma absoluta e ficam em subpasta própria. O
// `backend/public/shared` (email-validate, cloak-fp) é global e também vai
// para a raiz.
const Shares = {
    '': ['perfectpay/shared', 'backend/public/shared'],
    insta: ['backend/public/insta-stalker/shared'],
    tinder: ['backend/public/tinder-spy/shared'],
    snap: ['backend/public/snap-stalker/shared'],
};

const JS_EXTRA = ['backend/public/js/upsell-rescue.js'];

// Entrada que mora numa subpasta e é a versão que o servidor serve.
//
// O funil de WhatsApp ganhou a V2 em `light/phone.html` (gênero primeiro,
// número depois) e a cópia na RAIZ da pasta do idioma ficou congelada na V1.
// `/whatsapp/<lang>/` não sofre com isso porque a rota dedicada lê a light/
// explicitamente; o `/aff` monta a pasta inteira e servia a V1 pelo
// `index.html` → `phone.html`. Aqui a escolha do servidor é reproduzida na
// árvore copiada, com o caminho relativo reescrito para o novo nível.
const ENTRADA_SUBSTITUIDA = { whatsapp: { en: 'light/phone.html' } };


const TEXTO = new Set(['.html', '.htm', '.js', '.css', '.json', '.svg', '.txt', '.xml', '.webmanifest']);

// Uma passada só, alternância da esquerda para a direita: os `*-shared` casam
// antes de `/shared/`. O lookbehind evita recasar o que a regra de relativo já
// converteu para `/aff/shared/`.
const RE_ABSOLUTOS = /\/insta-stalker\/shared\/|\/tinder-spy\/shared\/|\/snap-stalker\/shared\/|(?<!aff)\/shared\/|\/js\/upsell-rescue\.js/g;

function trocaAbsoluta(m) {
    if (m.startsWith('/js/')) return '/aff/js/upsell-rescue.js';
    if (m === '/shared/') return '/aff/shared/';
    return '/aff/shared/' + m.split('/')[1].replace(/-stalker|-spy/, '') + '/';
}

/**
 * Converte em absoluta a ref relativa que ESCAPA da pasta do idioma.
 *
 * As páginas contam `../` a partir da própria pasta, e nos níveis mais fundos
 * (upsell/up1, light/quiz) a contagem sai da pasta do idioma e cai na raiz do
 * site. Na origem isso resolvia porque `/imagens`, `/js` e `/css` têm fallback
 * global por Referer (FUNNEL_LOCAL_ASSET_RE no server.js). Sob /aff a "raiz" é
 * outra, então o escape passa a apontar para a raiz do próprio idioma, que é
 * onde a pasta/arquivo existe. Refs que não escapam ficam intactas.
 */
function ajustaRelativas(texto, canal, lang, subDir) {
    const profundidade = subDir ? subDir.split('/').filter(Boolean).length : 0;
    return texto.replace(/(?:\.\.\/)+/g, (m) => {
        const nivel = (m.match(/\.\.\//g) || []).length;
        return nivel <= profundidade ? m : `/aff/${canal}/${lang}/`;
    });
}

/**
 * Todas as reescritas, na ordem que evita substituição dupla: primeiro o que
 * escapa para `shared`, depois os demais escapes, só então as refs que já eram
 * absolutas na raiz.
 *
 * `nivelExtra` é quantos níveis a página SUBIU ao ser promovida para a raiz do
 * idioma: `../js/x` passa a ser `js/x`. Precisa rodar antes do ajuste genérico,
 * que trata só o escape que dá a volta.
 */
function reescreve(texto, canal, lang, subDir, nivelExtra) {
    // `../shared` e `../../shared` subiam até a raiz servida. Vira absoluto
    // ANTES do ajuste genérico, senão o escape apontaria para `<idioma>/shared`.
    let out = texto.replace(/(?:\.\.\/)+shared\//g, '/aff/shared/');
    // Fotos de avatar: mesma ideia, pasta irmã na origem.
    out = out.replace(/(?:\.\.\/)+whatsapp-profile-photos-women\//g, '/aff/whatsapp-profile-photos-women/');
    if (nivelExtra) {
        const sobe = new RegExp(`^(?:\\.\\.\\/){${nivelExtra}}`);
        // Só os `../` que abrem um valor (depois de quote/parêntese) ou uma
        // linha: dentro do texto corrido um `../` solto não é caminho.
        const encurta = (esc) => esc.replace(sobe, '');
        out = out.replace(/(?<=["'(])(?:\.\.\/)+/g, encurta)
                 .replace(/^(?:\.\.\/)+/gm, encurta);
    }
    out = ajustaRelativas(out, canal, lang, subDir);
    out = out.replace(RE_ABSOLUTOS, trocaAbsoluta);
    // `/en/js/x` e `/pt/js/x` (upsell do Insta/Tinder/Snap) apontavam para a
    // pasta do idioma dentro de `perfectpay/`, que é quem tem esses arquivos de
    // tracking (fc.js, sentry-init.js, tracking-utils.js…): o `js/` do próprio
    // Insta não os tem.
    out = out.replace(/(["'(])\/(en|es|pt|fr|it|de)(-iso)?\/js\//g, (m0, abre, l, iso) =>
        `${abre}/aff/whatsapp/${l}${iso || ''}/js/`);
    return out;
}

let totalArquivos = 0;
let totalBytes = 0;
let totalReescritos = 0;

/** `subDir` é o caminho relativo dentro do idioma ('' na raiz). */
function copia(origem, destino, canal, lang, subDir) {
    const st = fs.statSync(origem);
    if (st.isDirectory()) {
        fs.mkdirSync(destino, { recursive: true });
        for (const nome of fs.readdirSync(origem)) {
            if (nome === '_scripts' || nome === '__pycache__') continue;
            copia(path.join(origem, nome), path.join(destino, nome), canal, lang,
                subDir ? subDir + '/' + nome : nome);
        }
        return;
    }
    fs.mkdirSync(path.dirname(destino), { recursive: true });
    try {
    const ext = path.extname(origem).toLowerCase();
    if (TEXTO.has(ext)) {
        const bruto = fs.readFileSync(origem, 'utf8');
        const novo = reescreve(bruto, canal, lang, subDir);
        if (novo !== bruto) totalReescritos++;
        fs.writeFileSync(destino, novo);
    } else {
        fs.copyFileSync(origem, destino);
    }
    } catch (e) { console.warn('! cópia falhou, pulando:', path.relative(RAIZ, origem), e.code || e.message); return; }
    totalArquivos++;
    totalBytes += st.size;
}

function main() {
    if (process.argv.includes('--limpar') && fs.existsSync(DESTINO)) {
        for (const nome of fs.readdirSync(DESTINO)) {
            // LoveTrack (NoVSL, gram, zap) não entra em Canais: é cópia dedicada.
            if (/^lovetrack/.test(nome)) continue;
            fs.rmSync(path.join(DESTINO, nome), { recursive: true, force: true });
        }
        console.log('· destino anterior removido (lovetrack* preservado)');
    }

    for (const [canal, cfg] of Object.entries(Canais)) {
        for (const [idioma, pasta] of Object.entries(cfg.langs)) {
            const origem = path.join(RAIZ, cfg.base, pasta);
            if (!fs.existsSync(origem)) {
                console.warn(`! ausente, pulando: ${cfg.base}/${pasta}`);
                continue;
            }
            copia(origem, path.join(DESTINO, canal, idioma), canal, idioma, '');

            // Promove a entrada de subpasta para a raiz do idioma: é o que o
            // servidor serve, e deixá-la só no lugar original faria `/aff`
            // continuar caindo no `phone.html` velho da raiz.
            const rel = (ENTRADA_SUBSTITUIDA[canal] || {})[idioma];
            if (rel) {
                const fonte = path.join(origem, rel);
                if (!fs.existsSync(fonte)) {
                    console.warn(`! entrada ausente, mantida a raiz: ${cfg.base}/${pasta}/${rel}`);
                } else {
                    const nivel = rel.split('/').length - 1;
                    const destino = path.join(DESTINO, canal, idioma, 'phone.html');
                    const bruto = fs.readFileSync(fonte, 'utf8');
                    fs.writeFileSync(destino, reescreve(bruto, canal, idioma, '', nivel));
                    totalReescritos++;
                    console.log(`· entrada promovida: ${cfg.base}/${pasta}/${rel} → ${canal}/${idioma}/phone.html`);
                }
            }
        }
        console.log(`✓ ${canal}: ${Object.keys(cfg.langs).length} idioma(s)`);
    }

    for (const [sub, lista] of Object.entries(Shares)) {
        for (const rel of lista) {
            const origem = path.join(RAIZ, rel);
            if (!fs.existsSync(origem)) continue;
            copia(origem, sub ? path.join(DESTINO, 'shared', sub) : path.join(DESTINO, 'shared'), '', '', '');
        }
    }
    console.log('✓ shared');

    for (const rel of JS_EXTRA) {
        const origem = path.join(RAIZ, rel);
        if (!fs.existsSync(origem)) continue;
        copia(origem, path.join(DESTINO, 'js', path.basename(rel)), '', '', '');
    }

    const fotos = path.join(RAIZ, 'perfectpay', 'whatsapp-profile-photos-women');
    if (fs.existsSync(fotos)) {
        copia(fotos, path.join(DESTINO, 'whatsapp-profile-photos-women'), '', '', '');
        console.log('✓ whatsapp-profile-photos-women');
    }

    console.log(`\n${totalArquivos} arquivos, ${(totalBytes / 1024 / 1024).toFixed(1)} MB`);
    console.log(`${totalReescritos} arquivos com referência reescrita`);
    console.log(`destino: ${DESTINO}`);
}

main();
