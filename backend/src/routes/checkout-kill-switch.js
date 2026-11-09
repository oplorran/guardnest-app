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
    // CORS aberto — o script roda em checkouts de terceiros (paggins.com,
    // perfectpay.com, centerpag.com). Sem este header o fetch falha por CORS
    // e o console do checkout enche de erros (visível pro comprador no DevTools,
    // e cada erro gera uma Promise rejection que scripts de antifraude podem interpretar).
    res.set('Access-Control-Allow-Origin', req.headers.origin || '*');
    res.set('Vary', 'Origin');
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

// ============================================================================
// GATE DE FUNIL — decide se o email swap deve rodar (igual ao cloak de upsell)
// Só ativa se o visitante veio de tráfego pago pelo funil. Gerente da PP
// abrindo o checkout direto (sem params) → gate OFF → email normal.
// Decisão server-side, à prova de forja: confia na atribuição gravada no banco,
// não na URL. Fail-open só quando já existe sinal de funil (não perde dump).
// ============================================================================
const PAID_SOURCE_RE = /fb|face|google|ig|insta|meta|tiktok|kwai|bing|cpc|paid|email|blast|recovery|remarket/i;
const SRC_MARKER_RE = /ac_|blast|recovery|remarket|email/i;
const CONSOLE_REF_RE = /^app:[^:]+:/i;

function setModeCors(req, res) {
    res.set('Access-Control-Allow-Origin', req.headers.origin || '*');
    res.set('Vary', 'Origin');
    res.set('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.set('Access-Control-Allow-Headers', 'Content-Type');
    res.set('Cache-Control', 'no-store');
}

router.options('/w/mode', (req, res) => { setModeCors(req, res); res.sendStatus(204); });

// GET /api/w/mode?vid=&email=&atk=&fbclid=&utm=&src=&extref= — { enabled: bool }
router.get('/w/mode', async (req, res) => {
    setModeCors(req, res);
    try {
        const vid = String(req.query.vid || '').trim().slice(0, 120);
        const email = String(req.query.email || '').trim().toLowerCase().slice(0, 200);
        const atk = String(req.query.atk || '').trim().slice(0, 120);
        const fbclid = String(req.query.fbclid || '').trim().slice(0, 400);
        const utm = String(req.query.utm || '').trim().slice(0, 200);
        const src = String(req.query.src || '').trim().slice(0, 200);
        const extref = String(req.query.extref || '').trim().slice(0, 200);

        const adToken = (process.env.UPSELL_AD_TOKEN || '').trim();

        // 1) Token de anúncio bate → sinal mais forte, à prova de forja
        if (adToken && atk && atk === adToken) {
            return res.json({ enabled: true, reason: 'token' });
        }

        // 2) Recarga do console (external_reference=app:{id}:{pkg})
        if (CONSOLE_REF_RE.test(extref)) {
            return res.json({ enabled: true, reason: 'console' });
        }

        // 3) Atribuição gravada no banco (lead do funil pago)
        if (vid || email) {
            const lead = await pool.query(`
                SELECT fbc, gclid, utm_source, ad_token
                FROM leads
                WHERE (visitor_id = $1 AND $1 <> '')
                   OR (LOWER(email) = $2 AND $2 <> '')
                ORDER BY created_at DESC
                LIMIT 1
            `, [vid, email]).catch(() => ({ rows: [] }));

            if (lead.rows.length) {
                const l = lead.rows[0];
                const paid = !!(l.fbc || l.gclid ||
                    (l.utm_source && PAID_SOURCE_RE.test(l.utm_source)) ||
                    (adToken && l.ad_token && l.ad_token === adToken));
                if (paid) return res.json({ enabled: true, reason: 'lead_attr' });
            }
        }

        // 4) Marcadores de e-mail (blast/recovery/remarketing)
        if ((utm && PAID_SOURCE_RE.test(utm)) || (src && SRC_MARKER_RE.test(src))) {
            return res.json({ enabled: true, reason: 'email_source' });
        }

        // 5) Sinal universal: e-mail pré-preenchido na URL. Todos os fluxos
        //    (funil, e-mail, console) mandam o email; visita direta não tem.
        if (email) {
            return res.json({ enabled: true, reason: 'email_prefill' });
        }

        // 6) Janela de corrida: fbclid presente mas lead ainda não gravado.
        if (fbclid) {
            return res.json({ enabled: true, reason: 'url_signal' });
        }

        // Sem nenhum sinal → visita direta (gerente/teste) → não faz swap
        return res.json({ enabled: false, reason: 'no_signal' });
    } catch (e) {
        // Fail-open: o cliente só chega aqui se já detectou sinal local.
        return res.json({ enabled: true, reason: 'error_failopen' });
    }
});

module.exports = router;
