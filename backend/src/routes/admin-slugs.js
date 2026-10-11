'use strict';
const express = require('express');
const router = express.Router();
const pool = require('../database');
const { authenticateToken, requireAdmin } = require('../middleware');
const crypto = require('crypto');

const TABLE = 'funnel_slugs';

// Prefixos de rota por funil+idioma (casam com os app.use do server.js).
const PREFIX_MAP = {
    'instagram:en': '/instagram/u/',
    'instagram:es': '/instagram/ue/',
    'whatsapp:en':  '/whatsapp/u/',
    'whatsapp:es':  '/whatsapp/ue/',
};

// Auth pra gestores de tráfego (não admin) via senha do painel de slugs.
function requireSlugOrAdmin(req, res, next) {
    if (req.user && (req.user.role === 'admin' || req.user.role === 'slug_manager')) return next();
    return res.status(403).json({ error: 'Acesso negado' });
}

// POST /api/slug-auth — login com senha do painel de slugs → JWT limitado
router.post('/api/slug-auth', express.json(), async (req, res) => {
    try {
        const { password } = req.body || {};
        const correctPw = (process.env.SLUG_PANEL_PASSWORD || '').trim();
        if (!correctPw) return res.status(500).json({ error: 'SLUG_PANEL_PASSWORD não configurada no servidor' });
        if (!password || password !== correctPw) return res.status(401).json({ error: 'Senha incorreta' });
        const jwt = require('jsonwebtoken');
        const secret = process.env.JWT_SECRET;
        if (!secret) return res.status(500).json({ error: 'JWT_SECRET não configurada' });
        const token = jwt.sign({ id: -1, role: 'slug_manager', email: 'gestor' }, secret, { expiresIn: '8h' });
        res.json({ success: true, token });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

function genCode() {
    return crypto.randomBytes(4).toString('hex');  // 8 chars hex
}

function fullUrl(domain, funnel, lang, code) {
    const prefix = PREFIX_MAP[`${funnel}:${lang}`];
    if (!prefix) return null;
    return `https://${domain}${prefix}${code}/`;
}

async function ensureTable() {
    await pool.query(`
        CREATE TABLE IF NOT EXISTS ${TABLE} (
            id SERIAL PRIMARY KEY,
            code VARCHAR(50) NOT NULL,
            funnel VARCHAR(20) NOT NULL DEFAULT 'instagram',
            language VARCHAR(5) NOT NULL DEFAULT 'en',
            domain VARCHAR(100) NOT NULL DEFAULT 'zapstalker.com',
            status VARCHAR(20) NOT NULL DEFAULT 'active',
            created_at TIMESTAMPTZ DEFAULT NOW(),
            burned_at TIMESTAMPTZ,
            notes TEXT,
            UNIQUE(domain, funnel, language, code)
        );
    `);
}

// GET /api/admin/slugs — lista todas
router.get('/api/admin/slugs', authenticateToken, requireSlugOrAdmin, async (_req, res) => {
    try {
        await ensureTable();
        const r = await pool.query(`SELECT * FROM ${TABLE} ORDER BY created_at DESC`);
        const slugs = r.rows.map(s => ({
            ...s,
            full_url: fullUrl(s.domain, s.funnel, s.language, s.code),
        }));

        // Slugs fixas (as originais do servidor, não na tabela)
        const fixed = [
            { code: 'en', funnel: 'instagram', language: 'en', domain: 'zapstalker.com', status: 'burned', notes: 'Bloqueada pelo Meta #1404102', fixed: true },
            { code: 'us', funnel: 'instagram', language: 'en', domain: 'zapstalker.com', status: 'active', notes: 'Substituta da /en', fixed: true },
            { code: 'es', funnel: 'instagram', language: 'es', domain: 'zapstalker.com', status: 'active', notes: 'Original ES', fixed: true },
            { code: 'en', funnel: 'whatsapp', language: 'en', domain: 'zapstalker.com', status: 'active', notes: 'Original EN', fixed: true },
            { code: 'es', funnel: 'whatsapp', language: 'es', domain: 'zapstalker.com', status: 'active', notes: 'Original ES', fixed: true },
        ];
        fixed.forEach(f => {
            f.full_url = `https://${f.domain}/${f.funnel}/${f.code}/`;
            f.id = `fixed_${f.funnel}_${f.code}`;
            f.created_at = null;
        });

        res.json({ slugs: [...fixed, ...slugs] });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// POST /api/admin/slugs — gera nova
router.post('/api/admin/slugs', authenticateToken, requireSlugOrAdmin, express.json(), async (req, res) => {
    try {
        await ensureTable();
        const { funnel = 'instagram', language = 'en', domain = 'zapstalker.com', notes = '' } = req.body || {};
        const key = `${funnel}:${language}`;
        if (!PREFIX_MAP[key]) return res.status(400).json({ error: `Combinação ${key} sem rota de contingência configurada` });

        const code = genCode();
        const url = fullUrl(domain, funnel, language, code);
        await pool.query(
            `INSERT INTO ${TABLE} (code, funnel, language, domain, notes) VALUES ($1,$2,$3,$4,$5)`,
            [code, funnel, language, domain, notes]
        );
        res.json({ success: true, code, full_url: url, funnel, language });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// PATCH /api/admin/slugs/:id — atualiza status/notas
router.patch('/api/admin/slugs/:id', authenticateToken, requireSlugOrAdmin, express.json(), async (req, res) => {
    try {
        const { status, notes } = req.body || {};
        const sets = [];
        const vals = [];
        let i = 1;
        if (status === 'burned') { sets.push(`status='burned'`); sets.push(`burned_at=NOW()`); }
        if (status === 'active') { sets.push(`status='active'`); sets.push(`burned_at=NULL`); }
        if (notes !== undefined) { sets.push(`notes=$${i++}`); vals.push(notes); }
        if (!sets.length) return res.status(400).json({ error: 'nada a atualizar' });
        vals.push(parseInt(req.params.id));
        await pool.query(`UPDATE ${TABLE} SET ${sets.join(',')} WHERE id=$${i}`, vals);
        res.json({ success: true });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// POST /api/admin/slugs/batch — gera N slugs de uma vez
router.post('/api/admin/slugs/batch', authenticateToken, requireSlugOrAdmin, express.json(), async (req, res) => {
    try {
        await ensureTable();
        const { funnel = 'instagram', language = 'en', domain = 'zapstalker.com', count = 5 } = req.body || {};
        const key = `${funnel}:${language}`;
        if (!PREFIX_MAP[key]) return res.status(400).json({ error: `Combinação ${key} sem rota de contingência` });
        const n = Math.min(Math.max(parseInt(count) || 5, 1), 50);
        const created = [];
        for (let j = 0; j < n; j++) {
            const code = genCode();
            await pool.query(`INSERT INTO ${TABLE} (code, funnel, language, domain) VALUES ($1,$2,$3,$4)`, [code, funnel, language, domain]);
            created.push({ code, full_url: fullUrl(domain, funnel, language, code) });
        }
        res.json({ success: true, created });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// GET /api/admin/slugs/check?url=<full_url> — health check de uma slug
router.get('/api/admin/slugs/check', authenticateToken, requireSlugOrAdmin, async (req, res) => {
    try {
        const url = String(req.query.url || '').trim();
        if (!url) return res.status(400).json({ error: 'url obrigatória' });

        const parsed = new URL(url);
        const host = parsed.hostname;
        const slug = parsed.pathname;

        const UA_META = 'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)';
        const UA_REAL = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148';

        const checks = {};

        // 1. Cloaker: Meta crawler deve ver white page
        try {
            const r = await fetch(url, { headers: { 'User-Agent': UA_META }, redirect: 'follow' });
            const body = await r.text();
            checks.cloaker = body.toLowerCase().includes('cybershield') || body.toLowerCase().includes('familyguard');
            checks.cloaker_title = (body.match(/<title>([^<]*)/i) || [])[1] || '(sem título)';
        } catch (e) { checks.cloaker = false; checks.cloaker_error = e.message; }

        // 2. Oferta: tráfego real com fbclid deve ver o funil
        try {
            const r = await fetch(url + '?fbclid=healthcheck&utm_source=FB', {
                headers: { 'User-Agent': UA_REAL, 'Accept': 'text/html', 'Accept-Language': 'en-US',
                    'sec-ch-ua': '"Chromium";v="124"', 'sec-fetch-mode': 'navigate',
                    'X-Forwarded-For': '73.162.100.50' },
                redirect: 'follow'
            });
            const body = await r.text();
            const title = (body.match(/<title>([^<]*)/i) || [])[1] || '';
            checks.offer = /gram detect|gram esp|whats spy/i.test(title);
            checks.offer_title = title;
        } catch (e) { checks.offer = false; checks.offer_error = e.message; }

        // 3. Pixel + checkout: Instagram via /api/insta/config; WhatsApp via HTML inline
        const isWhatsapp = slug.includes('/whatsapp');
        try {
            if (!isWhatsapp) {
                // Instagram: config API
                const configUrl = `https://${host}/api/insta/config`;
                const r = await fetch(configUrl, { headers: { 'Referer': url } });
                const cfg = await r.json();
                const isES = slug.includes('/ue/') || slug.includes('/es');
                const lang = isES ? 'es' : 'en';
                checks.pixel_id = cfg['pixel_id_' + lang] || cfg['pixel_id_en'] || '(não encontrado)';
                checks.pixel_ok = String(checks.pixel_id).includes('1419');
                const co = cfg['checkout_url_' + lang + '_basic'] || cfg['checkout_url_en_basic'] || '';
                checks.checkout_code = co.split('/').pop().split('?')[0];
                checks.checkout_ok = /GGB[89]|GRTU|GRU0/.test(checks.checkout_code);
            } else {
                // WhatsApp: pixel e checkout ficam no HTML (gestor-checkout middleware os troca)
                const r = await fetch(url + '?fbclid=healthcheck&utm_source=FB', {
                    headers: { 'User-Agent': UA_REAL, 'Accept': 'text/html', 'Accept-Language': 'en-US',
                        'sec-ch-ua': '"Chromium";v="124"', 'sec-fetch-mode': 'navigate',
                        'X-Forwarded-For': '73.162.100.50' },
                    redirect: 'follow'
                });
                const html = await r.text();
                const pixelMatch = html.match(/fbq\(['"]init['"],\s*['"](\d{15,16})['"]/);
                checks.pixel_id = pixelMatch ? pixelMatch[1] : '(não encontrado no HTML)';
                checks.pixel_ok = String(checks.pixel_id).includes('1419');
                // 2027 checkout codes: GGC3/GGC9 (EN), GRUP/GS01 (ES)
                checks.checkout_ok = /GGC[39]|GRUP|GS01/.test(html);
                checks.checkout_code = checks.checkout_ok ? '2027 ✓' : '(antigo ou não encontrado)';
            }
        } catch (e) { checks.config_error = e.message; }

        checks.all_ok = !!(checks.cloaker && checks.offer && checks.pixel_ok && checks.checkout_ok);
        res.json(checks);
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// POST /api/admin/slugs/check-all — verifica todas as ativas
router.post('/api/admin/slugs/check-all', authenticateToken, requireSlugOrAdmin, async (_req, res) => {
    try {
        await ensureTable();
        const r = await pool.query(`SELECT id, code, funnel, language, domain FROM ${TABLE} WHERE status='active'`);
        const results = [];
        for (const s of r.rows) {
            const url = fullUrl(s.domain, s.funnel, s.language, s.code);
            if (!url) continue;
            try {
                const check = await fetch(`https://${s.domain}/api/admin/slugs/check?url=${encodeURIComponent(url)}`, {
                    headers: { 'Authorization': _req.headers.authorization }
                });
                const data = await check.json();
                results.push({ id: s.id, code: s.code, language: s.language, url, ...data });
            } catch (e) {
                results.push({ id: s.id, code: s.code, url, all_ok: false, error: e.message });
            }
        }
        res.json({ results });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

module.exports = router;
