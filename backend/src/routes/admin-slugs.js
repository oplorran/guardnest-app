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
    // Gestores da operação (aparece no dropdown do gerador).
    gestors: String(process.env.ENTRY_GESTORS || 'MAGNUN,GABRIEL').split(',').map((s) => s.trim()).filter(Boolean),
    // Funis disponíveis (hash do path → funil/idioma). Espelha ROUTES do Worker.
    funnels: [
        { hash: 'spy_en', funnel: 'instagram', language: 'en', label: '📸 Instagram · EN', shortLabel: 'S.GRAM.EN', offer: 'https://zapstalker.com/instagram/en/' },
        { hash: 'spy_es', funnel: 'instagram', language: 'es', label: '📸 Instagram · ES', shortLabel: 'S.GRAM.ES', offer: 'https://zapstalker.com/instagram/es/' },
        { hash: 'spy_fr', funnel: 'instagram', language: 'fr', label: '📸 Instagram · FR', shortLabel: 'S.GRAM.FR', offer: 'https://zapstalker.com/instagram/fr/' },
        { hash: 'spy_it', funnel: 'instagram', language: 'it', label: '📸 Instagram · IT', shortLabel: 'S.GRAM.IT', offer: 'https://zapstalker.com/instagram/it/' },
        { hash: 'spy_pt', funnel: 'instagram', language: 'pt', label: '📸 Instagram · PT', shortLabel: 'S.GRAM.PT', offer: 'https://zapstalker.com/instagram/pt/' },
        { hash: 'spy_de', funnel: 'instagram', language: 'de', label: '📸 Instagram · DE', shortLabel: 'S.GRAM.DE', offer: 'https://zapstalker.com/instagram/de/' },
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

// GET /api/admin/slugs/entry-config — config pro gerador de URL do painel
router.get('/api/admin/slugs/entry-config', authenticateToken, requireSlugOrAdmin, (_req, res) => {
    res.json(ENTRY_WORKER);
});

// POST /api/slug-auth — login com senha → JWT limitado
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
        const { funnel = 'instagram', language = 'en', domain = 'zapstalker.com', campaign = '' } = req.body || {};
        const key = `${funnel}:${language}`;
        if (!PREFIX_MAP[key]) return res.status(400).json({ error: `Combinação ${key} sem rota configurada` });
        const code = genCode();
        const status = campaign ? 'in_use' : 'reserve';
        await pool.query(
            `INSERT INTO ${TABLE} (code, funnel, language, domain, campaign, status) VALUES ($1,$2,$3,$4,$5,$6)`,
            [code, funnel, language, domain, campaign, status]
        );
        res.json({ success: true, code, full_url: fullUrl(domain, funnel, language, code), funnel, language });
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
        const { funnel = 'instagram', language = 'en', domain = 'zapstalker.com', count = 5, campaign = '' } = req.body || {};
        const key = `${funnel}:${language}`;
        if (!PREFIX_MAP[key]) return res.status(400).json({ error: `Combinação ${key} sem rota` });
        const n = Math.min(Math.max(parseInt(count) || 5, 1), 50);
        const status = campaign ? 'in_use' : 'reserve';
        const created = [];
        for (let j = 0; j < n; j++) {
            const code = genCode();
            await pool.query(`INSERT INTO ${TABLE} (code, funnel, language, domain, campaign, status) VALUES ($1,$2,$3,$4,$5,$6)`,
                [code, funnel, language, domain, campaign, status]);
            created.push({ code, full_url: fullUrl(domain, funnel, language, code) });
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

router.post('/api/entry-hit', express.json(), async (req, res) => {
    try {
        const { path: hitPath, dest, hash, country } = req.body || {};
        if (!hitPath) return res.status(400).json({ ok: false });

        // Extrai o code do path: /spy_en/abc123/ → abc123
        const segments = String(hitPath).replace(/^\/+|\/+$/g, '').split('/');
        const code = segments[1] || '';
        if (!code) return res.json({ ok: true, matched: false });

        // Tenta casar com uma entry_ad_url pelo code no full_url
        const isHuman = dest === 'offer';
        const result = await pool.query(`
            UPDATE entry_ad_urls SET
                hits_total = COALESCE(hits_total, 0) + 1,
                hits_human = COALESCE(hits_human, 0) + ${isHuman ? 1 : 0},
                hits_bot = COALESCE(hits_bot, 0) + ${isHuman ? 0 : 1},
                last_hit_at = NOW()
            WHERE (code = $1 OR full_url LIKE $2) AND status = 'active'
                RETURNING id
        `, [code, `%/${code}/%`]);

        res.json({ ok: true, matched: result.rowCount > 0 });
    } catch (e) {
        res.json({ ok: false });
    }
});

// ═══════════════════════ URLs DE ANÚNCIO (ENTRY WORKER) ═══════════════════════
// Rastreia as URLs de isca geradas pelo painel: salvar, marcar queimada, testar.
const ETABLE = 'entry_ad_urls';

let _entryTableReady = false;
async function ensureEntryTable() {
    if (_entryTableReady) return;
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
    await addCol('gestor', 'VARCHAR(30)');
    await addCol('code', 'VARCHAR(30)');
    // Backfill: preenche code e gestor pra entradas antigas que não têm
    try {
        const old = await pool.query(`SELECT id, full_url, campaign FROM ${ETABLE} WHERE code IS NULL OR code = ''`);
        for (const r of old.rows) {
            try {
                const segs = new URL(r.full_url).pathname.replace(/^\/+|\/+$/g, '').split('/');
                const c = segs[1] || '';
                const gm = (r.campaign || '').match(/\[([A-Z]+)\]/);
                const g = gm ? gm[1] : '';
                if (c) await pool.query(`UPDATE ${ETABLE} SET code=$1, gestor=$2 WHERE id=$3`, [c, g, r.id]);
            } catch {}
        }
    } catch {}
    _entryTableReady = true;
}

// POST /api/admin/entry-urls — salva uma URL de anúncio gerada
router.post('/api/admin/entry-urls', authenticateToken, requireSlugOrAdmin, express.json(), async (req, res) => {
    try {
        await ensureEntryTable();
        const { domain, hash, funnel = '', language = '', campaign = '', full_url, gestor = '' } = req.body || {};
        if (!domain || !hash || !full_url) return res.status(400).json({ error: 'domain, hash e full_url obrigatórios' });

        // Insere com campaign temporário, pega o ID, gera o label definitivo
        const urlCode = (() => { try { return new URL(full_url).pathname.replace(/^\/+|\/+$/g, '').split('/')[1] || ''; } catch { return ''; } })();
        const r = await pool.query(
            `INSERT INTO ${ETABLE} (domain, hash, funnel, language, campaign, full_url, status, gestor, code)
             VALUES ($1,$2,$3,$4,$5,$6,'active',$7,$8) RETURNING id`,
            [domain, hash, funnel, language, campaign || '_pending_', full_url, gestor || '', urlCode]
        );
        const id = r.rows[0].id;

        // Gera label padronizado: [DD/MM] - [GESTOR] - [#ID] - [FUNIL]
        const now = new Date();
        const dd = String(now.getDate()).padStart(2, '0');
        const mm = String(now.getMonth() + 1).padStart(2, '0');
        const fnEntry = ENTRY_WORKER.funnels.find((f) => f.hash === hash);
        const shortLabel = fnEntry ? fnEntry.shortLabel : hash;
        const label = `[${dd}/${mm}] - [${gestor || '?'}] - [#${id}] - [${shortLabel}]`;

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
        const fn = ENTRY_WORKER.funnels.find((f) => f.hash === hash);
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

module.exports = router;
