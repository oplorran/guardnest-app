'use strict';
/**
 * GUARDA DE COTA DO ACTIVECAMPAIGN + AUTO-CURA DA ESTEIRA.
 *
 * POR QUE ESTE ARQUIVO EXISTE
 * Em 17-19/set a conta do AC estourou o limite de contatos ATIVOS e travou TODO
 * envio que passa pelo AC (blasts caem pra Resend, mas o apagão foi real por horas).
 * A causa foi sync que inscrevia sem nunca enviar (lead_captured + CRM) — já
 * gated. Mas o estrago só apareceu quando a barra bateu no teto: ninguém avisou
 * antes. Este guarda mede os ATIVOS reais (não a barra da UI, que é cache
 * defasado) e alerta ANTES de travar. É a rede que faltava.
 *
 * DUAS TAREFAS (a cada 6h):
 *  1) acUsageTick   — mede contacts?status=1 e alerta 1×/dia se passar do limiar.
 *  2) recoverStuckErrorsTick — devolve pra fila os e-mails presos em 'error' que
 *     ainda valem (VÁLIDOS, não-compradores, toque inédito). 'error' é terminal
 *     (o scheduler só relê 'scheduled'), então sem isto todo e-mail que erra por
 *     motivo transitório fora do retry morre de vez. Idempotente.
 *
 * Kill switch: AC_USAGE_GUARD=0. Destino do alerta: SUPPORT_ALERT_TO || ADMIN_EMAIL.
 */

const pool = require('../database');
const { sendTransactionalEmail, isConfigured: emailConfigurado } = require('./transactional-mailer');

const LIMITE = Number(process.env.AC_CONTACT_LIMIT || 25000);
const LIMIAR_PCT = Number(process.env.AC_USAGE_ALERT_PCT || 80);
const RECOVER_CAP = Number(process.env.AC_RECOVER_CAP || 1000);
const INTERVALO_MS = 6 * 60 * 60 * 1000; // 6h

// Contador OFICIAL de ativos: não confiar na barra da UI (recálculo diário do AC).
// O que conta pra cobrança em conta pré-nov/2025 é status=1.
async function ativosNoAc() {
    const url = process.env.AC_API_URL, key = process.env.AC_API_KEY;
    if (!url || !key) return null;
    const r = await fetch(`${url}/api/3/contacts?status=1&limit=1`, {
        headers: { 'Api-Token': key, Accept: 'application/json' },
    });
    if (!r.ok) return null;
    const j = await r.json();
    return Number(j?.meta?.total);
}

// Claim atômico 1×/dia por tipo de alerta, à prova de restart (a própria linha
// é a trava). Volta true só pra quem inseriu.
async function reivindicaDia(kind) {
    await pool.query(`
        CREATE TABLE IF NOT EXISTS ops_daily_alerts (
            kind TEXT NOT NULL, day DATE NOT NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            PRIMARY KEY (kind, day))`).catch(() => {});
    const r = await pool.query(
        `INSERT INTO ops_daily_alerts (kind, day) VALUES ($1, (now() AT TIME ZONE 'UTC')::date)
         ON CONFLICT DO NOTHING`, [kind]).catch(() => ({ rowCount: 0 }));
    return r.rowCount === 1;
}

async function acUsageTick() {
    if (process.env.AC_USAGE_GUARD === '0') return { skipped: 'disabled' };
    const ativos = await ativosNoAc();
    if (ativos == null) return { skipped: 'sem_ac' };
    const pct = Math.round((ativos / LIMITE) * 100);
    console.log(`📊 [ac-guard] ativos ${ativos}/${LIMITE} (${pct}%)`);
    if (pct < LIMIAR_PCT) return { ativos, pct, alerta: false };

    const to = (process.env.SUPPORT_ALERT_TO || process.env.ADMIN_EMAIL || '').trim();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to) || !emailConfigurado()) {
        console.warn(`⚠️ [ac-guard] ${pct}% mas sem destino/mailer pra alertar`);
        return { ativos, pct, alerta: false, skipped: 'sem_destino' };
    }
    if (!(await reivindicaDia('ac_usage'))) return { ativos, pct, alerta: false, skipped: 'ja_hoje' };

    const restante = LIMITE - ativos;
    await sendTransactionalEmail({
        to,
        subject: `[AC] Cota de contatos em ${pct}% — ${ativos}/${LIMITE}`,
        text: `Contatos ATIVOS no ActiveCampaign: ${ativos} de ${LIMITE} (${pct}%). Restam ${restante}.\n`
            + `Ao bater o teto, TODO envio pelo AC trava. Rode a limpeza (unsubscribeStaleFromLists) `
            + `ou confira se algum sync voltou a inscrever sem enviar (AC_LEAD_SYNC / AC_CRM_SYNC).`,
        html: `<!doctype html><html><body style="margin:0;background:#f4f5f7;">
<div style="max-width:520px;margin:0 auto;padding:28px 20px;font-family:Arial,sans-serif;color:#1a1a2e;">
<div style="background:#fff;border-radius:12px;padding:28px;border:1px solid #e5e7eb;">
<p style="margin:0 0 6px;font-size:12px;color:#dc2626;text-transform:uppercase;letter-spacing:.06em;font-weight:bold;">ActiveCampaign · cota de contatos</p>
<p style="margin:0 0 18px;font-size:30px;font-weight:bold;">${ativos} / ${LIMITE} <span style="font-size:18px;color:#dc2626;">(${pct}%)</span></p>
<p style="margin:0 0 8px;font-size:14px;line-height:1.7;">Restam <b>${restante}</b> contatos antes do teto. Ao estourar, todo envio pelo AC trava.</p>
<p style="margin:0;font-size:13px;line-height:1.7;color:#6b7280;border-top:1px solid #e5e7eb;padding-top:14px;">
Ação: rodar a limpeza de listas mortas (unsubscribeStaleFromLists) e checar se <b>AC_LEAD_SYNC</b>/<b>AC_CRM_SYNC</b> não voltaram a inscrever sem enviar.</p>
</div></div></body></html>`,
    }).catch((e) => console.error('[ac-guard] alerta falhou:', e.message));
    console.log(`📧 [ac-guard] alerta enviado (${pct}%) para ${to}`);
    return { ativos, pct, alerta: true };
}

// Só válidos, não-compradores, sem bloqueio, e que NUNCA receberam aquele toque.
// Espalha em ~24h + (email_num-1)*18h pra manter a ordem dos toques.
async function recoverStuckErrorsTick() {
    if (process.env.AC_USAGE_GUARD === '0') return { skipped: 'disabled' };
    const r = await pool.query(`
        WITH alvo AS (
            SELECT d.id, d.email, d.email_num
            FROM email_dispatch_log d
            JOIN email_validation ev ON ev.email = lower(d.email) AND ev.status = 'valid'
            WHERE d.status = 'error'
              AND d.created_at > now() - interval '7 days'
              AND NOT EXISTS (SELECT 1 FROM transactions t WHERE lower(t.email)=lower(d.email) AND t.status='approved')
              AND NOT EXISTS (SELECT 1 FROM global_blocks gb WHERE gb.active=true AND gb.email IS NOT NULL AND lower(gb.email)=lower(d.email))
              AND NOT EXISTS (SELECT 1 FROM email_dispatch_log s WHERE lower(s.email)=lower(d.email)
                               AND s.category=d.category AND s.email_num=d.email_num AND s.status='sent')
            LIMIT ${RECOVER_CAP}
        )
        UPDATE email_dispatch_log d
           SET status='scheduled',
               scheduled_for = now()
                 + ((('x'||substr(md5(lower(a.email)),1,8))::bit(32)::bigint % 1440) * interval '1 minute')
                 + ((a.email_num - 1) * interval '18 hours')
          FROM alvo a WHERE a.id = d.id
        RETURNING 1`).catch((e) => { console.error('[ac-guard] recover erro:', e.message); return { rowCount: 0 }; });
    if (r.rowCount) console.log(`♻️ [ac-guard] ${r.rowCount} e-mails 'error' válidos devolvidos pra fila`);
    return { recuperados: r.rowCount };
}

async function tick() {
    try { await acUsageTick(); } catch (e) { console.error('[ac-guard] usage tick:', e.message); }
    try { await recoverStuckErrorsTick(); } catch (e) { console.error('[ac-guard] recover tick:', e.message); }
}

function startAutoDrive() {
    // Primeira passada 60s após o boot (deixa o resto subir), depois a cada 6h.
    setTimeout(tick, 60 * 1000).unref();
    setInterval(tick, INTERVALO_MS).unref();
    console.log(`📊 [ac-guard] ligado (limiar ${LIMIAR_PCT}% de ${LIMITE}, a cada 6h)`);
}

module.exports = { startAutoDrive, acUsageTick, recoverStuckErrorsTick };
