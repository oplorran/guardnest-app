/**
 * DC-SHADOW — mede, sem bloquear, quanto do tráfego REAL liberado está em
 * IP de datacenter/VPN/proxy (via IPinfo). É a base pra decidir, com número,
 * se vale ligar o filtro de datacenter no cloaker sem derrubar comprador.
 *
 * Diferenças do shadow antigo (que vivia no cloaking.js):
 *  - Mede TODO tráfego liberado (não só Instagram sem fbclid).
 *  - Dedup por IP no dia: cada IP conta UMA vez (protege a cota do IPinfo e dá
 *    "% de visitantes únicos em datacenter", que é o que importa pra decisão).
 *  - PERSISTE no banco (dc_shadow_daily) por dia BRT → sobrevive a deploys.
 *
 * Nada aqui bloqueia ninguém. Sem token do IPinfo configurado, é no-op.
 */
const pool = require('../database');
const ipPrivacy = require('./ip-privacy');

const TZ = 'America/Sao_Paulo';
function brtDate() {
    // en-CA formata como YYYY-MM-DD
    return new Intl.DateTimeFormat('en-CA', {
        timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit'
    }).format(new Date());
}

let day = brtDate();
let seen = new Set();                                   // IPs já medidos hoje
let tally = { sampled: 0, hosting: 0, vpn: 0, proxy: 0 };
let dirty = false;

async function ensureTable() {
    await pool.query(`
        CREATE TABLE IF NOT EXISTS dc_shadow_daily (
            date date PRIMARY KEY,
            sampled integer NOT NULL DEFAULT 0,
            hosting integer NOT NULL DEFAULT 0,
            vpn integer NOT NULL DEFAULT 0,
            proxy integer NOT NULL DEFAULT 0,
            updated_at timestamptz NOT NULL DEFAULT NOW()
        )
    `);
}

async function loadToday() {
    const r = await pool.query(`SELECT sampled, hosting, vpn, proxy FROM dc_shadow_daily WHERE date = $1`, [day])
        .catch(() => ({ rows: [] }));
    if (r.rows[0]) {
        tally = {
            sampled: +r.rows[0].sampled || 0,
            hosting: +r.rows[0].hosting || 0,
            vpn: +r.rows[0].vpn || 0,
            proxy: +r.rows[0].proxy || 0
        };
    }
}

async function persist() {
    if (!dirty) return;
    dirty = false;
    try {
        await pool.query(`
            INSERT INTO dc_shadow_daily (date, sampled, hosting, vpn, proxy, updated_at)
            VALUES ($1, $2, $3, $4, $5, NOW())
            ON CONFLICT (date) DO UPDATE SET
                sampled = EXCLUDED.sampled, hosting = EXCLUDED.hosting,
                vpn = EXCLUDED.vpn, proxy = EXCLUDED.proxy, updated_at = NOW()
        `, [day, tally.sampled, tally.hosting, tally.vpn, tally.proxy]);
    } catch (e) { dirty = true; }
}

async function rollIfNewDay() {
    const d = brtDate();
    if (d === day) return;
    await persist();          // fecha o dia anterior
    day = d;
    seen = new Set();
    tally = { sampled: 0, hosting: 0, vpn: 0, proxy: 0 };
    await loadToday();        // caso o processo tenha dormido e já exista linha
}

// Chamado para TODO visitante liberado. Barato: dedup por IP, lookup assíncrono
// (fire-and-forget) e cache por IP no ip-privacy. Sem token → no-op.
function observe(ip) {
    try {
        if (!ip) return;
        if (!ipPrivacy.isConfigured || !ipPrivacy.isConfigured()) return;
        let s = String(ip);
        if (s.startsWith('::ffff:')) s = s.slice(7);
        if (seen.has(s)) return;              // 1 medição por IP por dia
        if (seen.size > 300000) return;       // trava de memória
        seen.add(s);
        rollIfNewDay();
        tally.sampled++; dirty = true;
        ipPrivacy.lookupPrivacyAsync(s).then((p) => {
            if (!p) return;
            if (p.hosting && !p.relay) tally.hosting++;
            if (p.vpn) tally.vpn++;
            if (p.proxy && !p.relay) tally.proxy++;
            dirty = true;
        }).catch(() => {});
    } catch (e) {}
}

function pct(n, d) { return d > 0 ? Math.round((n / d) * 1000) / 10 : 0; }

async function getPayload(days) {
    const n = Math.min(60, Math.max(1, Number(days) || 14));
    const hist = await pool.query(`
        SELECT date, sampled, hosting, vpn, proxy
          FROM dc_shadow_daily
         ORDER BY date DESC
         LIMIT $1
    `, [n]).catch(() => ({ rows: [] }));
    return {
        hoje: {
            date: day,
            sampled: tally.sampled,
            hosting: tally.hosting, vpn: tally.vpn, proxy: tally.proxy,
            hostingPct: pct(tally.hosting, tally.sampled),
            vpnPct: pct(tally.vpn, tally.sampled),
            proxyPct: pct(tally.proxy, tally.sampled)
        },
        historico: hist.rows.map(r => ({
            date: r.date, sampled: +r.sampled, hosting: +r.hosting, vpn: +r.vpn, proxy: +r.proxy,
            hostingPct: pct(+r.hosting, +r.sampled),
            vpnPct: pct(+r.vpn, +r.sampled),
            proxyPct: pct(+r.proxy, +r.sampled)
        }))
    };
}

function start() {
    ensureTable().then(loadToday).catch((e) => console.error('dc-shadow init:', e.message));
    const t = setInterval(() => { persist().catch(() => {}); }, 60 * 1000);
    t.unref?.();
    const onExit = () => { persist().catch(() => {}); };
    process.once('SIGTERM', onExit);
    process.once('SIGINT', onExit);
}

module.exports = { observe, getPayload, start };
