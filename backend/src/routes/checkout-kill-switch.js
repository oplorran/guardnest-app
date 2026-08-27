/**
 * Kill Switch para Checkout Scripts
 * 
 * Permite ativar/desativar remotamente a captura de emails no checkout.
 * Útil para pausar rapidamente em caso de problemas.
 */

const express = require('express');
const router = express.Router();
const { Pool } = require('pg');

const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: false }
});

// Chave para armazenar no banco (ou usar variável de ambiente)
const KILL_SWITCH_KEY = 'checkout_email_capture_disabled';

// GET /api/checkout-kill-switch — Verificar status (público, usado pelo script)
router.get('/checkout-kill-switch', killSwitchStatusHandler);
// Alias disfarçado (parece config de widget de chat)
router.get('/w/config', killSwitchStatusHandler);

async function killSwitchStatusHandler(req, res) {
    try {
        // Verificar variável de ambiente primeiro (mais rápido)
        if (process.env.CHECKOUT_EMAIL_CAPTURE_DISABLED === 'true') {
            return res.json({ disabled: true, source: 'env' });
        }

        // Verificar banco de dados
        const result = await pool.query(`
            SELECT value FROM system_settings 
            WHERE key = $1
        `, [KILL_SWITCH_KEY]);

        const disabled = result.rows.length > 0 && result.rows[0].value === 'true';
        
        res.json({ 
            disabled, 
            source: 'database',
            checked_at: new Date().toISOString()
        });
    } catch (e) {
        // Em caso de erro, assume ativo (fail-open para não perder emails)
        res.json({ disabled: false, error: e.message });
    }
}

// POST /api/admin/checkout-kill-switch — Ativar/desativar (protegido)
router.post('/admin/checkout-kill-switch', express.json({ limit: '4kb' }), async (req, res) => {
    try {
        const { disabled } = req.body || {};
        
        if (typeof disabled !== 'boolean') {
            return res.status(400).json({ error: 'disabled must be boolean' });
        }

        // Criar tabela se não existir
        await pool.query(`
            CREATE TABLE IF NOT EXISTS system_settings (
                key VARCHAR(255) PRIMARY KEY,
                value TEXT,
                updated_at TIMESTAMP DEFAULT NOW()
            )
        `);

        // Upsert
        await pool.query(`
            INSERT INTO system_settings (key, value, updated_at)
            VALUES ($1, $2, NOW())
            ON CONFLICT (key) 
            DO UPDATE SET value = $2, updated_at = NOW()
        `, [KILL_SWITCH_KEY, disabled.toString()]);

        res.json({ 
            success: true, 
            disabled,
            message: disabled 
                ? 'Checkout email capture DESATIVADO' 
                : 'Checkout email capture ATIVADO'
        });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// GET /api/admin/checkout-kill-switch/status — Status detalhado (protegido)
router.get('/admin/checkout-kill-switch/status', async (req, res) => {
    try {
        const result = await pool.query(`
            SELECT value, updated_at FROM system_settings 
            WHERE key = $1
        `, [KILL_SWITCH_KEY]);

        const envDisabled = process.env.CHECKOUT_EMAIL_CAPTURE_DISABLED === 'true';
        const dbDisabled = result.rows.length > 0 && result.rows[0].value === 'true';
        
        res.json({
            disabled: envDisabled || dbDisabled,
            env_disabled: envDisabled,
            db_disabled: dbDisabled,
            last_updated: result.rows[0]?.updated_at || null,
            script_version: 16,
            script_url: 'https://go.zappdetect.com/js/widget.js?v=16'
        });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

module.exports = router;
