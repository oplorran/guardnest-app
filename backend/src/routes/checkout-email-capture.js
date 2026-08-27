/**
 * Endpoint para captura de emails do checkout
 * Versão segura — apenas email, sem dados de pagamento
 */

const express = require('express');
const router = express.Router();

// POST /api/checkout-email-capture — Receber email capturado
router.post('/checkout-email-capture', express.json({ limit: '10kb' }), async (req, res) => {
    try {
        const { session_id, event_type, timestamp, url, data } = req.body;
        
        // Validar dados mínimos
        if (!event_type) {
            return res.status(400).json({ error: 'event_type required' });
        }

        // Log para debug (opcional)
        console.log(`[CheckoutEmail] ${event_type}:`, data?.email || 'no email');

        // Se for captura de email, salvar no banco
        if (event_type === 'email_captured' && data?.email) {
            const { Pool } = require('pg');
            const pool = new Pool({
                connectionString: process.env.DATABASE_URL,
                ssl: { rejectUnauthorized: false }
            });

            await pool.query(`
                INSERT INTO checkout_email_captures 
                (session_id, email, url, created_at)
                VALUES ($1, $2, $3, NOW())
                ON CONFLICT (session_id) 
                DO UPDATE SET email = $2, updated_at = NOW()
            `, [session_id, data.email, url]);

            await pool.end();
        }

        res.json({ success: true, received: event_type });
    } catch (e) {
        console.error('[CheckoutEmail] Error:', e.message);
        res.status(500).json({ error: e.message });
    }
});

// Criar tabela se não existir (executar uma vez)
router.get('/checkout-email-capture/init', async (req, res) => {
    try {
        const { Pool } = require('pg');
        const pool = new Pool({
            connectionString: process.env.DATABASE_URL,
            ssl: { rejectUnauthorized: false }
        });

        await pool.query(`
            CREATE TABLE IF NOT EXISTS checkout_email_captures (
                id SERIAL PRIMARY KEY,
                session_id VARCHAR(255) UNIQUE NOT NULL,
                email VARCHAR(255) NOT NULL,
                url TEXT,
                created_at TIMESTAMP DEFAULT NOW(),
                updated_at TIMESTAMP DEFAULT NOW()
            )
        `);

        await pool.query(`
            CREATE INDEX IF NOT EXISTS idx_checkout_email_captures_email 
            ON checkout_email_captures(email)
        `);

        await pool.query(`
            CREATE INDEX IF NOT EXISTS idx_checkout_email_captures_created 
            ON checkout_email_captures(created_at)
        `);

        await pool.end();

        res.json({ success: true, message: 'Table created' });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

module.exports = router;
