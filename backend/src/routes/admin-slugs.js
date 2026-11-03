'use strict';
const express = require('express');
const router = express.Router();
const pool = require('../database');
const { authenticateToken } = require('../middleware');
const crypto = require('crypto');

const TABLE = 'funnel_slugs';

const PREFIX_MAP = {
    'instagram:en': '/instagram/u/',
    'instagram:es': '/instagram/ue/',
    'whatsapp:en':  '/whatsapp/u/',
    'whatsapp:es':  '/whatsapp/ue/',
};

const FUNNEL_LABEL = { instagram: '📸 Insta', whatsapp: '📱 Zap' };
const LANG_FLAG = { en: '🇺🇸', es: '🇪🇸', pt: '🇧🇷', fr: '🇫🇷', it: '🇮🇹', de: '🇩🇪' };

function requireSlugOrAdmin(req, res, next) {
    if (req.user && (req.user.role === 'admin' || req.user.role === 'slug_manager')) return next();
    return res.status(403).json({ error: 'Acesso negado' });
}

function genCode() { return crypto.randomBytes(4).toString('hex'); }

const SLUG_SHORT = {
    'instagram:en': 'S.GRAM.EN',
    'instagram:es': 'S.GRAM.ES',
    'whatsapp:en': 'S.ZAP.EN',
    'whatsapp:es': 'S.ZAP.ES',
};

function slugCampaignLabel(id, gestor, funnel, language) {
    const brt = new Date(Date.now() - 3 * 3600 * 1000);
    const dd = String(brt.getUTCDate()).padStart(2, '0');
    const mm = String(brt.getUTCMonth() + 1).padStart(2, '0');
    const hh = String(brt.getUTCHours()).padStart(2, '0');
    const mi = String(brt.getUTCMinutes()).padStart(2, '0');
    const short = SLUG_SHORT[`${funnel}:${language}`] || `${funnel}.${language}`.toUpperCase();
    // SEM '#' no id: o '#' no nome da campanha vira fragmento de URL quando o Meta
    // expande {{campaign.name}} cru, cortando o utm_campaign no '#' e levando junto
    // o |{{campaign.id}}} que a UTMify usa pra casar → "UTMs inválidas". '[id]' puro
    // não corta. Marcador 'CP' (ex.: [CP92]); leitores aceitam [CPid], [id] e [#id].
    return `[${dd}/${mm} ${hh}:${mi}] - [${gestor || '?'}] - [CP${id}] - [${short}]`;
}

function fullUrl(domain, funnel, lang, code) {
    const prefix = PREFIX_MAP[`${funnel}:${lang}`];
    return prefix ? `https://${domain}${prefix}${code}/` : null;
}

// ─────────────────────── ENTRY WORKER (domínio-isca) ───────────────────────
// Config da camada de isca do Cloudflare (Worker zapspy-entry). O painel usa
// isto pra montar as URLs de anúncio prontas. O `cid` arma o cloaker na borda;
// o `ew` (handshake com o nosso cloaker) fica SÓ no Worker, nunca no anúncio.
const ENTRY_WORKER = {
    // Domínios-isca ativos no Worker (o que vai no anúncio). Ao registrar mais,
    // adicione aqui E no wrangler.toml (routes) do Worker.
    iscaDomains: String(process.env.ENTRY_ISCA_DOMAINS || 'honesthearth.com')
        .split(',').map((s) => s.trim()).filter(Boolean),
    // Token público que vai no parâmetro ?cid= do anúncio (arma o cloaker).
    cid: (process.env.ENTRY_WORKER_CID || 'ece1874fed66').trim(),
    // Gestores: a lista viva está em entry_gestores. Este array só semeia
    // a tabela na primeira vez, para MAGNUN, GABRIEL e PABLO não sumirem.
    gestors: gestoresEnv(),
    // Funis disponíveis (hash do path → funil/idioma). Espelha ROUTES do Worker.
    funnels: [
        { hash: 'gd_en', funnel: 'instagram', language: 'en', label: '📸 Instagram · EN', shortLabel: 'S.GRAM.EN', offer: 'https://zapstalker.com/instagram/en/' },
        { hash: 'gd_es', funnel: 'instagram', language: 'es', label: '📸 Instagram · ES', shortLabel: 'S.GRAM.ES', offer: 'https://zapstalker.com/instagram/es/' },
        { hash: 'gd_fr', funnel: 'instagram', language: 'fr', label: '📸 Instagram · FR', shortLabel: 'S.GRAM.FR', offer: 'https://zapstalker.com/instagram/fr/' },
        { hash: 'gd_it', funnel: 'instagram', language: 'it', label: '📸 Instagram · IT', shortLabel: 'S.GRAM.IT', offer: 'https://zapstalker.com/instagram/it/' },
        { hash: 'gd_pt', funnel: 'instagram', language: 'pt', label: '📸 Instagram · PT', shortLabel: 'S.GRAM.PT', offer: 'https://zapstalker.com/instagram/pt/' },
        { hash: 'gd_de', funnel: 'instagram', language: 'de', label: '📸 Instagram · DE', shortLabel: 'S.GRAM.DE', offer: 'https://zapstalker.com/instagram/de/' },
        { hash: 'zap_en', funnel: 'whatsapp', language: 'en', label: '📱 WhatsApp · EN', shortLabel: 'S.ZAP.EN', offer: 'https://zapstalker.com/whatsapp/en/' },
        { hash: 'zap_es', funnel: 'whatsapp', language: 'es', label: '📱 WhatsApp · ES', shortLabel: 'S.ZAP.ES', offer: 'https://zapstalker.com/whatsapp/es/' },
        { hash: 'zap_fr', funnel: 'whatsapp', language: 'fr', label: '📱 WhatsApp · FR', shortLabel: 'S.ZAP.FR', offer: 'https://zapstalker.com/whatsapp/fr/' },
        { hash: 'zap_it', funnel: 'whatsapp', language: 'it', label: '📱 WhatsApp · IT', shortLabel: 'S.ZAP.IT', offer: 'https://zapstalker.com/whatsapp/it/' },
        { hash: 'zap_pt', funnel: 'whatsapp', language: 'pt', label: '📱 WhatsApp · PT', shortLabel: 'S.ZAP.PT', offer: 'https://zapstalker.com/whatsapp/pt/' },
        { hash: 'zap_de', funnel: 'whatsapp', language: 'de', label: '📱 WhatsApp · DE', shortLabel: 'S.ZAP.DE', offer: 'https://zapstalker.com/whatsapp/de/' },
    ],
    // Parâmetros de URL do Meta Ads. UTMs primeiro (UTMify lê na ordem),
    // atk do cloaking upsell, e o cid por ÚLTIMO (não interfere nos UTMs).
    utmTemplate: 'utm_source=FB&utm_campaign={{campaign.name}}|{{campaign.id}}&utm_medium={{adset.name}}|{{adset.id}}&utm_content={{ad.name}}|{{ad.id}}&utm_term={{placement}}&atk=zsk_9f3a1c',
};

const GESTORES = 'entry_gestores';
let _gestoresProntos = null;

function gestoresEnv() {
    return String(process.env.ENTRY_GESTORS || 'MAGNUN,GABRIEL,PABLO')
        .split(',').map((s) => nomeGestor(s)).filter(Boolean);
}

function nomeGestor(bruto) {
    const nome = String(bruto || '').trim().replace(/\s+/g, ' ').toUpperCase();
    if (!nome || nome.length > 24) return '';
    if (!/^[A-ZÀ-Ý][A-ZÀ-Ý .'-]*$/.test(nome)) return '';
    return nome;
}

function garanteGestores() {
    if (_gestoresProntos) return _gestoresProntos;
    _gestoresProntos = (async () => {
        await pool.query(`CREATE TABLE IF NOT EXISTS ${GESTORES} (
            nome TEXT PRIMARY KEY,
            criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )`);
        const n = await pool.query(`SELECT COUNT(*)::int AS n FROM ${GESTORES}`);
        if (n.rows[0].n > 0) return;
        for (const nome of gestoresEnv()) {
            await pool.query(
                `INSERT INTO ${GESTORES} (nome) VALUES ($1) ON CONFLICT (nome) DO NOTHING`,
                [nome]
            );
        }
    })().catch((e) => { _gestoresProntos = null; throw e; });
    return _gestoresProntos;
}

async function listaGestores() {
    await garanteGestores();
    const { rows } = await pool.query(`SELECT nome FROM ${GESTORES} ORDER BY criado_em, nome`);
    return rows.map((r) => r.nome);
}

async function incluiGestor(bruto) {
    const nome = nomeGestor(bruto);
    if (!nome) return { ok: false, error: 'Use um nome curto, só letras. Exemplo: ANA.' };
    await garanteGestores();
    await pool.query(
        `INSERT INTO ${GESTORES} (nome) VALUES ($1) ON CONFLICT (nome) DO NOTHING`,
        [nome]
    );
    return { ok: true, nome, gestors: await listaGestores() };
}

async function removeGestor(bruto) {
    const nome = nomeGestor(bruto);
    if (!nome) return { ok: false, error: 'Nome inválido.' };
    await garanteGestores();
    const atual = await listaGestores();
    if (!atual.includes(nome)) return { ok: false, error: 'Esse nome não está na lista.' };
    if (atual.length <= 1) return { ok: false, error: 'Deixa pelo menos uma pessoa no gerador.' };
    await pool.query(`DELETE FROM ${GESTORES} WHERE nome = $1`, [nome]);
    return { ok: true, nome, gestors: await listaGestores() };
}

const PRODUTOS = 'entry_produtos';
let _produtosProntos = null;

function produtoDe(body) {
    const bruto = body || {};
    const hash = String(bruto.hash || '').trim().toLowerCase();
    if (!/^[a-z][a-z0-9_]{1,39}$/.test(hash)) {
        return { ok: false, error: 'Caminho curto, só letras minúsculas e _. Exemplo: gd_en.' };
    }
    const label = String(bruto.label || '').trim().replace(/\s+/g, ' ').replace(/[<>]/g, '');
    if (!label || label.length > 48) {
        return { ok: false, error: 'Dê um nome curto pro menu. Exemplo: Instagram · EN.' };
    }
    let shortLabel = String(bruto.shortLabel || '').trim().toUpperCase().replace(/\s+/g, '');
    if (!shortLabel) shortLabel = hash.toUpperCase().replace(/_/g, '.');
    if (!/^[A-Z0-9.]{2,24}$/.test(shortLabel)) {
        return { ok: false, error: 'Sigla curta, só letras e ponto. Exemplo: S.GRAM.EN.' };
    }
    let funnel = String(bruto.funnel || '').trim().toLowerCase();
    if (!funnel) {
        if (hash.startsWith('zap')) funnel = 'whatsapp';
        else if (hash.startsWith('gd') || hash.startsWith('spy')) funnel = 'instagram';
        else funnel = (hash.split('_')[0] || 'instagram').slice(0, 20);
    }
    if (!/^[a-z]{2,20}$/.test(funnel)) {
        return { ok: false, error: 'Funil só com letras. Exemplo: instagram.' };
    }
    let language = String(bruto.language || '').trim().toLowerCase();
    if (!language) {
        const m = hash.match(/_([a-z]{2})$/);
        language = m ? m[1] : 'en';
    }
    if (!/^[a-z]{2}$/.test(language)) {
        return { ok: false, error: 'Idioma com 2 letras. Exemplo: en.' };
    }
    const offerBruto = String(bruto.offer || '').trim();
    if (!offerBruto) return { ok: false, error: 'Cole a URL da oferta. Exemplo: https://zapstalker.com/instagram/en/' };
    let offer = '';
    try {
        const u = new URL(offerBruto);
        if (u.protocol !== 'https:') throw new Error('protocolo');
        offer = u.toString();
    } catch {
        return { ok: false, error: 'A oferta precisa ser um link https.' };
    }
    if (offer.length > 300) return { ok: false, error: 'A URL da oferta está longa demais.' };
    return { ok: true, produto: { hash, funnel, language, label, shortLabel, offer } };
}

function linhaProduto(row) {
    return {
        hash: row.hash,
        funnel: row.funnel,
        language: row.language,
        label: row.label,
        shortLabel: row.short_label,
        offer: row.offer,
    };
}

function garanteProdutos() {
    if (_produtosProntos) return _produtosProntos;
    _produtosProntos = (async () => {
        await pool.query(`CREATE TABLE IF NOT EXISTS ${PRODUTOS} (
            hash TEXT PRIMARY KEY,
            funnel TEXT NOT NULL,
            language TEXT NOT NULL,
            label TEXT NOT NULL,
            short_label TEXT NOT NULL,
            offer TEXT NOT NULL,
            ordem INTEGER NOT NULL DEFAULT 0,
            criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )`);
        const n = await pool.query(`SELECT COUNT(*)::int AS n FROM ${PRODUTOS}`);
        if (n.rows[0].n > 0) return;
        let ordem = 0;
        for (const f of ENTRY_WORKER.funnels) {
            ordem += 1;
            await pool.query(
                `INSERT INTO ${PRODUTOS} (hash, funnel, language, label, short_label, offer, ordem)
                 VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (hash) DO NOTHING`,
                [f.hash, f.funnel, f.language, f.label, f.shortLabel, f.offer, ordem]
            );
        }
    })().catch((e) => { _produtosProntos = null; throw e; });
    return _produtosProntos;
}

async function listaProdutos() {
    await garanteProdutos();
    const { rows } = await pool.query(`SELECT hash, funnel, language, label, short_label, offer FROM ${PRODUTOS} ORDER BY ordem, hash`);
    return rows.map(linhaProduto);
}

async function produtoPorHash(hash) {
    const lista = await listaProdutos();
    return lista.find((f) => f.hash === hash) || null;
}

async function incluiProduto(body) {
    const parsed = produtoDe(body);
    if (!parsed.ok) return parsed;
    const p = parsed.produto;
    await garanteProdutos();
    const r = await pool.query(
        `INSERT INTO ${PRODUTOS} (hash, funnel, language, label, short_label, offer, ordem)
         SELECT $1,$2,$3,$4,$5,$6, COALESCE(MAX(ordem),0)+1 FROM ${PRODUTOS}
         ON CONFLICT (hash) DO NOTHING`,
        [p.hash, p.funnel, p.language, p.label, p.shortLabel, p.offer]
    );
    if (!r.rowCount) return { ok: false, error: 'Esse caminho já está na lista.' };
    return { ok: true, hash: p.hash, funnels: await listaProdutos() };
}

async function removeProduto(bruto) {
    const hash = String(bruto || '').trim().toLowerCase();
    if (!/^[a-z][a-z0-9_]{1,39}$/.test(hash)) return { ok: false, error: 'Caminho inválido.' };
    await garanteProdutos();
    const atual = await listaProdutos();
    if (!atual.some((f) => f.hash === hash)) return { ok: false, error: 'Esse produto não está na lista.' };
    if (atual.length <= 1) return { ok: false, error: 'Deixa pelo menos um produto no gerador.' };
    await pool.query(`DELETE FROM ${PRODUTOS} WHERE hash = $1`, [hash]);
    return { ok: true, hash, funnels: await listaProdutos() };
}

// GET /api/admin/slugs/entry-config — config pro gerador de URL do painel
router.get('/api/admin/slugs/entry-config', authenticateToken, requireSlugOrAdmin, async (_req, res) => {
    try {
        const [gestors, funnels] = await Promise.all([listaGestores(), listaProdutos()]);
        res.json({ ...ENTRY_WORKER, gestors, funnels });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// POST /api/admin/slugs/gestores — inclui um nome no gerador
router.post('/api/admin/slugs/gestores', authenticateToken, requireSlugOrAdmin, express.json(), async (req, res) => {
    try {
        const out = await incluiGestor(req.body && req.body.nome);
        if (!out.ok) return res.status(400).json(out);
        res.json(out);
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// DELETE /api/admin/slugs/gestores — tira um nome do gerador
router.delete('/api/admin/slugs/gestores', authenticateToken, requireSlugOrAdmin, express.json(), async (req, res) => {
    try {
        const nome = (req.body && req.body.nome) || req.query.nome;
        const out = await removeGestor(nome);
        if (!out.ok) return res.status(400).json(out);
        res.json(out);
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// POST /api/admin/slugs/produtos — inclui um produto no primeiro select
router.post('/api/admin/slugs/produtos', authenticateToken, requireSlugOrAdmin, express.json(), async (req, res) => {
    try {
        const out = await incluiProduto(req.body);
        if (!out.ok) return res.status(400).json(out);
        res.json(out);
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// DELETE /api/admin/slugs/produtos — tira um produto do gerador
router.delete('/api/admin/slugs/produtos', authenticateToken, requireSlugOrAdmin, express.json(), async (req, res) => {
    try {
        const hash = (req.body && req.body.hash) || req.query.hash;
        const out = await removeProduto(hash);
        if (!out.ok) return res.status(400).json(out);
        res.json(out);
    } catch (e) { res.status(500).json({ error: e.message }); }
});
router.post('/api/slug-auth', express.json(), async (req, res) => {
    try {
        const { password } = req.body || {};
        const correctPw = (process.env.SLUG_PANEL_PASSWORD || '').trim();
        if (!correctPw) return res.status(500).json({ error: 'SLUG_PANEL_PASSWORD não configurada' });
        if (!password || password !== correctPw) return res.status(401).json({ error: 'Senha incorreta' });
        const jwt = require('jsonwebtoken');
        const secret = process.env.JWT_SECRET;
        if (!secret) return res.status(500).json({ error: 'JWT_SECRET não configurada' });
        const token = jwt.sign({ id: -1, role: 'slug_manager', email: 'gestor' }, secret, { expiresIn: '8h' });
        res.json({ success: true, token });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

async function ensureTable() {
    await pool.query(`
        CREATE TABLE IF NOT EXISTS ${TABLE} (
            id SERIAL PRIMARY KEY,
            code VARCHAR(50) NOT NULL,
            funnel VARCHAR(20) NOT NULL DEFAULT 'instagram',
            language VARCHAR(5) NOT NULL DEFAULT 'en',
            domain VARCHAR(100) NOT NULL DEFAULT 'zapstalker.com',
            status VARCHAR(20) NOT NULL DEFAULT 'reserve',
            campaign VARCHAR(200),
            created_at TIMESTAMPTZ DEFAULT NOW(),
            burned_at TIMESTAMPTZ,
            last_check_ok BOOLEAN,
            last_check_at TIMESTAMPTZ,
            last_check_detail TEXT,
            notes TEXT,
            UNIQUE(domain, funnel, language, code)
        );
    `);
    // Migrações incrementais
    const addCol = async (col, type, def) => {
        await pool.query(`ALTER TABLE ${TABLE} ADD COLUMN IF NOT EXISTS ${col} ${type} ${def || ''}`).catch(() => {});
    };
    await addCol('campaign', 'VARCHAR(200)', '');
    await addCol('last_check_ok', 'BOOLEAN', '');
    await addCol('last_check_at', 'TIMESTAMPTZ', '');
    await addCol('last_check_detail', 'TEXT', '');
    // Migrar status antigo 'active' → 'reserve'
    await pool.query(`UPDATE ${TABLE} SET status='reserve' WHERE status='active'`).catch(() => {});
}

// GET /api/admin/slugs?filter=instagram:en
router.get('/api/admin/slugs', authenticateToken, requireSlugOrAdmin, async (_req, res) => {
    try {
        await ensureTable();
        const r = await pool.query(`SELECT * FROM ${TABLE} ORDER BY
            CASE status WHEN 'in_use' THEN 0 WHEN 'reserve' THEN 1 WHEN 'burned' THEN 2 END,
            created_at DESC`);
        const slugs = r.rows.map(s => ({
            ...s,
            full_url: fullUrl(s.domain, s.funnel, s.language, s.code),
            funnel_label: FUNNEL_LABEL[s.funnel] || s.funnel,
            lang_flag: LANG_FLAG[s.language] || s.language,
        }));

        // Slugs fixas
        const fixed = [
            { code: 'en', funnel: 'instagram', language: 'en', domain: 'zapstalker.com', status: 'burned', campaign: 'Bloqueada Meta #1404102', fixed: true },
            { code: 'us', funnel: 'instagram', language: 'en', domain: 'zapstalker.com', status: 'in_use', campaign: 'Substituta EN', fixed: true },
            { code: 'es', funnel: 'instagram', language: 'es', domain: 'zapstalker.com', status: 'in_use', campaign: 'Original ES', fixed: true },
            { code: 'en', funnel: 'whatsapp', language: 'en', domain: 'zapstalker.com', status: 'in_use', campaign: 'Original EN', fixed: true },
            { code: 'es', funnel: 'whatsapp', language: 'es', domain: 'zapstalker.com', status: 'in_use', campaign: 'Original ES', fixed: true },
        ];
        fixed.forEach(f => {
            f.full_url = `https://${f.domain}/${f.funnel}/${f.code}/`;
            f.id = `fixed_${f.funnel}_${f.code}`;
            f.funnel_label = FUNNEL_LABEL[f.funnel] || f.funnel;
            f.lang_flag = LANG_FLAG[f.language] || f.language;
            f.created_at = null;
        });

        const all = [...fixed, ...slugs];
        // Contadores
        const counts = {
            total: all.length,
            in_use: all.filter(s => s.status === 'in_use').length,
            reserve: all.filter(s => s.status === 'reserve').length,
            burned: all.filter(s => s.status === 'burned').length,
            instagram: all.filter(s => s.funnel === 'instagram').length,
            whatsapp: all.filter(s => s.funnel === 'whatsapp').length,
        };

        res.json({ slugs: all, counts });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// POST /api/admin/slugs — gera nova
router.post('/api/admin/slugs', authenticateToken, requireSlugOrAdmin, express.json(), async (req, res) => {
    try {
        await ensureTable();
        const { funnel = 'instagram', language = 'en', domain = 'zapstalker.com', campaign = '', gestor = '' } = req.body || {};
        const key = `${funnel}:${language}`;
        if (!PREFIX_MAP[key]) return res.status(400).json({ error: `Combinação ${key} sem rota configurada` });
        const code = genCode();
        const auto = !campaign;
        const status = 'in_use';
        const ins = await pool.query(
            `INSERT INTO ${TABLE} (code, funnel, language, domain, campaign, status) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
            [code, funnel, language, domain, campaign || '_pending_', status]
        );
        const id = ins.rows[0].id;
        const label = auto ? slugCampaignLabel(id, gestor, funnel, language) : campaign;
        await pool.query(`UPDATE ${TABLE} SET campaign=$1 WHERE id=$2`, [label, id]);
        res.json({ success: true, id, code, campaign: label, full_url: fullUrl(domain, funnel, language, code), funnel, language });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// PATCH /api/admin/slugs/:id — atualiza status/campaign/notes
router.patch('/api/admin/slugs/:id', authenticateToken, requireSlugOrAdmin, express.json(), async (req, res) => {
    try {
        const { status, campaign, notes } = req.body || {};
        const sets = []; const vals = []; let i = 1;
        if (status === 'burned') { sets.push(`status='burned'`, `burned_at=NOW()`); }
        if (status === 'in_use') { sets.push(`status='in_use'`, `burned_at=NULL`); }
        if (status === 'reserve') { sets.push(`status='reserve'`, `burned_at=NULL`); }
        if (campaign !== undefined) { sets.push(`campaign=$${i++}`); vals.push(campaign); }
        if (notes !== undefined) { sets.push(`notes=$${i++}`); vals.push(notes); }
        if (!sets.length) return res.status(400).json({ error: 'nada a atualizar' });
        vals.push(parseInt(req.params.id));
        await pool.query(`UPDATE ${TABLE} SET ${sets.join(',')} WHERE id=$${i}`, vals);
        res.json({ success: true });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// DELETE /api/admin/slugs/:id
router.delete('/api/admin/slugs/:id', authenticateToken, requireSlugOrAdmin, async (req, res) => {
    try {
        await pool.query(`DELETE FROM ${TABLE} WHERE id=$1`, [parseInt(req.params.id)]);
        res.json({ success: true });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// POST /api/admin/slugs/batch — gera N slugs
router.post('/api/admin/slugs/batch', authenticateToken, requireSlugOrAdmin, express.json(), async (req, res) => {
    try {
        await ensureTable();
        const { funnel = 'instagram', language = 'en', domain = 'zapstalker.com', count = 5, campaign = '', gestor = '' } = req.body || {};
        const key = `${funnel}:${language}`;
        if (!PREFIX_MAP[key]) return res.status(400).json({ error: `Combinação ${key} sem rota` });
        const n = Math.min(Math.max(parseInt(count) || 5, 1), 50);
        const created = [];
        for (let j = 0; j < n; j++) {
            const code = genCode();
            const ins = await pool.query(
                `INSERT INTO ${TABLE} (code, funnel, language, domain, campaign, status) VALUES ($1,$2,$3,$4,$5,'in_use') RETURNING id`,
                [code, funnel, language, domain, '_pending_']
            );
            const id = ins.rows[0].id;
            const label = campaign || slugCampaignLabel(id, gestor, funnel, language);
            await pool.query(`UPDATE ${TABLE} SET campaign=$1 WHERE id=$2`, [label, id]);
            created.push({ id, code, campaign: label, full_url: fullUrl(domain, funnel, language, code) });
        }
        res.json({ success: true, created });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// GET /api/admin/slugs/export — CSV das ativas
router.get('/api/admin/slugs/export', authenticateToken, requireSlugOrAdmin, async (_req, res) => {
    try {
        await ensureTable();
        const r = await pool.query(`SELECT * FROM ${TABLE} WHERE status IN ('reserve','in_use') ORDER BY funnel, language, created_at`);
        const rows = r.rows.map(s => ({
            url: fullUrl(s.domain, s.funnel, s.language, s.code) || '',
            funil: s.funnel, idioma: s.language, codigo: s.code, status: s.status,
            campanha: s.campaign || '', criada: s.created_at ? new Date(s.created_at).toISOString().slice(0, 10) : '',
        }));
        const header = 'URL,Funil,Idioma,Código,Status,Campanha,Criada';
        const csv = [header, ...rows.map(r => `${r.url},${r.funil},${r.idioma},${r.codigo},${r.status},"${r.campanha}",${r.criada}`)].join('\n');
        res.set('Content-Type', 'text/csv');
        res.set('Content-Disposition', 'attachment; filename=slugs-contingencia.csv');
        res.send(csv);
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// Health check helpers
const UA_META = 'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)';
const UA_REAL = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148';

async function runCheck(url, slug) {
    const checks = {};
    const isWhatsapp = slug.includes('/whatsapp');

    try {
        const r = await fetch(url, { headers: { 'User-Agent': UA_META }, redirect: 'follow' });
        const body = await r.text();
        checks.cloaker = body.toLowerCase().includes('cybershield') || body.toLowerCase().includes('familyguard');
        checks.cloaker_title = (body.match(/<title>([^<]*)/i) || [])[1] || '?';
    } catch (e) { checks.cloaker = false; checks.cloaker_error = e.message; }

    try {
        const r = await fetch(url + '?fbclid=healthcheck&utm_source=FB', {
            headers: { 'User-Agent': UA_REAL, 'Accept': 'text/html', 'Accept-Language': 'en-US',
                'sec-ch-ua': '"Chromium";v="124"', 'sec-fetch-mode': 'navigate',
                'X-Forwarded-For': '73.162.100.50' }, redirect: 'follow'
        });
        const body = await r.text();
        const title = (body.match(/<title>([^<]*)/i) || [])[1] || '';
        checks.offer = /gram detect|gram esp|whats spy/i.test(title);
        checks.offer_title = title;

        if (isWhatsapp) {
            const pixelMatch = body.match(/fbq\(['"]init['"],\s*['"](\d{15,16})['"]/);
            checks.pixel_id = pixelMatch ? pixelMatch[1] : '?';
            checks.pixel_ok = String(checks.pixel_id).includes('1419');
            checks.checkout_ok = /GGC[39]|GRUP|GS01/.test(body);
            checks.checkout_code = checks.checkout_ok ? '2027 ✓' : '?';
        }
    } catch (e) { checks.offer = false; checks.offer_error = e.message; }

    if (!isWhatsapp) {
        try {
            const parsed = new URL(url);
            const r = await fetch(`https://${parsed.hostname}/api/insta/config`, { headers: { 'Referer': url } });
            const cfg = await r.json();
            const isES = slug.includes('/ue/') || slug.includes('/es');
            const lang = isES ? 'es' : 'en';
            checks.pixel_id = cfg['pixel_id_' + lang] || cfg['pixel_id_en'] || '?';
            checks.pixel_ok = String(checks.pixel_id).includes('1419');
            const co = cfg['checkout_url_' + lang + '_basic'] || cfg['checkout_url_en_basic'] || '';
            checks.checkout_code = co.split('/').pop().split('?')[0];
            checks.checkout_ok = /GGB[89]|GRTU|GRU0/.test(checks.checkout_code);
        } catch (e) { checks.config_error = e.message; }
    }

    checks.all_ok = !!(checks.cloaker && checks.offer && checks.pixel_ok && checks.checkout_ok);
    return checks;
}

// GET /api/admin/slugs/check?url=&id= — health check + persiste
router.get('/api/admin/slugs/check', authenticateToken, requireSlugOrAdmin, async (req, res) => {
    try {
        const url = String(req.query.url || '').trim();
        if (!url) return res.status(400).json({ error: 'url obrigatória' });
        const checks = await runCheck(url, new URL(url).pathname);

        // Persiste resultado (se id numérico)
        const id = parseInt(req.query.id);
        if (id > 0) {
            await pool.query(`UPDATE ${TABLE} SET last_check_ok=$1, last_check_at=NOW(), last_check_detail=$2 WHERE id=$3`,
                [checks.all_ok, JSON.stringify(checks), id]).catch(() => {});
        }
        res.json(checks);
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// POST /api/admin/slugs/check-all — verifica todas as ativas + persiste
router.post('/api/admin/slugs/check-all', authenticateToken, requireSlugOrAdmin, async (_req, res) => {
    try {
        await ensureTable();
        const r = await pool.query(`SELECT id, code, funnel, language, domain FROM ${TABLE} WHERE status IN ('reserve','in_use')`);
        const results = [];
        for (const s of r.rows) {
            const url = fullUrl(s.domain, s.funnel, s.language, s.code);
            if (!url) continue;
            try {
                const checks = await runCheck(url, `/${s.funnel}/${s.language}`);
                await pool.query(`UPDATE ${TABLE} SET last_check_ok=$1, last_check_at=NOW(), last_check_detail=$2 WHERE id=$3`,
                    [checks.all_ok, JSON.stringify(checks), s.id]).catch(() => {});
                results.push({ id: s.id, code: s.code, language: s.language, url, ...checks });
            } catch (e) {
                results.push({ id: s.id, code: s.code, url, all_ok: false, error: e.message });
            }
        }
        res.json({ results });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// POST /api/admin/slugs/bulk-burn — queima múltiplas
router.post('/api/admin/slugs/bulk-burn', authenticateToken, requireSlugOrAdmin, express.json(), async (req, res) => {
    try {
        const { ids } = req.body || {};
        if (!Array.isArray(ids) || !ids.length) return res.status(400).json({ error: 'ids obrigatório' });
        const numIds = ids.map(i => parseInt(i)).filter(i => i > 0);
        if (!numIds.length) return res.status(400).json({ error: 'nenhum id válido' });
        await pool.query(`UPDATE ${TABLE} SET status='burned', burned_at=NOW() WHERE id = ANY($1)`, [numIds]);
        res.json({ success: true, burned: numIds.length });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ═══════════════════════ HIT TRACKING (ENTRY WORKER → BACKEND) ════════════════
// O Worker manda um beacon fire-and-forget pra cada clique. O backend incrementa
// contadores na entry_ad_urls. Sem auth (o Worker não tem JWT, e o overhead de
// autenticar cada hit é desnecessário — o endpoint só incrementa contadores).

// Tabelas auxiliares para dashboard e monitor
async function ensureDailyTable() {
    await pool.query(`
        CREATE TABLE IF NOT EXISTS entry_hits_daily (
            day DATE NOT NULL PRIMARY KEY,
            hits_total INTEGER DEFAULT 0,
            hits_human INTEGER DEFAULT 0,
            hits_bot INTEGER DEFAULT 0
        );
    `).catch(() => {});
    await pool.query(`ALTER TABLE entry_hits_daily ADD COLUMN IF NOT EXISTS hits_meta INTEGER DEFAULT 0`).catch(() => {});
    await pool.query(`ALTER TABLE entry_hits_daily ADD COLUMN IF NOT EXISTS by_reason JSONB DEFAULT '{}'::jsonb`).catch(() => {});
}

async function ensureCampaignDailyTable() {
    await pool.query(`
        CREATE TABLE IF NOT EXISTS entry_campaign_daily (
            campaign_id INTEGER NOT NULL,
            day DATE NOT NULL,
            hits_total INTEGER DEFAULT 0,
            hits_human INTEGER DEFAULT 0,
            hits_bot INTEGER DEFAULT 0,
            hits_meta INTEGER DEFAULT 0,
            PRIMARY KEY (campaign_id, day)
        );
    `).catch(() => {});
}

async function ensureMonitorTable() {
    await pool.query(`
        CREATE TABLE IF NOT EXISTS entry_monitor_runs (
            id SERIAL PRIMARY KEY,
            ran_at TIMESTAMPTZ DEFAULT NOW(),
            total_checked INTEGER DEFAULT 0,
            healthy INTEGER DEFAULT 0,
            failed INTEGER DEFAULT 0,
            details JSONB,
            trigger VARCHAR(20) DEFAULT 'auto'
        );
    `).catch(() => {});
}

// ═══════════════════════ LIVE FEED (SSE) ═════════════════════════════════════
// Clientes conectam via GET /api/admin/entry-urls/live (SSE). Cada hit do Worker
// é broadcast em tempo real. Sem polling, sem WebSocket — SSE puro.
const liveClients = new Set();

router.get('/api/admin/entry-urls/live', (req, res, next) => {
    if (req.query.token && !req.headers.authorization) {
        req.headers.authorization = 'Bearer ' + req.query.token;
    }
    next();
}, authenticateToken, requireSlugOrAdmin, (req, res) => {
    res.writeHead(200, {
        'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache',
        'Connection': 'keep-alive', 'X-Accel-Buffering': 'no',
    });
    res.write('data: {"type":"connected"}\n\n');
    liveClients.add(res);
    // Heartbeat a cada 15s pra manter a conexão viva no Render
    const hb = setInterval(() => {
        try { res.write(': heartbeat\n\n'); } catch (_) { clearInterval(hb); liveClients.delete(res); }
    }, 15000);
    req.on('close', () => { clearInterval(hb); liveClients.delete(res); });
});

function broadcastHit(data) {
    const msg = `data: ${JSON.stringify(data)}\n\n`;
    for (const c of liveClients) { try { c.write(msg); } catch (_) { liveClients.delete(c); } }
}

let entrySchemaReady = null;
router.post('/api/entry-hit', express.json(), async (req, res) => {
    try {
        if (!entrySchemaReady) entrySchemaReady = ensureEntryTable().catch(() => { entrySchemaReady = null; });
        await entrySchemaReady;
        const { path: hitPath, dest, reason, meta, hash, country } = req.body || {};
        if (!hitPath) return res.status(400).json({ ok: false });

        const segments = String(hitPath).replace(/^\/+|\/+$/g, '').split('/');
        const code = segments[1] || '';
        if (!code) return res.json({ ok: true, matched: false });

        const isHuman = dest === 'offer';
        const humanInc = isHuman ? 1 : 0;
        const botInc = isHuman ? 0 : 1;
        const metaInc = !isHuman && meta === true ? 1 : 0;
        const reasonKey = metaInc ? 'meta_robot' : String(reason || 'unknown').replace(/[^a-z_]/gi, '').slice(0, 30) || 'unknown';

        const result = await pool.query(`
            UPDATE entry_ad_urls SET
                hits_total = COALESCE(hits_total, 0) + 1,
                hits_human = COALESCE(hits_human, 0) + $2,
                hits_bot = COALESCE(hits_bot, 0) + $3,
                hits_meta = COALESCE(hits_meta, 0) + $4,
                by_reason = jsonb_set(COALESCE(by_reason, '{}'::jsonb), ARRAY[$5::text],
                    to_jsonb(COALESCE((by_reason->>$5)::int, 0) + 1)),
                last_hit_at = NOW()
            WHERE full_url LIKE $1 AND status = 'active'
                RETURNING id
        `, [`%/${code}/%`, humanInc, botInc, metaInc, reasonKey]);

        // Tracking por-campanha-por-dia (pro filtro de período da visão unificada)
        try {
            const cid = result.rows[0]?.id;
            if (cid) {
                await ensureCampaignDailyTable();
                await pool.query(`
                    INSERT INTO entry_campaign_daily (campaign_id, day, hits_total, hits_human, hits_bot, hits_meta)
                    VALUES ($1, CURRENT_DATE, 1, $2, $3, $4)
                    ON CONFLICT (campaign_id, day) DO UPDATE SET
                        hits_total = entry_campaign_daily.hits_total + 1,
                        hits_human = entry_campaign_daily.hits_human + $2,
                        hits_bot = entry_campaign_daily.hits_bot + $3,
                        hits_meta = entry_campaign_daily.hits_meta + $4
                `, [cid, humanInc, botInc, metaInc]);
            }
        } catch (_) {}

        // Tracking diário agregado (pro dashboard/sparkline)
        try {
            await ensureDailyTable();
            await pool.query(`
                INSERT INTO entry_hits_daily (day, hits_total, hits_human, hits_bot, hits_meta, by_reason)
                VALUES (CURRENT_DATE, 1, $1, $2, $3, jsonb_build_object($4::text, 1))
                ON CONFLICT (day) DO UPDATE SET
                    hits_total = entry_hits_daily.hits_total + 1,
                    hits_human = entry_hits_daily.hits_human + $1,
                    hits_bot = entry_hits_daily.hits_bot + $2,
                    hits_meta = COALESCE(entry_hits_daily.hits_meta, 0) + $3,
                    by_reason = jsonb_set(COALESCE(entry_hits_daily.by_reason, '{}'::jsonb), ARRAY[$4::text],
                        to_jsonb(COALESCE((entry_hits_daily.by_reason->>$4)::int, 0) + 1))
            `, [humanInc, botInc, metaInc, reasonKey]);
        } catch (_) {}

        // Broadcast pro live feed (SSE)
        broadcastHit({
            type: 'hit', ts: new Date().toISOString(), code,
            dest, reason: reasonKey, meta: !!metaInc, country: country || '?',
            hash: hash || '', matched: result.rowCount > 0,
            campaign_id: result.rows[0]?.id || null,
        });

        res.json({ ok: true, matched: result.rowCount > 0 });
    } catch (e) {
        res.json({ ok: false });
    }
});

// ═══════════════════════ URLs DE ANÚNCIO (ENTRY WORKER) ═══════════════════════
// Rastreia as URLs de isca geradas pelo painel: salvar, marcar queimada, testar.
const ETABLE = 'entry_ad_urls';

async function ensureEntryTable() {
    await pool.query(`
        CREATE TABLE IF NOT EXISTS ${ETABLE} (
            id SERIAL PRIMARY KEY,
            domain VARCHAR(120) NOT NULL,
            hash VARCHAR(40) NOT NULL,
            funnel VARCHAR(20),
            language VARCHAR(5),
            campaign VARCHAR(200),
            full_url TEXT NOT NULL,
            status VARCHAR(20) NOT NULL DEFAULT 'active',
            created_at TIMESTAMPTZ DEFAULT NOW(),
            burned_at TIMESTAMPTZ,
            last_check_ok BOOLEAN,
            last_check_at TIMESTAMPTZ,
            last_check_detail TEXT,
            notes TEXT
        );
    `);
    // Migrações incrementais (hit tracking)
    const addCol = async (col, type) => {
        await pool.query(`ALTER TABLE ${ETABLE} ADD COLUMN IF NOT EXISTS ${col} ${type}`).catch(() => {});
    };
    await addCol('hits_total', 'INTEGER DEFAULT 0');
    await addCol('hits_human', 'INTEGER DEFAULT 0');
    await addCol('hits_bot', 'INTEGER DEFAULT 0');
    await addCol('last_hit_at', 'TIMESTAMPTZ');
    await addCol('hits_meta', 'INTEGER DEFAULT 0');
    await addCol('by_reason', "JSONB DEFAULT '{}'::jsonb");
}

// POST /api/admin/entry-urls — salva uma URL de anúncio gerada
router.post('/api/admin/entry-urls', authenticateToken, requireSlugOrAdmin, express.json(), async (req, res) => {
    try {
        await ensureEntryTable();
        const { domain, hash, funnel = '', language = '', campaign = '', full_url, gestor = '' } = req.body || {};
        if (!domain || !hash || !full_url) return res.status(400).json({ error: 'domain, hash e full_url obrigatórios' });

        // Insere com campaign temporário, pega o ID, gera o label definitivo
        const r = await pool.query(
            `INSERT INTO ${ETABLE} (domain, hash, funnel, language, campaign, full_url, status)
             VALUES ($1,$2,$3,$4,$5,$6,'active') RETURNING id`,
            [domain, hash, funnel, language, campaign || '_pending_', full_url]
        );
        const id = r.rows[0].id;

        // Gera label padronizado: [DD/MM HH:MM] - [GESTOR] - [#ID] - [FUNIL]
        // Data/hora no fuso de Brasília (-3), pra bater com a coluna "Criada".
        const brt = new Date(Date.now() - 3 * 3600 * 1000);
        const dd = String(brt.getUTCDate()).padStart(2, '0');
        const mm = String(brt.getUTCMonth() + 1).padStart(2, '0');
        const hh = String(brt.getUTCHours()).padStart(2, '0');
        const mi = String(brt.getUTCMinutes()).padStart(2, '0');
        const fnEntry = await produtoPorHash(hash);
        const shortLabel = fnEntry ? fnEntry.shortLabel : hash;
        // Marcador 'CP' no id (ver slugCampaignLabel): o '#' cortava o utm_campaign na URL.
        const label = `[${dd}/${mm} ${hh}:${mi}] - [${gestor || '?'}] - [CP${id}] - [${shortLabel}]`;

        await pool.query(`UPDATE ${ETABLE} SET campaign=$1 WHERE id=$2`, [label, id]);

        res.json({ success: true, id, campaign: label });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// GET /api/admin/entry-urls — lista
router.get('/api/admin/entry-urls', authenticateToken, requireSlugOrAdmin, async (_req, res) => {
    try {
        await ensureEntryTable();
        const r = await pool.query(`SELECT * FROM ${ETABLE} ORDER BY
            CASE status WHEN 'active' THEN 0 ELSE 1 END, created_at DESC`);
        const counts = {
            total: r.rows.length,
            active: r.rows.filter(x => x.status === 'active').length,
            burned: r.rows.filter(x => x.status === 'burned').length,
        };
        res.json({ urls: r.rows, counts });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// PATCH /api/admin/entry-urls/:id — status/notes/campaign
router.patch('/api/admin/entry-urls/:id', authenticateToken, requireSlugOrAdmin, express.json(), async (req, res) => {
    try {
        const { status, notes, campaign } = req.body || {};
        const sets = []; const vals = []; let i = 1;
        if (status === 'burned') sets.push(`status='burned'`, `burned_at=NOW()`);
        if (status === 'active') sets.push(`status='active'`, `burned_at=NULL`);
        if (campaign !== undefined) { sets.push(`campaign=$${i++}`); vals.push(campaign); }
        if (notes !== undefined) { sets.push(`notes=$${i++}`); vals.push(notes); }
        if (!sets.length) return res.status(400).json({ error: 'nada a atualizar' });
        vals.push(parseInt(req.params.id));
        await pool.query(`UPDATE ${ETABLE} SET ${sets.join(',')} WHERE id=$${i}`, vals);
        res.json({ success: true });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// DELETE /api/admin/entry-urls/:id
router.delete('/api/admin/entry-urls/:id', authenticateToken, requireSlugOrAdmin, async (req, res) => {
    try {
        await pool.query(`DELETE FROM ${ETABLE} WHERE id=$1`, [parseInt(req.params.id)]);
        res.json({ success: true });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// GET /api/admin/entry-urls/check?url= — testa o roteamento da isca
// Confirma: humano+cid → oferta (não white) · bot → white. Persiste o resultado.
const EUA_HUMAN = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
const EUA_BOT = 'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)';

const WHITE_RE = /cybershield|familyguard|oakandtruth/i;

async function runEntryCheck(fullUrl) {
    const checks = { url: fullUrl };
    // Portão 1 — Bot → deve ir pra WHITE (confirma Worker vivo + detecção de bot)
    try {
        const r = await fetch(fullUrl, { headers: { 'User-Agent': EUA_BOT }, redirect: 'manual' });
        const loc = r.headers.get('location') || '';
        checks.bot_to = loc;
        checks.bot_ok = WHITE_RE.test(loc);
    } catch (e) { checks.bot_ok = false; checks.bot_err = e.message; }
    // Portão 2 — Sem cid → deve ir pra WHITE (confirma o gate do token)
    try {
        const noCid = fullUrl.replace(/([?&])cid=[^&]*/i, '$1').replace(/[?&]$/, '');
        const r = await fetch(noCid, { headers: { 'User-Agent': EUA_HUMAN }, redirect: 'manual' });
        const loc = r.headers.get('location') || '';
        checks.nocid_to = loc;
        checks.nocid_ok = WHITE_RE.test(loc);
    } catch (e) { checks.nocid_ok = false; }
    // Portão 3 — Worker roteia humano+cid pra OFERTA (não white). Do datacenter a
    // blindagem manda pra white (esperado), então só validamos que NÃO deu erro e
    // que o destino é white OU oferta — o roteamento em si está vivo.
    try {
        const r = await fetch(fullUrl, { headers: { 'User-Agent': EUA_HUMAN }, redirect: 'manual' });
        checks.human_to = r.headers.get('location') || '';
        checks.worker_alive = r.status >= 300 && r.status < 400;
    } catch (e) { checks.worker_alive = false; }
    // Portão 4 — A OFERTA realmente serve o funil? Usa o handshake ew (bypassa o
    // cloaker, funciona mesmo do datacenter). O ew seta cookie + redireciona pra
    // URL limpa, então precisamos carregar o cookie à mão (fetch do Node não tem
    // cookie jar). Descobre a oferta pelo hash.
    try {
        const hash = new URL(fullUrl).pathname.replace(/^\/+/, '').split('/')[0] || '';
        const fn = await produtoPorHash(hash);
        const ew = (process.env.ENTRY_WORKER_SECRET || '').trim();
        if (fn && fn.offer && ew) {
            const offerUrl = fn.offer + (fn.offer.includes('?') ? '&' : '?') + 'ew=' + encodeURIComponent(ew);
            const r1 = await fetch(offerUrl, { headers: { 'User-Agent': EUA_HUMAN }, redirect: 'manual' });
            let setCookie = '';
            try { setCookie = (r1.headers.getSetCookie && r1.headers.getSetCookie().join('; ')) || r1.headers.get('set-cookie') || ''; }
            catch { setCookie = r1.headers.get('set-cookie') || ''; }
            const loc = r1.headers.get('location') || '';
            const ewAccepted = /cloak_ew/.test(setCookie) && !WHITE_RE.test(loc);
            if (ewAccepted) {
                const cookie = (setCookie.match(/cloak_ew=[^;]+/) || [])[0] || ('cloak_ew=' + ew);
                const cleanUrl = loc.startsWith('http') ? loc : new URL(loc, fn.offer).toString();
                const r2 = await fetch(cleanUrl, { headers: { 'User-Agent': EUA_HUMAN, Cookie: cookie }, redirect: 'follow' });
                const body = await r2.text();
                const title = (body.match(/<title>([^<]*)/i) || [])[1] || '';
                checks.offer_title = title;
                checks.offer_ok = !WHITE_RE.test(title) && /gram|whats spy|spy|detect|esp[íi]a|espion/i.test(title);
            } else {
                checks.offer_title = 'handshake ew não aceito';
                checks.offer_ok = false;
            }
        } else {
            checks.offer_ok = null; // sem config p/ validar
        }
    } catch (e) { checks.offer_ok = false; checks.offer_err = e.message; }
    // Saudável = portões de cloaking OK + oferta serve o funil (quando validável)
    checks.all_ok = !!(checks.bot_ok && checks.nocid_ok && checks.worker_alive && (checks.offer_ok !== false));
    return checks;
}

router.get('/api/admin/entry-urls/check', authenticateToken, requireSlugOrAdmin, async (req, res) => {
    try {
        const url = String(req.query.url || '').trim();
        if (!url) return res.status(400).json({ error: 'url obrigatória' });
        const checks = await runEntryCheck(url);
        const id = parseInt(req.query.id);
        if (id > 0) {
            await ensureEntryTable();
            await pool.query(`UPDATE ${ETABLE} SET last_check_ok=$1, last_check_at=NOW(), last_check_detail=$2 WHERE id=$3`,
                [checks.all_ok, JSON.stringify(checks), id]).catch(() => {});
        }
        res.json(checks);
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ═══════════════════════ DASHBOARD CONSOLIDADO ════════════════════════════════
// Dados agregados pra visão macro: totais, tendência diária, campanhas em risco.

router.get('/api/admin/entry-urls/dashboard', authenticateToken, requireSlugOrAdmin, async (_req, res) => {
    try {
        await ensureEntryTable();
        await ensureDailyTable();
        await ensureMonitorTable();

        const agg = await pool.query(`
            SELECT
                COUNT(*) FILTER (WHERE status = 'active') as campaigns_active,
                COUNT(*) FILTER (WHERE status = 'burned') as campaigns_burned,
                COALESCE(SUM(hits_total), 0) as hits_total,
                COALESCE(SUM(hits_human), 0) as hits_human,
                COALESCE(SUM(hits_bot), 0) as hits_bot,
                COALESCE(SUM(hits_meta), 0) as hits_meta
            FROM entry_ad_urls
        `);

        const daily = await pool.query(`
            SELECT day::text, hits_total, hits_human, hits_bot, COALESCE(hits_meta, 0) AS hits_meta,
                COALESCE(by_reason, '{}'::jsonb) AS by_reason
            FROM entry_hits_daily
            WHERE day >= CURRENT_DATE - INTERVAL '14 days'
            ORDER BY day ASC
        `);

        const atRisk = await pool.query(`
            SELECT id, campaign, hits_total, hits_human, hits_bot,
                CASE WHEN hits_total > 0 THEN ROUND(100.0 * hits_human / hits_total) ELSE 0 END as pct_human
            FROM entry_ad_urls
            WHERE status = 'active' AND hits_total > 30
                AND (hits_human * 100 / GREATEST(hits_total, 1)) < 10
            ORDER BY hits_total DESC LIMIT 10
        `);

        const top = await pool.query(`
            SELECT id, campaign, hits_total, hits_human, hits_bot, funnel, language,
                CASE WHEN hits_total > 0 THEN ROUND(100.0 * hits_human / hits_total) ELSE 0 END as pct_human
            FROM entry_ad_urls WHERE status = 'active'
            ORDER BY hits_total DESC LIMIT 5
        `);

        const lastMon = await pool.query(
            `SELECT * FROM entry_monitor_runs ORDER BY ran_at DESC LIMIT 1`
        );

        const t = agg.rows[0] || {};
        const hitsTotal = parseInt(t.hits_total) || 0;
        const hitsHuman = parseInt(t.hits_human) || 0;
        const hitsMeta = parseInt(t.hits_meta) || 0;
        // Taxa "real" igual ao painel de cloaking: robô do Meta fica fora do denominador
        // Só dias com motivo rastreado entram (o histórico antigo não separava o robô do Meta)
        const HUMAN_REASONS = ['human_valid', 'challenge_passed', 'challenge_cookie', 'no_secret_configured'];
        const byReason = {};
        for (const row of daily.rows) {
            for (const [k, v] of Object.entries(row.by_reason || {})) byReason[k] = (byReason[k] || 0) + (+v || 0);
        }
        const rTotal = Object.values(byReason).reduce((s, v) => s + v, 0);
        const rHuman = HUMAN_REASONS.reduce((s, k) => s + (byReason[k] || 0), 0);
        const rMeta = byReason.meta_robot || 0;
        const realDen = rTotal - rMeta;
        res.json({
            totals: {
                campaigns_active: parseInt(t.campaigns_active) || 0,
                campaigns_burned: parseInt(t.campaigns_burned) || 0,
                hits_total: hitsTotal,
                hits_human: hitsHuman,
                hits_bot: parseInt(t.hits_bot) || 0,
                hits_meta: hitsMeta,
                pct_human: hitsTotal > 0 ? Math.round(100 * hitsHuman / hitsTotal) : 0,
                pct_real: realDen > 0 ? Math.round(100 * rHuman / realDen) : null,
                tracked_total: rTotal,
                tracked_meta: rMeta,
                tracked_human: rHuman,
            },
            by_reason: byReason,
            daily: daily.rows,
            at_risk: atRisk.rows,
            top_campaigns: top.rows,
            last_monitor: lastMon.rows[0] || null,
        });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ═══════════════════════ MONITOR AUTOMÁTICO ═══════════════════════════════════
// Verifica saúde de TODAS as campanhas ativas. Chamado por cron (setInterval)
// ou manualmente via endpoint.

async function runAutoMonitor(trigger = 'auto') {
    try {
        await ensureEntryTable();
        await ensureMonitorTable();
        const r = await pool.query(`SELECT * FROM entry_ad_urls WHERE status = 'active'`);
        if (!r.rows.length) return { total: 0, healthy: 0, failed: 0 };

        let healthy = 0, failed = 0;
        const failures = [];

        for (const s of r.rows) {
            try {
                const checks = await runEntryCheck(s.full_url);
                await pool.query(
                    `UPDATE entry_ad_urls SET last_check_ok=$1, last_check_at=NOW(), last_check_detail=$2 WHERE id=$3`,
                    [checks.all_ok, JSON.stringify(checks), s.id]
                ).catch(() => {});
                if (checks.all_ok) healthy++;
                else { failed++; failures.push({ id: s.id, campaign: s.campaign, checks }); }
            } catch (e) {
                failed++;
                failures.push({ id: s.id, campaign: s.campaign, error: e.message });
            }
        }

        await pool.query(
            `INSERT INTO entry_monitor_runs (total_checked, healthy, failed, details, trigger) VALUES ($1,$2,$3,$4,$5)`,
            [r.rows.length, healthy, failed, JSON.stringify(failures), trigger]
        ).catch(() => {});

        console.log(`[entry-monitor] ${trigger}: ${r.rows.length} checked — ${healthy} OK, ${failed} FAIL`);
        return { total: r.rows.length, healthy, failed, failures };
    } catch (e) {
        console.error('[entry-monitor] Error:', e.message);
        return null;
    }
}

// POST manual trigger
router.post('/api/admin/entry-urls/run-monitor', authenticateToken, requireSlugOrAdmin, async (_req, res) => {
    try {
        const result = await runAutoMonitor('manual');
        res.json({ success: true, ...result });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// GET últimos runs do monitor
router.get('/api/admin/entry-urls/monitor-log', authenticateToken, requireSlugOrAdmin, async (_req, res) => {
    try {
        await ensureMonitorTable();
        const r = await pool.query(
            `SELECT id, ran_at, total_checked, healthy, failed, trigger FROM entry_monitor_runs ORDER BY ran_at DESC LIMIT 20`
        );
        res.json({ runs: r.rows });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ═══════════════════════ FUNIL DE CONVERSÃO ═══════════════════════════════════
// Dados de cada campanha com conversão em cada etapa.
// Integra com UTMify quando UTMIFY_API_TOKEN estiver configurado.

router.get('/api/admin/entry-urls/funnel', authenticateToken, requireSlugOrAdmin, async (_req, res) => {
    try {
        await ensureEntryTable();
        const r = await pool.query(`
            SELECT id, campaign, funnel, language, hits_total, hits_human, hits_bot,
                COALESCE(hits_meta, 0) AS hits_meta,
                CASE WHEN hits_total > 0 THEN ROUND(100.0 * hits_human / hits_total) ELSE 0 END AS pct_human,
                status, created_at, last_hit_at
            FROM entry_ad_urls ORDER BY created_at DESC
        `);
        // Per-campaign funnel: click → human → (PV, IC, sale from UTMify cache)
        const campaigns = r.rows.map(c => ({
            id: c.id, campaign: c.campaign, funnel: c.funnel, language: c.language,
            status: c.status, created_at: c.created_at,
            steps: {
                clicks: c.hits_total || 0,
                humans: c.hits_human || 0,
                meta_robot: c.hits_meta || 0,
                bots_other: Math.max(0, (c.hits_bot || 0) - (c.hits_meta || 0)),
                // UTMify data (filled by frontend via MCP or backend sync)
                page_views: null, initiate_checkout: null, purchases: null,
                revenue: null, spend: null,
            },
            rates: {
                human_pct: c.hits_total > 0 ? Math.round(100 * c.hits_human / c.hits_total) : 0,
            },
        }));
        res.json({ campaigns });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ═══════════════════════ LIVE CLIENTS COUNT ═══════════════════════════════════
router.get('/api/admin/entry-urls/live-count', authenticateToken, requireSlugOrAdmin, (_req, res) => {
    res.json({ connected: liveClients.size });
});

// ═══════════════════════ UTMIFY INTEGRATION (MCP HTTP) ════════════════════════
// Puxa dados do Meta Ads via UTMify MCP e cruza com nossas campanhas.

async function utmifyCall(toolName, args) {
    const mcpUrl = (process.env.UTMIFY_MCP_URL || '').trim();
    if (!mcpUrl) return null;
    const r = await fetch(mcpUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Accept': 'application/json, text/event-stream' },
        body: JSON.stringify({ jsonrpc: '2.0', method: 'tools/call', id: Date.now(), params: { name: toolName, arguments: args } }),
    });
    const d = await r.json();
    const content = (d.result || {}).content || [];
    for (const c of content) { if (c.type === 'text') return JSON.parse(c.text); }
    return null;
}

// Cache UTMify por período (evita chamadas lentas — refresh a cada 5 min)
const _utmCacheByRange = {}; // { [rangeKey]: { metaByNum, summary, fetchedAt } }
const UTM_CACHE_TTL = 5 * 60 * 1000;

// Calcula {from,to} ISO (no fuso do dashboard) a partir de um range nomeado.
function computeDateRange(range, tz, customFrom, customTo) {
    const sign = tz <= 0 ? '+' : '-';
    const tzStr = `${sign}${String(Math.abs(tz)).padStart(2, '0')}:00`;
    // "agora" no fuso do dashboard
    const nowUtc = new Date();
    const local = new Date(nowUtc.getTime() + tz * 3600 * 1000); // desloca pro fuso
    const y = local.getUTCFullYear(), mo = local.getUTCMonth(), d = local.getUTCDate();
    const dow = local.getUTCDay(); // 0=dom
    const iso = (yy, mm, dd) => `${yy}-${String(mm + 1).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
    const mkFrom = (yy, mm, dd) => iso(yy, mm, dd) + 'T00:00:00' + tzStr;
    const mkTo = (yy, mm, dd) => iso(yy, mm, dd) + 'T23:59:59' + tzStr;
    const addDays = (dd, n) => { const t = new Date(Date.UTC(y, mo, dd) + n * 86400000); return [t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate()]; };

    switch (range) {
        case 'today': return { from: mkFrom(y, mo, d), to: mkTo(y, mo, d) };
        case 'yesterday': { const [a, b, c] = addDays(d, -1); return { from: mkFrom(a, b, c), to: mkTo(a, b, c) }; }
        case '14d': { const [a, b, c] = addDays(d, -13); return { from: mkFrom(a, b, c), to: mkTo(y, mo, d) }; }
        case '30d': { const [a, b, c] = addDays(d, -29); return { from: mkFrom(a, b, c), to: mkTo(y, mo, d) }; }
        case 'this_week': { const [a, b, c] = addDays(d, -(dow === 0 ? 6 : dow - 1)); return { from: mkFrom(a, b, c), to: mkTo(y, mo, d) }; }
        case 'last_week': { const [sa, sb, sc] = addDays(d, -(dow === 0 ? 6 : dow - 1) - 7); const [ea, eb, ec] = addDays(d, -(dow === 0 ? 6 : dow - 1) - 1); return { from: mkFrom(sa, sb, sc), to: mkTo(ea, eb, ec) }; }
        case 'this_month': return { from: mkFrom(y, mo, 1), to: mkTo(y, mo, d) };
        case 'last_month': { const lm = new Date(Date.UTC(y, mo, 0)); return { from: mkFrom(lm.getUTCFullYear(), lm.getUTCMonth(), 1), to: mkTo(lm.getUTCFullYear(), lm.getUTCMonth(), lm.getUTCDate()) }; }
        case 'custom': return { from: (customFrom || iso(y, mo, d)) + 'T00:00:00' + tzStr, to: (customTo || iso(y, mo, d)) + 'T23:59:59' + tzStr };
        case '7d':
        default: { const [a, b, c] = addDays(d, -6); return { from: mkFrom(a, b, c), to: mkTo(y, mo, d) }; }
    }
}

async function refreshUtmifyCache(range = '7d', customFrom = '', customTo = '') {
    try {
        const dashboards = await utmifyCall('get_dashboards', {});
        const dash = dashboards ? dashboards.find(d => d.name === 'A CUPULA') || dashboards[0] : null;
        if (!dash) return;
        const tz = dash.timeZone || -3;
        const dr = computeDateRange(range, tz, customFrom, customTo);
        const [meta, summary] = await Promise.all([
            utmifyCall('get_meta_ad_objects', { dashboardId: dash.id, level: 'campaign', dateRange: dr }),
            utmifyCall('get_dashboard_summary', { dashboardId: dash.id, dateRange: dr }).catch(() => null),
        ]);
        const metaByNum = {};
        if (meta && meta.results) {
            for (const r of meta.results) {
                const m = (r.name || '').match(/\[(?:#|CP)?(\d+)\]/i);
                if (!m) continue;
                metaByNum[m[1]] = {
                    clicks: r.inlineLinkClicks || 0, pageViews: r.landingPageViews || 0,
                    initiateCheckout: r.initiateCheckout || 0, purchases: r.totalOrdersCount || 0,
                    revenue: (r.grossRevenue || 0) / 100, spend: (r.spend || 0) / 100,
                    roas: r.roas || 0, status: r.effectiveStatus || '?',
                };
            }
        }
        const key = range === 'custom' ? `custom:${customFrom}:${customTo}` : range;
        _utmCacheByRange[key] = { metaByNum, summary, fetchedAt: Date.now() };
        console.log(`[utmify] cache refreshed (${key}):`, Object.keys(metaByNum).length, 'campaigns');
        return _utmCacheByRange[key];
    } catch (e) { console.error('[utmify] refresh error:', e.message); }
}

// GET /api/admin/entry-urls/unified — dados cruzados: nosso cloaker + UTMify Meta
router.get('/api/admin/entry-urls/unified', authenticateToken, requireSlugOrAdmin, async (req, res) => {
    try {
        await ensureEntryTable();
        const ourData = await pool.query(`SELECT * FROM entry_ad_urls ORDER BY created_at DESC`);

        const range = String(req.query.range || '7d');
        const cFrom = String(req.query.from || ''), cTo = String(req.query.to || '');
        const key = range === 'custom' ? `custom:${cFrom}:${cTo}` : range;
        let cache = _utmCacheByRange[key];
        if (!cache || Date.now() - cache.fetchedAt > UTM_CACHE_TTL) {
            cache = await refreshUtmifyCache(range, cFrom, cTo) || cache || { metaByNum: {}, summary: null };
        }
        const metaByNum = cache.metaByNum || {};
        const utmifySummary = cache.summary;

        // Humanos por período (por campanha) — da tabela entry_campaign_daily.
        // SÓ usa dados por período se o período começa DEPOIS que o tracking diário
        // começou (senão o dado é incompleto → usa o acumulado como fallback).
        let humanByCampId = null;
        try {
            await ensureCampaignDailyTable();
            const dr = computeDateRange(range, -3, cFrom, cTo);
            const fromD = dr.from.slice(0, 10), toD = dr.to.slice(0, 10);
            const firstRow = await pool.query(`SELECT MIN(day)::text AS first FROM entry_campaign_daily`);
            const firstTracked = firstRow.rows[0] && firstRow.rows[0].first;
            // Só confia no por-período se o tracking cobre todo o intervalo pedido
            if (firstTracked && fromD >= firstTracked) {
                const pr = await pool.query(
                    `SELECT campaign_id, SUM(hits_human)::int AS human, SUM(hits_total)::int AS total
                     FROM entry_campaign_daily WHERE day BETWEEN $1 AND $2 GROUP BY campaign_id`,
                    [fromD, toD]
                );
                humanByCampId = {};
                for (const row of pr.rows) humanByCampId[row.campaign_id] = { human: row.human, total: row.total };
            }
        } catch (_) {}

        // Merge
        const campaigns = ourData.rows.map(c => {
            const num = ((c.campaign || '').match(/\[(?:#|CP)?(\d+)\]/i) || [])[1] || null;
            const meta = num ? metaByNum[num] || null : null;
            // Humanos do período (quando o tracking cobre todo o intervalo) ou
            // cumulativo (fallback p/ períodos antes do tracking começar).
            let humanVal, totalVal, periodAware;
            if (humanByCampId) {
                const pd = humanByCampId[c.id] || { human: 0, total: 0 };
                humanVal = pd.human; totalVal = pd.total; periodAware = true;
            } else {
                humanVal = c.hits_human || 0; totalVal = c.hits_total || 0; periodAware = false;
            }
            const humanPct = totalVal > 0 ? Math.round(100 * humanVal / totalVal) : 0;
            return {
                id: c.id, campaign: c.campaign, funnel: c.funnel, language: c.language,
                status: c.status, created_at: c.created_at, domain: c.domain,
                cloaker: {
                    total: totalVal, human: humanVal,
                    bot: (c.hits_bot || 0), meta_robot: (c.hits_meta || 0),
                    pct_human: humanPct, last_hit: c.last_hit_at,
                    period_aware: periodAware,
                },
                meta: meta, // null se não tem dados do UTMify
                funnel_rates: meta ? {
                    click_to_human: meta.clicks > 0 ? Math.round(100 * humanVal / meta.clicks) : null,
                    click_to_pv: meta.clicks > 0 ? Math.round(100 * meta.pageViews / meta.clicks) : null,
                    pv_to_ic: meta.pageViews > 0 ? Math.round(100 * meta.initiateCheckout / meta.pageViews) : null,
                    ic_to_sale: meta.initiateCheckout > 0 ? Math.round(100 * meta.purchases / meta.initiateCheckout) : null,
                    click_to_sale: meta.clicks > 0 ? ((meta.purchases / meta.clicks) * 100).toFixed(1) : null,
                    cpa: meta.purchases > 0 ? Math.round(meta.spend / meta.purchases) : null,
                    roas: meta.roas || null,
                } : null,
            };
        });

        // Summary from UTMify
        let summary = null;
        if (utmifySummary) {
            const s = utmifySummary;
            const ads = s.ads || {};
            const analytics = s.analytics || {};
            const orders = s.ordersCount || {};
            summary = {
                revenue: (s.comissions?.gross || 0) / 100,
                spend: (ads.spent || 0) / 100,
                profit: (analytics.profit || 0) / 100,
                roas: analytics.roas || 0,
                roi: analytics.roi || 0,
                orders_approved: orders.approved || 0,
                orders_total: orders.total || 0,
                clicks: ads.clicks || 0,
                pageViews: ads.pageViews || 0,
                ic: ads.initiateCheckouts || 0,
                cpa: (analytics.cpa || 0) / 100,
                avgTicket: (analytics.avgTicket || 0) / 100,
                refundRate: (s.statistics?.refundRate || 0) * 100,
            };
        }

        res.json({ campaigns, summary, utmify_connected: !!Object.keys(metaByNum).length, range });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// Exporta pro server.js iniciar os crons
router.runAutoMonitor = runAutoMonitor;
router.refreshUtmifyCache = refreshUtmifyCache;

module.exports = router;
