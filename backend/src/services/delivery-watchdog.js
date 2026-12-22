'use strict';

/**
 * Vigilância do e-mail de ACESSO.
 *
 * O acesso é disparado pelo postback de forma non-blocking: se o envio falha, a
 * compra segue aprovada e ninguém fica sabendo. Em 04/09 o Resend suspendeu a
 * conta e invalidou a chave, o fallback da AC estava sem campanha nenhuma, e
 * compradores pagaram sem receber acesso. Só apareceu porque alguém foi olhar à
 * mão. Este serviço existe pra isso não depender de alguém olhar.
 *
 * A cada tick procura compra aprovada sem registro de entrega e tenta de novo.
 * O sendDeliveryEmail já é idempotente (checa ac_delivery_sent antes de mandar),
 * então repetir é seguro: quem recebeu não recebe de novo.
 *
 * Config:
 *   DELIVERY_WATCHDOG        '0' desliga (default ligado).
 *   DELIVERY_WATCHDOG_MIN    intervalo em minutos (default 10).
 *   DELIVERY_WATCHDOG_JANELA horas de compra pra trás que ainda vale tentar
 *                            (default 24). Fora disso é caso de suporte, não de
 *                            reenvio automático.
 */

const pool = require('../database');
const delivery = require('./delivery');

// Produto -> funil, apenas pros produtos de ENTRADA.
//
// Só o produto de entrada gera e-mail de acesso: o sendDeliveryEmail recusa
// qualquer outra coisa (motivo `not_front`). Crédito e Console Boost têm
// entrega própria pelo console externo, e os upsells vão pra quem JÁ tem
// acesso — reenviar o e-mail de entrada pra eles seria mandar a mensagem
// errada, não corrigir falha.
//
// Lista fechada em vez de regex de exclusão, porque o catálogo de upsell cresce
// e todo nome novo cai no lado errado por padrão. Um "Gram Detect — 360°
// Tracker" casa com /gram/ e viraria um acesso indevido; com lista fechada,
// produto desconhecido é simplesmente ignorado. Preferir ignorar a mandar
// errado: o que não foi reenviado aparece no log e vira caso de suporte, o que
// foi mandado errado já chegou na caixa do cliente.
const FRONT = new Map([
    ['zapspy.ai', 'spy'],
    ['x ai monitor', 'spy'],
    ['gramscope', 'spy'],
    ['lovescope', 'spy'],
    ['gram detect', 'gram'],
    ['tinder detect', 'tinder'],
]);

function funilDoProduto(produto) {
    const p = String(produto || '').trim().toLowerCase();
    return FRONT.get(p) || null;
}

function ligado() { return process.env.DELIVERY_WATCHDOG !== '0'; }
function gapMin() {
    const n = parseInt(process.env.DELIVERY_WATCHDOG_MIN || '10', 10);
    return Number.isFinite(n) && n >= 1 ? n : 10;
}
function janelaHoras() {
    const n = parseInt(process.env.DELIVERY_WATCHDOG_JANELA || '24', 10);
    return Number.isFinite(n) && n >= 1 ? n : 24;
}

/**
 * Compras aprovadas sem registro de entrega.
 *
 * A carência de 5 minutos evita brigar com o envio que o postback acabou de
 * disparar e ainda está em andamento — sem ela o watchdog contaria como falha
 * algo que está simplesmente em voo.
 */
async function pendentes() {
    const r = await pool.query(`
        SELECT DISTINCT ON (lower(t.email), t.product)
               t.email, t.product, t.created_at,
               -- Idioma vem do lead quando existe. Comprador que caiu direto no
               -- checkout sem passar pelo funil não tem registro, e aí 'en' é o
               -- melhor palpite: é o idioma da maior parte da base.
               COALESCE(NULLIF(l.funnel_language, ''), 'en') AS lang
        FROM transactions t
        LEFT JOIN ac_delivery_sent d ON lower(d.email) = lower(t.email)
        LEFT JOIN leads l ON lower(l.email) = lower(t.email)
        WHERE t.status = 'approved'
          AND t.email IS NOT NULL AND t.email <> ''
          AND t.created_at > NOW() - ($1 || ' hours')::interval
          AND t.created_at < NOW() - INTERVAL '5 minutes'
          AND d.email IS NULL
        ORDER BY lower(t.email), t.product, t.created_at DESC
    `, [String(janelaHoras())]).catch((e) => {
        console.error('[acesso-watchdog] consulta falhou:', e.message);
        return { rows: [] };
    });
    return r.rows;
}

async function roda() {
    if (!ligado()) return { skipped: 'desligado' };
    const linhas = await pendentes();
    if (!linhas.length) return { pendentes: 0 };

    let reenviados = 0, semFunil = 0, falhas = 0;
    const motivos = {};
    for (const l of linhas) {
        const funnel = funilDoProduto(l.product);
        if (!funnel) { semFunil++; continue; }
        try {
            const r = await delivery.sendDeliveryEmail({
                email: l.email,
                funnelType: funnel,
                language: l.lang || 'en',
                // 'front' é obrigatório: o sendDeliveryEmail recusa qualquer
                // outro valor com `not_front`. Passar o nome do funil aqui faz
                // o reenvio falhar silenciosamente.
                productType: 'front',
            });
            if (r && r.sent) {
                reenviados++;
                console.log(`📦 [acesso-watchdog] reenviado ${l.email} (${funnel}) via ${r.via || '?'}`);
            } else if (r && r.reason === 'already_sent') {
                // Corrida com o postback: já saiu. Não é falha.
            } else {
                falhas++;
                const m = (r && r.reason) || 'desconhecido';
                motivos[m] = (motivos[m] || 0) + 1;
            }
        } catch (e) {
            falhas++;
            motivos[e.message.slice(0, 40)] = (motivos[e.message.slice(0, 40)] || 0) + 1;
        }
    }

    if (reenviados || falhas) {
        const det = Object.keys(motivos).length
            ? ` motivos=[${Object.entries(motivos).map(([k, v]) => `${k}:${v}`).join(', ')}]` : '';
        console.log(`📦 [acesso-watchdog] pendentes=${linhas.length} reenviados=${reenviados}`
            + ` falhas=${falhas} sem_funil=${semFunil}${det}`);
    }
    // Falha aqui é comprador pago sem acesso: merece alarme, não linha de log.
    if (falhas > 0) {
        console.error(`🚨 [acesso-watchdog] ${falhas} comprador(es) SEM ACESSO e o reenvio não resolveu.`
            + ` Nenhum provedor de entrega está funcionando — verificar Postmark/AC agora.`);
    }
    return { pendentes: linhas.length, reenviados, falhas, semFunil };
}

let rodando = false;
async function tick() {
    if (rodando) return;
    rodando = true;
    try { await roda(); }
    catch (e) { console.error('[acesso-watchdog] erro:', e.message); }
    finally { rodando = false; }
}

function startAutoDrive() {
    if (!ligado()) {
        console.log('[acesso-watchdog] desligado (DELIVERY_WATCHDOG=0)');
        return;
    }
    console.log(`[acesso-watchdog] vigilância do acesso ativa: a cada ${gapMin()}min,`
        + ` janela de ${janelaHoras()}h`);
    setInterval(tick, gapMin() * 60 * 1000);
    setTimeout(tick, 60 * 1000);
}

module.exports = { roda, tick, startAutoDrive, funilDoProduto };
