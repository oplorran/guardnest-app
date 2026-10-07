'use strict';
/**
 * cloak-ml — Cloaker que aprende com VENDAS (MODO SOMBRA).
 * =======================================================
 *
 * NÃO muda nenhuma decisão do cloaker. Só:
 *   1) coleta FEATURES por sessão (sinais) + a decisão real do cloaker,
 *   2) calcula um SCORE probabilístico (p de "humano que converte"),
 *   3) persiste tudo pra montar o dataset rotulado (sinais -> venda/bot),
 *   4) rotula 'bot' na hora (meta_ip/bot/fingerprint) e 'sale' depois
 *      (quando o IP daquela sessão vira compra aprovada).
 *
 * Depois de medir, a gente treina os pesos com os rótulos reais e só então
 * decide deixar o score DECIDIR. Objetivo final: cloaker que maximiza receita
 * liberada × minimiza exposição da oferta ao Meta.
 *
 * Seguro por construção: amostrado, em lote, fail-open, e com kill switch
 * (CLOAKING_ML_SHADOW=false). Nunca lança no caminho quente.
 */
const pool = require('../database');

const ENABLED = () => String(process.env.CLOAKING_ML_SHADOW || 'true').toLowerCase() !== 'false';
let _tableReady = false;
const buffer = [];
const MAX_BUFFER = 800;

// Pesos v0 — heurística transparente (não treinada ainda). Refletem "chance de
// ser humano que compra". Quando tivermos rótulos suficientes, treina de verdade.
const W = {
    bias: -0.4,
    fbclid: 2.2, inapp: 2.0, affiliate: 1.6, paidutm: 1.1, fbc: 0.8, fbp: 0.6, mobile: 0.9, passcookie: 2.6,
    datacenter: -3.0, metaip: -5.0, bot: -5.0, headeranom: -2.2, fp: -4.0, prefetch: -3.0, desktop: -1.2, country_blocked: -2.0,
};
function sigmoid(x) { return 1 / (1 + Math.exp(-x)); }
function score(f) {
    let z = W.bias;
    for (const k of Object.keys(W)) { if (k !== 'bias' && f[k]) z += W[k]; }
    return sigmoid(z);
}

// Amostragem: liberados são poucos e valiosos (100%); robôs óbvios são muitos e
// pouco informativos (5%); o "borderline" (datacenter/headers/fp/noclickid) é o
// mais interessante pra treinar (30%).
function sampleKeep(allowed, reason) {
    if (allowed) return true;
    if (reason === 'meta_ip' || reason === 'bot') return Math.random() < 0.05;
    return Math.random() < 0.3;
}

function buildFeatures(req, reason) {
    const q = req.query || {};
    const ck = req.cookies || {};
    const ua = String(req.headers['user-agent'] || '');
    return {
        fbclid: !!q.fbclid,
        fbc: !!ck._fbc,
        fbp: !!ck._fbp,
        paidutm: /(fb|face|ig|insta|meta|google|gads|tiktok|cpc|ppc|paid|ads)/i.test(String(q.utm_source || '')),
        affiliate: /^PPA[0-9A-Z]{3,}$/i.test(String(q.ref || q.aff || q.src || '').trim()),
        inapp: /\b(FBAN|FBAV|FB_IAB|FBIOS|Instagram)\b/i.test(ua),
        mobile: /Mobile|Android|iPhone|iPad/i.test(ua),
        passcookie: ck.cloak_pass === '1',
        metaip: reason === 'meta_ip',
        bot: reason === 'bot',
        datacenter: reason === 'datacenter',
        headeranom: reason === 'headers',
        fp: reason === 'fingerprint',
        prefetch: reason === 'prefetch',
        desktop: reason === 'desktop' || reason === 'desktop_emulated',
        country_blocked: reason === 'country',
    };
}

function funnelOf(p) {
    p = String(p || '').toLowerCase();
    if (p.startsWith('/whatsapp')) return 'whatsapp';
    if (p.startsWith('/instagram') || p.startsWith('/insta') || p.startsWith('/vw') || p.startsWith('/report')) return 'instagram';
    if (p.startsWith('/cybershield')) return 'blog';
    return 'outro';
}

// Chamado no desfecho do cloaker. ctx = { req, ip, allowed, reason, cc }.
function observe(ctx) {
    try {
        if (!ENABLED() || !ctx || !ctx.req) return;
        const { req, ip, allowed, reason, cc } = ctx;
        if (!sampleKeep(!!allowed, reason)) return;
        const f = buildFeatures(req, reason || null);
        const s = score(f);
        let label = null;
        if (f.metaip || f.bot || f.fp) label = 'bot'; // rótulo imediato (confiável)
        const ck = req.cookies || {};
        const host = String(req.headers.host || '').toLowerCase().replace(/^www\./, '').split(':')[0];
        buffer.push({
            visitor_id: ck.vid || ck.visitor_id || null,
            ip: ip || null,
            host, funnel: funnelOf(req.path), country: cc || null,
            features: f, cloaker_allowed: !!allowed, cloaker_reason: reason || null,
            model_score: s, model_allowed: s >= 0.5, label,
        });
        if (buffer.length >= MAX_BUFFER) flush().catch(() => { });
    } catch (_) { /* nunca derruba o request */ }
}

async function ensureTable() {
    if (_tableReady) return;
    await pool.query(`
        CREATE TABLE IF NOT EXISTS cloak_ml_samples (
            id bigserial PRIMARY KEY,
            ts timestamptz NOT NULL DEFAULT now(),
            visitor_id text, ip text, host text, funnel text, country text,
            features jsonb NOT NULL,
            cloaker_allowed boolean NOT NULL, cloaker_reason text,
            model_score real NOT NULL, model_allowed boolean NOT NULL,
            label text, labeled_at timestamptz
        )`);
    await pool.query(`CREATE INDEX IF NOT EXISTS idx_cloakml_ts ON cloak_ml_samples(ts)`);
    await pool.query(`CREATE INDEX IF NOT EXISTS idx_cloakml_ip ON cloak_ml_samples(ip)`);
    await pool.query(`CREATE INDEX IF NOT EXISTS idx_cloakml_label ON cloak_ml_samples(label)`);
    _tableReady = true;
}

async function flush() {
    if (!buffer.length) return;
    try { await ensureTable(); } catch (_) { return; }
    const batch = buffer.splice(0, buffer.length);
    const cols = ['visitor_id', 'ip', 'host', 'funnel', 'country', 'features', 'cloaker_allowed', 'cloaker_reason', 'model_score', 'model_allowed', 'label'];
    const ph = []; const vals = [];
    batch.forEach((r, i) => {
        const o = i * cols.length;
        ph.push(`($${o + 1},$${o + 2},$${o + 3},$${o + 4},$${o + 5},$${o + 6}::jsonb,$${o + 7},$${o + 8},$${o + 9},$${o + 10},$${o + 11})`);
        vals.push(r.visitor_id, r.ip, r.host, r.funnel, r.country, JSON.stringify(r.features), r.cloaker_allowed, r.cloaker_reason, r.model_score, r.model_allowed, r.label);
    });
    try {
        await pool.query(`INSERT INTO cloak_ml_samples (${cols.join(',')}) VALUES ${ph.join(',')}`, vals);
    } catch (_) { /* descarta: é sombra */ }
}

// Rotula 'sale': sessão ALLOWED cujo IP virou compra aprovada numa janela depois.
// Vai da compra -> visitor_id -> funnel_events.ip_address -> amostra (por IP+tempo).
// Aproximado (v0); depois dá pra tornar exato threadando um cloak_sid no funil.
async function labelSales() {
    try {
        await ensureTable();
        const r = await pool.query(`
            SELECT DISTINCT fe.ip_address AS ip, t.created_at AS ts
              FROM transactions t
              JOIN funnel_events fe ON fe.visitor_id = t.visitor_id
             WHERE t.status = 'approved'
               AND t.created_at > now() - interval '12 hours'
               AND fe.ip_address IS NOT NULL AND fe.ip_address <> ''
        `).catch(() => ({ rows: [] }));
        for (const row of r.rows) {
            await pool.query(`
                UPDATE cloak_ml_samples SET label='sale', labeled_at=now()
                 WHERE label IS NULL AND cloaker_allowed = true AND ip = $1
                   AND ts BETWEEN $2::timestamptz - interval '6 hours' AND $2::timestamptz + interval '1 hour'
            `, [row.ip, row.ts]).catch(() => { });
        }
    } catch (_) { /* best-effort */ }
}

function start() {
    if (!ENABLED()) return;
    setInterval(() => flush().catch(() => { }), 10 * 1000).unref?.();
    setInterval(() => labelSales().catch(() => { }), 5 * 60 * 1000).unref?.();
    console.log('🧪 cloak-ml (modo sombra) ativo — coletando features + score');
}

async function shadowStats(days = 7) {
    await ensureTable();
    const r = await pool.query(`
        SELECT
            count(*)::int total,
            count(*) FILTER (WHERE label='sale')::int sales,
            count(*) FILTER (WHERE label='bot')::int bots,
            count(*) FILTER (WHERE cloaker_allowed)::int cloak_allow,
            count(*) FILTER (WHERE model_allowed)::int model_allow,
            count(*) FILTER (WHERE cloaker_allowed = model_allowed)::int agree,
            count(*) FILTER (WHERE label='sale' AND NOT model_allowed)::int sale_model_block,
            count(*) FILTER (WHERE label='bot' AND model_allowed)::int bot_model_allow,
            count(*) FILTER (WHERE label='bot' AND NOT model_allowed)::int bot_model_block,
            count(*) FILTER (WHERE cloaker_allowed AND NOT model_allowed)::int cloak_yes_model_no,
            count(*) FILTER (WHERE NOT cloaker_allowed AND model_allowed)::int cloak_no_model_yes,
            ROUND(AVG(model_score) FILTER (WHERE label='sale')::numeric, 3) avg_score_sale,
            ROUND(AVG(model_score) FILTER (WHERE label='bot')::numeric, 3) avg_score_bot
        FROM cloak_ml_samples WHERE ts > now() - ($1 || ' days')::interval
    `, [days]);
    return r.rows[0] || {};
}

module.exports = { observe, flush, labelSales, start, shadowStats, score, buildFeatures };
