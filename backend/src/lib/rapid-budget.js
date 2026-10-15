/**
 * Teto das chamadas que saem para a RapidAPI.
 *
 * O portão de domínio não segura um script que forja o Origin. Este contador
 * segura: passou do teto do dia ou do mês, a chamada não sai e o funil segue
 * sem foto, em vez de gerar excedente.
 *
 * Dia e mês no fuso de Brasília (UTC−3, sem horário de verão).
 */
const DEFAULTS = {
    wa: { day: 12000, month: 200000 },
    insta: { day: 40000, month: 400000 },
    geo: { day: 20000, month: 300000 }
};

const state = Object.create(null);

function brtStamp(now) {
    return new Date(now - 3 * 3600 * 1000).toISOString();
}

function limitsOf(name) {
    const base = DEFAULTS[name] || { day: 10000, month: 100000 };
    const up = String(name || '').toUpperCase();
    const dayRaw = parseInt(process.env['PAID_' + up + '_DAILY_MAX'] || '', 10);
    const monthRaw = parseInt(process.env['PAID_' + up + '_MONTHLY_MAX'] || '', 10);
    return {
        day: Number.isFinite(dayRaw) && dayRaw > 0 ? dayRaw : base.day,
        month: Number.isFinite(monthRaw) && monthRaw > 0 ? monthRaw : base.month
    };
}

function bucket(name, now) {
    const stamp = brtStamp(now || Date.now());
    const day = stamp.slice(0, 10);
    const month = stamp.slice(0, 7);
    const cur = state[name];
    if (!cur || cur.day !== day) {
        const monthCount = cur && cur.month === month ? cur.monthCount : 0;
        state[name] = { day, month, dayCount: 0, monthCount, warned: false };
    }
    return state[name];
}

function consumeRapid(name) {
    const s = bucket(name);
    const lim = limitsOf(name);
    if (s.dayCount >= lim.day || s.monthCount >= lim.month) {
        if (!s.warned) {
            s.warned = true;
            console.warn('[rapid-budget] ' + name + ' atingiu o teto (dia ' + s.dayCount + '/' + lim.day + ', mês ' + s.monthCount + '/' + lim.month + '). Chamadas pagas pausadas até o reset.');
        }
        return false;
    }
    s.dayCount += 1;
    s.monthCount += 1;
    return true;
}

function budgetSnapshot() {
    const out = {};
    for (const name of Object.keys(DEFAULTS)) {
        const s = bucket(name);
        const lim = limitsOf(name);
        out[name] = { day: s.day, dayCount: s.dayCount, dayMax: lim.day, monthCount: s.monthCount, monthMax: lim.month };
    }
    return out;
}

function _resetForTests() {
    for (const k of Object.keys(state)) delete state[k];
}

module.exports = { consumeRapid, budgetSnapshot, limitsOf, _resetForTests };
