'use strict';

/**
 * Monitor da instância Z-API — detecta queda/ban do número.
 *
 * O maior risco de usar WhatsApp via Z-API é o número ser bloqueado pelo
 * WhatsApp. Quando isso acontece a instância DESCONECTA. Este monitor checa o
 * status a cada ~10min e, se cair, loga um alerta claro (e e-mail pro dono, se
 * SUPPORT_ALERT_TO/mailer existirem) — assim você descobre na hora, não quando
 * as ativações despencarem. Só leitura; não envia nada. No-op sem credenciais.
 */

const zapi = require('./zapi-sender');

let lastConnected = null; // null = desconhecido ainda

async function tick() {
    if (!zapi.isConfigured()) return;
    const s = await zapi.checkStatus();
    if (!s.ok) {
        // Falha de rede/timeout: não conclui nada (evita falso alarme).
        return;
    }
    const connected = !!s.connected;
    if (lastConnected === null) {
        console.log(`📱 [zapi-monitor] instância ${connected ? 'CONECTADA' : 'DESCONECTADA'} (baseline)`);
        lastConnected = connected;
        return;
    }
    if (connected !== lastConnected) {
        if (!connected) {
            console.error('🚨 [zapi-monitor] WhatsApp DESCONECTOU — possível bloqueio/queda do número. Envio de acesso por WhatsApp pausado até reconectar.');
            try {
                const mailer = require('./resend-mailer');
                const to = (process.env.SUPPORT_ALERT_TO || '').trim();
                if (to && mailer.isConfigured && mailer.isConfigured()) {
                    await mailer.sendResendEmail({
                        to,
                        subject: '🚨 ZapSpy: WhatsApp (Z-API) desconectou',
                        text: 'A instância do WhatsApp (Z-API) desconectou — possível bloqueio ou queda do número. O envio de acesso por WhatsApp está pausado até reconectar. Verifique no painel do Z-API.',
                    }).catch(() => {});
                }
            } catch (_e) { /* alerta é best-effort */ }
        } else {
            console.log('✅ [zapi-monitor] WhatsApp reconectou — envio de acesso por WhatsApp retomado.');
        }
        lastConnected = connected;
    }
}

function startAutoDrive() {
    if (!zapi.isConfigured()) {
        console.log('[zapi-monitor] sem credenciais Z-API — monitor desligado');
        return;
    }
    const t = setInterval(() => { tick().catch(() => {}); }, 10 * 60 * 1000);
    t.unref?.();
    setTimeout(() => { tick().catch(() => {}); }, 30 * 1000);
    console.log('[zapi-monitor] ativo (checa conexão do WhatsApp a cada 10min)');
}

module.exports = { startAutoDrive, tick };
