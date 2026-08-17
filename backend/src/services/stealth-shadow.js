/**
 * Stealth shadow store (camada JS comportamental — MODO SOMBRA).
 *
 * A página black do Insta roda um probe JS (stealth-probe, embutido no
 * pixel-loader) que coleta sinais de automação/headless e manda pra cá. AQUI só
 * MEDIMOS: contamos quantos visitantes que HOJE veem a oferta pareceriam robô,
 * e por qual motivo. Nada é bloqueado. Serve pra calibrar antes de ligar o
 * bloqueio de verdade (que será fail-open: se o JS falhar, mostra a oferta).
 *
 * Tudo em memória (zera no restart), igual às stats do cloaking.
 */
const MAX_RECENT = 50;

const store = {
    total: 0,            // reports recebidos (visitantes que rodaram o probe)
    wouldBlock: 0,       // quantos seriam bloqueados (sinal forte de robô)
    byReason: {},        // { webdriver: n, no_touch_mobile: n, ... }
    recent: [],          // últimas amostras que seriam bloqueadas
    startedAt: new Date().toISOString()
};

function maskIp(ip) {
    if (!ip) return 'unknown';
    if (ip.includes(':')) return ip.split(':').slice(0, 3).join(':') + ':xxx';
    return ip.replace(/\d+$/, 'xxx');
}

/**
 * @param {object} report  { reasons:[], score, bot } vindos do probe
 * @param {object} ctx     { ip, ua, path }
 */
function record(report, ctx) {
    if (!report || typeof report !== 'object') return;
    store.total++;
    const reasons = Array.isArray(report.reasons) ? report.reasons.slice(0, 12) : [];
    for (const r of reasons) {
        if (typeof r !== 'string') continue;
        const key = r.slice(0, 40);
        store.byReason[key] = (store.byReason[key] || 0) + 1;
    }
    // "wouldBlock" = veredito de robô do probe (sinal forte). Mantemos o critério
    // no cliente propositalmente conservador; aqui só contabilizamos.
    if (report.bot === true) {
        store.wouldBlock++;
        store.recent.unshift({
            ts: new Date().toISOString(),
            ip: maskIp(ctx && ctx.ip),
            path: (ctx && ctx.path) || '',
            ua: ((ctx && ctx.ua) || '').substring(0, 80),
            reasons: reasons,
            score: typeof report.score === 'number' ? report.score : null
        });
        if (store.recent.length > MAX_RECENT) store.recent.length = MAX_RECENT;
    }
}

function getStats() {
    const rate = store.total > 0 ? +(100 * store.wouldBlock / store.total).toFixed(2) : 0;
    return {
        total: store.total,
        wouldBlock: store.wouldBlock,
        wouldBlockRate: rate, // % dos que veem a oferta e pareceriam robô
        byReason: { ...store.byReason },
        recent: store.recent.slice(0, MAX_RECENT),
        startedAt: store.startedAt
    };
}

function reset() {
    store.total = 0;
    store.wouldBlock = 0;
    store.byReason = {};
    store.recent = [];
    store.startedAt = new Date().toISOString();
}

module.exports = { record, getStats, reset };
