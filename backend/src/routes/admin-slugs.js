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
};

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
router.get('/api/admin/slugs', authenticateToken, requireAdmin, async (_req, res) => {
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
        ];
        fixed.forEach(f => {
            f.full_url = `https://${f.domain}/instagram/${f.code}/`;
            f.id = `fixed_${f.code}`;
            f.created_at = null;
        });

        res.json({ slugs: [...fixed, ...slugs] });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// POST /api/admin/slugs — gera nova
router.post('/api/admin/slugs', authenticateToken, requireAdmin, express.json(), async (req, res) => {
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
router.patch('/api/admin/slugs/:id', authenticateToken, requireAdmin, express.json(), async (req, res) => {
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
router.post('/api/admin/slugs/batch', authenticateToken, requireAdmin, express.json(), async (req, res) => {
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

module.exports = router;
