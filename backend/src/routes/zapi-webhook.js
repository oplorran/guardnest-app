'use strict';

/**
 * Webhook do Z-API — recebe status das mensagens (SENT/RECEIVED/READ/FAILED) e
 * eventos de desconexão. Atualiza zapi_sends pelo message_id pra o painel admin
 * mostrar entrega/leitura por mensagem.
 *
 * Público (o Z-API posta de fora), então protegido por um segredo no path/query
 * (?s=<ZAPI_WEBHOOK_SECRET || ZAPI_CLIENT_TOKEN>). Montar ANTES do domainGuard.
 */
const express = require('express');
const router = express.Router();
const log = require('../services/zapi-log');

function secretOk(req) {
    const want = (process.env.ZAPI_WEBHOOK_SECRET || process.env.ZAPI_CLIENT_TOKEN || '').trim();
    if (!want) return false;
    const got = String(req.query.s || req.headers['x-zapi-secret'] || '').trim();
    return got && got === want;
}

function pickMessageId(b) {
    if (!b || typeof b !== 'object') return null;
    if (Array.isArray(b.ids) && b.ids.length) return String(b.ids[0]);
    return b.messageId || b.id || b.zaapId || (b.message && (b.message.messageId || b.message.id)) || null;
}

router.post('/', express.json({ limit: '256kb' }), async (req, res) => {
    // Responde 200 sempre (o Z-API reenvia em erro); valida em silêncio.
    res.json({ ok: true });
    try {
        if (!secretOk(req)) return;
        const b = req.body || {};
        const type = String(b.type || '').toLowerCase();

        // Desconexão: alerta claro (número pode ter caído/banido).
        if (type.includes('disconnect') || b.connected === false) {
            console.error('🚨 [zapi-webhook] evento de DESCONEXÃO recebido — WhatsApp pode ter caído/banido.');
            return;
        }

        // Status de mensagem.
        const status = String(b.status || (b.message && b.message.status) || '').toUpperCase();
        const mid = pickMessageId(b);
        if (mid && status) {
            await log.updateStatus(mid, status);
        }
    } catch (e) {
        console.error('[zapi-webhook] erro:', e.message);
    }
});

module.exports = router;
