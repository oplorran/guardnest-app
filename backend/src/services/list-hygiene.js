'use strict';

/**
 * Higiene de lista em background.
 *
 * Roda de tempos em tempos, pega e-mails da base que AINDA não foram validados
 * (não estão em `email_validation`), valida em lote no ZeroBounce e grava o
 * resultado no cache. Os disparos frios então já excluem automaticamente os
 * inválidos via blastGuard.hygieneClause().
 *
 * Prioriza comprador e, dentro de cada grupo, os mais recentes (são os primeiros
 * a serem disparados). Respeita um teto diário de validações
 * (ZEROBOUNCE_DAILY_MAX) pra controlar custo.
 *
 * Sem ZEROBOUNCE_API_KEY, é no-op (não valida nada, não gasta).
 *
 * Config:
 *   ZEROBOUNCE_BATCH      quantos e-mails validar por tick (default 500).
 *   ZEROBOUNCE_GAP_MIN    intervalo entre ticks em minutos (default 10).
 *   ZEROBOUNCE_DAILY_MAX  teto de validações por dia (default 20000).
 */

const pool = require('../database');
const verifier = require('./email-verifier');

function batchSize() {
    const n = parseInt(process.env.ZEROBOUNCE_BATCH || '500', 10);
    return Number.isFinite(n) && n > 0 ? Math.min(n, 2000) : 500;
}

function gapMin() {
    const n = parseInt(process.env.ZEROBOUNCE_GAP_MIN || '10', 10);
    return Number.isFinite(n) && n >= 1 ? n : 10;
}

// Validações já feitas hoje (pra respeitar o teto diário).
async function validatedToday() {
    const r = await pool.query(
        `SELECT COUNT(*)::int AS n FROM email_validation WHERE checked_at::date = (now() AT TIME ZONE 'UTC')::date`,
    ).catch(() => ({ rows: [{ n: 0 }] }));
    return r.rows[0]?.n || 0;
}

// Pega e-mails ainda não validados de leads + insta_stalker_leads + COMPRADORES,
// priorizando comprador e, dentro de cada grupo, os mais recentes.
//
// O comprador entrou aqui porque a premissa antiga ("não faz sentido gastar
// validação com comprador") virou pelo avesso. Ela valia quando comprador só
// recebia transacional, que tem de ser tentado de qualquer jeito. Hoje ele
// recebe convite do console, oferta de crédito e upsell — e o piso de qualidade
// do resend-blast barra endereço nunca validado. Com a exclusão, 10.953 dos
// 12.456 compradores (88%) estavam sem validação e portanto sem poder receber
// nada de marketing, enquanto a fila de higiene enxergava 3 endereços e passava
// o dia ociosa.
//
// Comprador vem primeiro por valor: é quem já pagou e quem recebe a oferta que
// converte. E o custo é irrelevante — são 10.953 checagens de uma vez, dentro do
// teto diário de 20.000.
//
// O transacional NÃO depende disto: o e-mail de acesso sai pelo resend-mailer,
// que tem caminho próprio e não passa pelo piso de qualidade. Comprador sem
// validação continua recebendo acesso normalmente.
//
// CHECKOUT E TRANSAÇÕES RECENTES VÊM ANTES DE TUDO (prio 0). A esteira
// `checkout_abandon` — a de maior conversão do sistema — tira a audiência de
// `checkout_sessions`, e o e-mail digitado no checkout quase nunca é o do lead:
// medido em 16/09, de 2.425 e-mails de checkout em 72h, 2.202 (91%) não
// estavam em NENHUMA das fontes abaixo. Como o piso de qualidade do Resend
// (temQualidadeMinima) barra endereço nunca validado, o dispatch gravava
// 'error' e tentava de novo a cada tick até a janela de 72h fechar: 3.731
// pessoas travadas contra 165 enviadas em 7 dias, com o validador OCIOSO
// (fila = 1 e-mail, leads 100% validados). Prio 0 e janela de 14 dias porque
// essa audiência expira em 72h — validar depois não serve.
//
// O e-mail da sessão é o LOOK-ALIKE (letra duplicada, ver lib/email-lookalike),
// uma caixa que não existe por construção — validá-lo cru é crédito jogado
// fora (o 1º lote devolveu 89% 'no_mailbox', corretamente). Resolve pro real
// via checkout_email_pairs / leads.email_checkout antes de entrar na fila; o
// que não resolver entra como está (é quem digitou outro e-mail no checkout).
async function pickUnvalidated(limit) {
    const sql = `
        WITH cand AS (
            SELECT LOWER(COALESCE(p.email_original, l.email, cs.email)) AS email,
                   MAX(cs.created_at) AS seen, 0 AS prio
            FROM checkout_sessions cs
            LEFT JOIN checkout_email_pairs p ON LOWER(p.email_checkout) = LOWER(cs.email)
            LEFT JOIN LATERAL (
              -- sem ORDER BY: look-alike é determinístico (mesmo real p/ todos)
              -- e o ORDER BY created_at fazia o planner ignorar o índice.
              SELECT l.email FROM leads l
               WHERE LOWER(l.email_checkout) = LOWER(cs.email) LIMIT 1
            ) l ON TRUE
            WHERE cs.created_at > now() - interval '14 days'
              AND cs.email IS NOT NULL AND cs.email <> '' AND position('@' in cs.email) > 1
            GROUP BY 1
            UNION ALL
            SELECT LOWER(email) AS email, MAX(created_at) AS seen, 0 AS prio
            FROM transactions
            WHERE created_at > now() - interval '14 days'
              AND email IS NOT NULL AND email <> '' AND position('@' in email) > 1
            GROUP BY 1
            UNION ALL
            SELECT LOWER(email) AS email, MAX(created_at) AS seen, 1 AS prio
            FROM transactions
            WHERE status='approved' AND email IS NOT NULL AND email <> ''
              AND position('@' in email) > 1
            GROUP BY 1
            UNION ALL
            SELECT LOWER(email) AS email, MAX(created_at) AS seen, 2 AS prio
            FROM leads
            WHERE email IS NOT NULL AND email <> '' AND position('@' in email) > 1
            GROUP BY 1
            UNION ALL
            SELECT LOWER(email) AS email, MAX(created_at) AS seen, 2 AS prio
            FROM insta_stalker_leads
            WHERE email IS NOT NULL AND email <> '' AND position('@' in email) > 1
            GROUP BY 1
        ), dedup AS (
            SELECT email, MAX(seen) AS seen, MIN(prio) AS prio
            FROM cand GROUP BY email
        )
        SELECT d.email
        FROM dedup d
        LEFT JOIN email_validation ev ON ev.email = d.email
        WHERE ev.email IS NULL
        ORDER BY d.prio ASC, d.seen DESC NULLS LAST
        LIMIT ${parseInt(limit, 10)}`;
    const r = await pool.query(sql).catch((e) => {
        console.error('[hygiene] pickUnvalidated erro:', e.message);
        return { rows: [] };
    });
    return r.rows.map((x) => x.email);
}

async function runHygieneBatch() {
    if (!verifier.isConfigured()) return { skipped: 'no_api_key' };
    await verifier.ensureTable();
    const done = await validatedToday();
    const left = verifier.dailyMax() - done;
    if (left <= 0) return { skipped: 'daily_cap', done };
    const take = Math.min(batchSize(), left);
    const emails = await pickUnvalidated(take);
    if (emails.length === 0) return { checked: 0, note: 'nada novo pra validar' };
    const res = await verifier.validateBatch(emails);
    return res;
}

let running = false;
async function autoDriveHygiene() {
    if (running) return;
    running = true;
    try {
        const res = await runHygieneBatch();
        if (res && res.checked) {
            const by = res.byProvider ? ` [${Object.entries(res.byProvider).map(([k, v]) => `${k}:${v}`).join(', ')}]` : '';
            console.log(`[hygiene] validados ${res.checked} (ok=${res.sendable}, ruins=${res.notSendable})${by}`);
        } else if (res && res.skipped && res.skipped !== 'no_api_key') {
            console.log(`[hygiene] pausado: ${res.skipped}`);
        }
    } catch (e) {
        console.error('[hygiene] autoDrive erro:', e.message);
    } finally {
        running = false;
    }
}

function startAutoDrive() {
    if (!verifier.isConfigured()) {
        console.log('[hygiene] nenhum provedor de validação configurado — higiene de lista inativa');
        return;
    }
    const providers = verifier.activeProviders().map((p) => p.name).join(', ');
    const ms = gapMin() * 60 * 1000;
    console.log(`[hygiene] validação de lista ativa (${providers}): lote ${batchSize()} a cada ${gapMin()}min (teto ${verifier.dailyMax()}/dia)`);
    setInterval(autoDriveHygiene, ms);
    setTimeout(autoDriveHygiene, 15000);
}

module.exports = { runHygieneBatch, autoDriveHygiene, startAutoDrive };
