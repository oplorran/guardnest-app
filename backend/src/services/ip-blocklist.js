/**
 * Faixas de IP de crawler/revisor que devem cair SEMPRE na white page.
 *
 * Junta três fontes, em ordem:
 *   1. app_settings.cloak_ip_blocklist  — lista NOSSA, editável em runtime
 *      (cola aqui faixas novas de moderador/datacenter que a gente for
 *      aprendendo, sem deploy).
 *   2. CLOAKING_IP_BLOCKLIST_URL (env)   — uma URL remota (texto, uma faixa
 *      CIDR por linha) baixada e renovada a cada 6h. É o "feed atualizado"
 *      que os cloakers pagos têm: aponta pra uma lista mantida por fora.
 *   3. Embutidas                        — faixas públicas e estáveis de
 *      crawler (Google, Bing, ByteDance/TikTok). A Meta (AS32934) continua
 *      tratada à parte em cloaking.js (isMetaIP).
 *
 * Tudo vira um intervalo numérico em memória; o teste por IP é síncrono e
 * barato. IPv6 é ignorado aqui (a regra de Meta IPv6 segue em cloaking.js).
 */
const https = require('https');
const http = require('http');
const appSettings = require('./app-settings');

const EMBEDDED = [
    // Googlebot / Google special-crawlers (gstatic publicadas)
    '66.249.64.0/19', '66.249.64.0/20',
    '192.178.0.0/16',
    // Bing / Microsoft
    '40.77.139.0/24', '40.77.167.0/24', '157.55.39.0/24', '207.46.13.0/24',
    // ByteDance / TikTok crawler
    '110.249.202.0/24', '111.225.148.0/24', '220.243.135.0/24'
];

let ranges = [];       // [{base, mask}]
let remoteLoaded = ''; // url já baixada, pra não refazer à toa

function ipToLong(ip) {
    const p = String(ip || '').split('.');
    if (p.length !== 4) return null;
    let n = 0;
    for (const o of p) {
        const x = parseInt(o, 10);
        if (isNaN(x) || x < 0 || x > 255) return null;
        n = (n * 256) + x;
    }
    return n >>> 0;
}

function parseCidr(line) {
    const m = String(line || '').trim().match(/^(\d{1,3}(?:\.\d{1,3}){3})(?:\/(\d{1,2}))?$/);
    if (!m) return null;
    const base = ipToLong(m[1]);
    if (base === null) return null;
    const bits = m[2] === undefined ? 32 : parseInt(m[2], 10);
    if (bits < 0 || bits > 32) return null;
    const mask = bits === 0 ? 0 : (~((2 ** (32 - bits)) - 1)) >>> 0;
    return { base: base & mask, mask };
}

function rebuild() {
    const lines = [...EMBEDDED];
    try {
        const custom = appSettings.get('cloak_ip_blocklist', '') || '';
        custom.split(/[\s,]+/).forEach(l => l && lines.push(l));
    } catch (_) {}
    if (remoteLoaded) remoteLoaded.split('\n').forEach(l => lines.push(l));
    const out = [];
    for (const l of lines) { const r = parseCidr(l); if (r) out.push(r); }
    ranges = out;
}

function contains(ip) {
    let s = String(ip || '');
    if (s.startsWith('::ffff:')) s = s.slice(7);
    if (s.includes(':')) return false; // IPv6 tratado em outro ponto
    const n = ipToLong(s);
    if (n === null) return false;
    for (const r of ranges) if ((n & r.mask) === r.base) return true;
    return false;
}

function fetchText(url) {
    return new Promise((resolve) => {
        const lib = url.startsWith('https') ? https : http;
        const req = lib.get(url, { timeout: 8000 }, (res) => {
            if (res.statusCode !== 200) { res.resume(); return resolve(''); }
            let data = '';
            res.setEncoding('utf8');
            res.on('data', (c) => { if (data.length < 2_000_000) data += c; });
            res.on('end', () => resolve(data));
        });
        req.on('error', () => resolve(''));
        req.on('timeout', () => { req.destroy(); resolve(''); });
    });
}

async function refreshRemote() {
    const url = (process.env.CLOAKING_IP_BLOCKLIST_URL || '').trim();
    if (!url) return;
    const text = await fetchText(url);
    if (text) { remoteLoaded = text; rebuild(); }
}

function start() {
    rebuild();
    // Reaplica quando as configurações em runtime mudam (a lista custom).
    refreshRemote().catch(() => {});
    setInterval(() => { rebuild(); refreshRemote().catch(() => {}); }, 6 * 60 * 60 * 1000).unref?.();
}

// Adiciona um IP /32 em runtime (ex.: honeypot). Efeito imediato em memória e
// persiste na lista custom (app_settings) pra sobreviver a restart.
async function add(ip) {
    const r = parseCidr(ip);
    if (!r) return false;
    if (contains(ip)) return true; // já bloqueado
    ranges.push(r);
    try {
        const cur = String(appSettings.get('cloak_ip_blocklist', '') || '');
        const set = new Set(cur.split(/[\s,]+/).filter(Boolean));
        if (!set.has(ip)) {
            set.add(ip);
            if (typeof appSettings.set === 'function') await appSettings.set('cloak_ip_blocklist', [...set].join('\n'));
        }
    } catch (_) { /* persistência best-effort; já valeu em memória */ }
    return true;
}

module.exports = { contains, start, rebuild, add, size: () => ranges.length };
