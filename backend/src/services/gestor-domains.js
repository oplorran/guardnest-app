'use strict';

/**
 * Domínios próprios dos gestores de tráfego (tráfego direto, separado dos
 * domínios que os afiliados usam).
 *
 * Cada domínio de gestor serve TODOS os funis em TODOS os idiomas pelas mesmas
 * rotas limpas do tryfidelo (/whatsapp/{lang}/, /instagram/{lang}/) — não há
 * cópia de arquivo. O que muda por domínio é o checkout: `codes` troca os
 * códigos de plano da PerfectPay cravados no HTML/JS do funil pelos do gestor
 * no momento da entrega (middleware gestorCheckout). O arquivo em disco é o
 * mesmo pra todo mundo, então correção no funil vale pra todos os domínios.
 *
 * Config em app_settings.gestor_domains (JSON), editável sem deploy:
 *   [{ "gestor": "magnum", "hosts": ["dominio.com"], "rotas": ["/whatsapp/en"],
 *      "codes": { "PPU38CQ7KHI": "PPUNOVOCOD1" } }]
 * `rotas` deixa vários gestores dividirem o MESMO domínio por funil/idioma.
 * Precisa ser por rota e não só por código: o mesmo código padrão aparece em
 * vários idiomas (o checkout do Insta é um só nos 6, o Zap PT usa os do EN),
 * então trocar pelo código sozinho mandaria o checkout de todos pro mesmo
 * gestor. Sem `rotas`, o gestor vale pro domínio inteiro.
 * `www.` do host é aceito automaticamente. Domínio listado aqui já entra no
 * allowlist de APIs (CORS/domainGuard) e no cloaking, como o tryfidelo.
 */

const appSettings = require('./app-settings');

const KEY = 'gestor_domains';
const CODE_RE = /^[A-Z0-9]{6,24}$/;

let cacheRaw = null;
let cacheParsed = [];

function normHost(h) {
    return String(h || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/^www\./, '');
}

function normRota(r) {
    const v = '/' + String(r || '').trim().toLowerCase().replace(/^\/+|\/+$/g, '');
    return v === '/' ? '' : v;
}

function sanitize(list) {
    if (!Array.isArray(list)) throw new Error('gestor_domains precisa ser uma lista');
    const clean = list.map((e, i) => {
        const gestor = String((e && e.gestor) || '').trim().toLowerCase();
        if (!gestor) throw new Error(`item ${i}: gestor vazio`);
        const hosts = [...new Set((Array.isArray(e.hosts) ? e.hosts : []).map(normHost).filter(Boolean))];
        if (!hosts.length) throw new Error(`item ${i} (${gestor}): nenhum host`);
        const rotas = [...new Set((Array.isArray(e.rotas) ? e.rotas : []).map(normRota).filter(Boolean))];
        for (const r of rotas) {
            if (!/^\/[a-z0-9/-]+$/.test(r)) throw new Error(`item ${i} (${gestor}): rota inválida ${r}`);
        }
        const codes = {};
        for (const [de, para] of Object.entries(e.codes || {})) {
            const a = String(de).trim().toUpperCase();
            const b = String(para).trim().toUpperCase();
            if (!b) continue;
            if (!CODE_RE.test(a) || !CODE_RE.test(b)) throw new Error(`item ${i} (${gestor}): código inválido ${de} -> ${para}`);
            codes[a] = b;
        }
        // Pixel próprio do domínio (opcional). Troca o pixel do funil (navegador +
        // CAPI) pelo do gestor — usado pra rodar o mesmo funil num domínio novo
        // com pixel novo (fugir de bloqueio do Meta). `id` numérico; `token` é o
        // access token do CAPI (opcional — sem ele, CAPI reusa o token padrão).
        let pixel = null;
        if (e.pixel && (e.pixel.id || e.pixel.token)) {
            const pid = String(e.pixel.id || '').trim();
            if (pid && !/^\d{10,20}$/.test(pid)) throw new Error(`item ${i} (${gestor}): pixel.id inválido`);
            pixel = { id: pid, token: String(e.pixel.token || '').trim() };
            const pname = String((e.pixel && e.pixel.name) || '').trim();
            if (pname) pixel.name = pname;
        }
        // Pixels adicionais do domínio: recebem os MESMOS eventos que o pixel
        // principal (navegador + CAPI + Purchase), com o mesmo event_id.
        const extraPixels = [];
        for (const x of (Array.isArray(e.extraPixels) ? e.extraPixels : [])) {
            const xid = String((x && x.id) || '').trim();
            if (!/^\d{10,20}$/.test(xid)) throw new Error(`item ${i} (${gestor}): extraPixels id inválido ${xid}`);
            if (xid === (pixel && pixel.id) || extraPixels.some((p) => p.id === xid)) continue;
            const xp = { id: xid, token: String((x && x.token) || '').trim() };
            const xname = String((x && x.name) || '').trim();
            if (xname) xp.name = xname;
            extraPixels.push(xp);
        }
        const out = { gestor, nome: String(e.nome || gestor), hosts, rotas, codes, pixel };
        if (extraPixels.length) out.extraPixels = extraPixels;
        return out;
    });
    // Dois gestores no mesmo domínio + mesma rota = checkout ambíguo.
    const dono = new Map();
    for (const e of clean) {
        for (const h of e.hosts) {
            for (const r of (e.rotas.length ? e.rotas : ['*'])) {
                const k = `${h}${r}`;
                if (dono.has(k) && dono.get(k) !== e.gestor) {
                    throw new Error(`${h} ${r === '*' ? '(domínio inteiro)' : r} já é de ${dono.get(k)}`);
                }
                dono.set(k, e.gestor);
            }
        }
    }
    return clean;
}

function list() {
    const raw = appSettings.get(KEY, '');
    if (raw === cacheRaw) return cacheParsed;
    cacheRaw = raw;
    try {
        cacheParsed = raw ? sanitize(JSON.parse(raw)) : [];
    } catch (e) {
        console.error('⚠️ gestor_domains inválido, ignorando:', e.message);
        cacheParsed = [];
    }
    return cacheParsed;
}

async function save(listIn) {
    // O painel não edita extraPixels: entrada salva sem o campo mantém os atuais.
    const atuais = new Map(list().map((e) => [e.gestor, e]));
    const merged = !Array.isArray(listIn) ? listIn : listIn.map((e) => {
        if (!e || e.extraPixels !== undefined) return e;
        const cur = atuais.get(String(e.gestor || '').trim().toLowerCase());
        return (cur && cur.extraPixels) ? { ...e, extraPixels: cur.extraPixels } : e;
    });
    const clean = sanitize(merged);
    await appSettings.set(KEY, JSON.stringify(clean));
    return list();
}

function isGestorHost(host) {
    const h = normHost(host);
    return !!h && list().some((e) => e.hosts.includes(h));
}

// Gestor dono desta requisição: mesma host e a rota mais específica que casa
// com o caminho (em fronteira de segmento: /instagram/en não pega /instagram/eng).
// Entrada sem `rotas` vale pro domínio inteiro, com prioridade mais baixa.
//
// `/aff/{canal}/{idioma}` é a réplica de todos os funis sob um prefixo único, e
// o caminho é traduzido para a rota canônica equivalente (`/instagram/en`,
// `/whatsapp/en`) ANTES de comparar. Assim o gestor configurado nas rotas
// originais passa a valer também na réplica, sem duplicar cadastro.
const AFF_CANAL = {
    'insta-stalker': 'instagram', 'tinder-spy': 'tinder', 'snap-stalker': 'snap',
    whatsapp: 'whatsapp', credits: 'credits',
    'lovetrack-gram': 'instagram', 'lovetrack-zap': 'whatsapp',
};
function pathParaRota(p) {
    const m = p.match(/^\/aff\/([a-z-]+)(\/.*)?$/);
    if (!m) return p;
    const canal = AFF_CANAL[m[1]];
    if (!canal) return p;
    return `/${canal}${m[2] || ''}`;
}

function gestorForRequest(host, pathname) {
    const h = normHost(host);
    if (!h) return null;
    const p = pathParaRota(String(pathname || '/').toLowerCase());
    let best = null;
    let bestLen = -1;
    for (const e of list()) {
        if (!e.hosts.includes(h)) continue;
        if (!e.rotas.length) {
            if (bestLen < 0) { best = e; bestLen = 0; }
            continue;
        }
        for (const r of e.rotas) {
            if ((p === r || p.startsWith(r + '/')) && r.length > bestLen) { best = e; bestLen = r.length; }
        }
    }
    return best;
}

// Pixel próprio do host+rota (ou null). Reusa a resolução de rota mais específica.
function pixelForRequest(host, pathname) {
    const e = gestorForRequest(host, pathname);
    return (e && e.pixel && e.pixel.id) ? e.pixel : null;
}

// Pixels adicionais do host+rota (lista vazia se não houver).
function extraPixelsForRequest(host, pathname) {
    const e = gestorForRequest(host, pathname);
    return (e && Array.isArray(e.extraPixels)) ? e.extraPixels : [];
}

// Primeira entrada com pixel que atende o funil (rota começando em /<funil>).
// Fallback para produtos "| 2027", que só são vendidos em domínio de gestor,
// quando não dá pra descobrir o host da venda.
// avoidIds: pixels de espelho. Preferir um gestor cujo pixel não é espelho faz a
// venda chegar nos dois (principal + cópia do espelho).
function pixelEntryForFunnel(funil, avoidIds) {
    const cands = list().filter((e) => e.pixel && e.pixel.id && e.pixel.token
        && e.rotas.some((r) => r.startsWith(`/${funil}`)));
    const avoid = avoidIds instanceof Set ? avoidIds : new Set(avoidIds || []);
    return cands.find((e) => !avoid.has(e.pixel.id)) || cands[0] || null;
}

function gestorForPlanCode(code) {    const c = String(code || '').trim().toUpperCase();
    if (!c) return null;
    return list().find((e) => Object.values(e.codes).includes(c)) || null;
}

const reCache = new WeakMap();
function codeRegex(entry) {
    let re = reCache.get(entry);
    if (!re) {
        const keys = Object.keys(entry.codes);
        re = keys.length ? new RegExp(`\\b(${keys.join('|')})\\b`, 'g') : null;
        reCache.set(entry, re);
    }
    return re;
}

function swapCodes(entry, text) {
    const re = codeRegex(entry);
    if (!re) return text;
    return text.replace(re, (m) => entry.codes[m] || m);
}

// JSON de config que traz o checkout de TODOS os idiomas num objeto só (o
// /api/insta/config: checkout_url_en_basic, checkout_url_es_complete...). A
// rota do gestor diz o idioma dele: só os campos checkout_url_<lang>* desses
// idiomas levam os códigos dele. Gestor sem rotas troca todos os idiomas.
function swapConfigByLang(host, funil, cfg) {
    const h = normHost(host);
    if (!h || !cfg) return false;
    const reRota = new RegExp(`^/${funil}/([a-z]{2})$`);
    let changed = false;
    for (const e of list()) {
        if (!e.hosts.includes(h) || !Object.keys(e.codes).length) continue;
        let langs = e.rotas.length ? e.rotas.map((r) => (r.match(reRota) || [])[1]).filter(Boolean) : null;
        // `/aff/insta-stalker/{lang}` também identifica o idioma (réplica sob /aff).
        if (langs && !langs.length) {
            for (const r of e.rotas) {
                const m = r.match(/^\/aff\/(?:insta-stalker|whatsapp|credits)\/([a-z]{2})(?:-iso)?$/);
                if (m) langs.push(m[1]);
            }
            if (!langs.length) langs = null;
        }
        for (const k of Object.keys(cfg)) {
            const m = k.match(/^checkout_url_([a-z]{2})(?:_|$)/);
            if (!m || typeof cfg[k] !== 'string' || (langs && !langs.includes(m[1]))) continue;
            const v = swapCodes(e, cfg[k]);
            if (v !== cfg[k]) { cfg[k] = v; changed = true; }
        }
    }
    return changed;
}

module.exports = { KEY, list, save, gestorForRequest, isGestorHost, gestorForPlanCode, pixelForRequest, extraPixelsForRequest, pixelEntryForFunnel, swapCodes, swapConfigByLang, normHost };
