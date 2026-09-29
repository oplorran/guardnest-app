'use strict';

/**
 * Webhook do ActiveCampaign (eventos de entrada).
 *
 * O AC é usado de SAÍDA (empurramos contato/tag/lista pra disparar as
 * automações de recuperação). Este receptor fecha o laço na direção oposta:
 * quando alguém DESCADASTRA, dá BOUNCE ou marca SPAM numa automação do AC, a
 * gente reflete isso na MESMA tabela de supressão usada pelos disparos via
 * Resend (`resend_suppressions`) — assim o opt-out num canal vale no outro
 * (protege reputação e é o certo em compliance).
 *
 * O AC posta application/x-www-form-urlencoded, com o contato aninhado em
 * `contact[email]` etc. — por isso montamos com express.urlencoded({extended}).
 *
 * Verificação: o AC (v3) não assina o corpo. Usamos um token compartilhado na
 * query (?key=...) comparado a AC_WEBHOOK_TOKEN. Se a env não existir, aceita
 * sem verificar (ok pra começar).
 */

const pool = require('../database');
const acService = require('../services/activecampaign');
const emailTracking = require('../services/email-tracking');

let tableReady = false;
async function ensureTables() {
    if (tableReady) return;
    await pool.query(`CREATE TABLE IF NOT EXISTS ac_events (
        id BIGSERIAL PRIMARY KEY,
        event_type TEXT,
        contact_email TEXT,
        list_id TEXT,
        created_at TIMESTAMPTZ DEFAULT now(),
        raw JSONB
    )`).catch(() => {});
    await pool.query(`CREATE INDEX IF NOT EXISTS idx_ac_events_type_time ON ac_events (event_type, created_at DESC)`).catch(() => {});
    await pool.query(`CREATE INDEX IF NOT EXISTS idx_ac_events_email ON ac_events (lower(contact_email))`).catch(() => {});
    // Compartilhada com o webhook do Resend — cria se ainda não existir.
    await pool.query(`CREATE TABLE IF NOT EXISTS resend_suppressions (
        email TEXT PRIMARY KEY,
        reason TEXT,
        created_at TIMESTAMPTZ DEFAULT now()
    )`).catch(() => {});
    tableReady = true;
}

// Eventos do AC que significam "não mande mais e-mail pra essa pessoa".
const SUPPRESS_TYPES = new Set(['unsubscribe', 'bounce', 'hard_bounce', 'spam', 'spamcomplaint']);

// ─────────────────────────────────────────────────────────────────────────
// ENGAJAMENTO (abertura e clique) — o que faltava.
//
// Quase todo o disparo frio sai pelo AC: 90.157 envios em 7 dias contra 2.620
// pelo Resend. Só que deste webhook a gente só recebia descadastro e bounce, e
// o único sinal de abertura/clique vinha do NOSSO pixel, que cobre uma fração
// (7.402 linhas de rastreio contra ~80 mil envios da v4 na mesma semana). Com
// isso "abridor" e "clicador" eram amostra, não população — e justamente os dois
// motores que mais rendem por e-mail (clickers US$448 e insta-recovery US$823
// por mil pessoas, contra US$171 do #1 da v4) ficavam sem fila pra trabalhar.
//
// Aqui o evento do AC é gravado nas MESMAS tabelas que os segmentos já leem
// (`email_tracking` / `email_tracking_events`), então nenhuma query de audiência
// precisa mudar — a fila de abridor/clicador simplesmente passa a existir.
//
// Pré-requisito no painel do AC: marcar "Opens" e "Clicks" no mesmo webhook que
// já manda unsubscribe/bounce (hoje só esses dois chegam).
// Kill-switch: AC_ENGAGEMENT_INGEST=0.
const ENGAGE_TYPES = new Set(['open', 'click']);

// A qual e-mail nosso o evento pertence. O AC manda `campaignid`/`messageid`,
// mas traduzir isso exigiria unir as 6 tabelas de asset (que podem não existir
// ainda em banco novo). O último envio registrado pra essa pessoa acerta o caso
// normal — a pessoa abre o que acabou de receber — e nunca quebra.
async function envioMaisRecente(email) {
    const r = await pool.query(
        `SELECT category, language, email_num
           FROM email_dispatch_log
          WHERE lower(email) = lower($1) AND status = 'sent'
            AND sent_at > now() - interval '30 days'
          ORDER BY sent_at DESC
          LIMIT 1`,
        [email],
    );
    return r.rows[0] || null;
}

async function gravaEngajamento(type, email, body) {
    const envio = await envioMaisRecente(email);
    // Sem envio nosso nos últimos 30 dias não há a que atribuir (pode ser
    // automação nativa do AC, que não passa pelo email_dispatch_log).
    if (!envio) return false;
    const alvo = String(email).trim().toLowerCase();
    const num = Number(envio.email_num) || 1;
    if (type === 'open') {
        await emailTracking.recordOpenByEmail(
            alvo, envio.category, envio.language, num, null, 'ac-webhook', 'ac-webhook');
    } else {
        const url = body.link || body.url || body['link'] || null;
        await emailTracking.recordClickByEmail(
            alvo, envio.category, envio.language, num, url, null, 'ac-webhook', 'ac-webhook');
    }
    return true;
}

// O aviso do AC às vezes chega ANTES da marca da nossa faxina estar gravada:
// medido, 40 de 20.312 desligamentos vazaram com a marca aparecendo 2–3s depois
// da supressão. Como o 2xx já foi respondido antes de processar, dá pra esperar
// e reconferir. Descadastro de gente de verdade nunca tem marca, então a espera
// não engole opt-out legítimo — só custa alguns segundos pra decidir.
const MARCA_RECHECK_MS = parseInt(process.env.AC_SELF_RELEASE_RECHECK_MS || '8000', 10);

async function ehFaxinaNossa(email) {
    if (await acService.wasSelfRelease(email)) return true;
    if (MARCA_RECHECK_MS <= 0) return false;
    await new Promise((r) => setTimeout(r, MARCA_RECHECK_MS));
    return acService.wasSelfRelease(email);
}

async function handler(req, res) {
    // Verificação por token na query (?key=...), se configurado.
    const token = process.env.AC_WEBHOOK_TOKEN;
    if (token && String(req.query.key || '') !== String(token)) {
        return res.status(401).json({ error: 'invalid_token' });
    }

    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const type = String(body.type || '').toLowerCase().trim();
    const contact = body.contact && typeof body.contact === 'object' ? body.contact : {};
    const email = (contact.email || body['contact[email]'] || '').toString().trim();
    const listId = (body.list || contact.listid || null);

    // Responde rápido (o AC espera 2xx logo); persiste em seguida.
    res.json({ ok: true });
    try {
        await ensureTables();

        // Abertura/clique vão SÓ pras tabelas de rastreio. Guardar o cru aqui
        // também somaria ~10-15 mil linhas de JSONB por dia numa tabela que já
        // tem 195 mil — e não acrescentaria nada que o rastreio não tenha.
        const engajamento = ENGAGE_TYPES.has(type) && process.env.AC_ENGAGEMENT_INGEST !== '0';
        if (!engajamento) {
            await pool.query(
                `INSERT INTO ac_events (event_type, contact_email, list_id, raw) VALUES ($1,$2,$3,$4)`,
                // unsubscribe é ~45 mil/dia (o blast desinscreve depois de enviar) e ninguém lê o cru:
                // o painel só conta por tipo e dia. Guardar o body inteiro custava ~20 MB/dia.
                [type || null, email || null, listId ? String(listId) : null, type === 'unsubscribe' ? null : body],
            ).catch(() => {});
        } else if (email) {
            await gravaEngajamento(type, email, body)
                .catch((e) => console.error(`ac webhook ${type} store error:`, e.message));
        }

        if (email && SUPPRESS_TYPES.has(type)) {
            // O ciclo do blast desinscreve o contato logo após enviar, só pra
            // caber no limite do AC — e o AC avisa isso como `unsubscribe`.
            // Tratar essa limpeza como opt-out queimava ~9 mil endereços por
            // dia e impedia a sequência 2–6 de existir. Só o unsubscribe entra
            // nessa checagem: bounce e spam suprimem sempre.
            if (type === 'unsubscribe' && await ehFaxinaNossa(email)) {
                console.log(`↩️ AC webhook: unsubscribe é limpeza nossa, mantendo ${email} na base`);
            } else {
                await pool.query(
                    `INSERT INTO resend_suppressions (email, reason) VALUES (lower($1),$2)
                     ON CONFLICT (email) DO NOTHING`,
                    [email, `ac_${type}`],
                ).catch(() => {});
                console.log(`🧹 AC webhook: suprimido ${email} (${type})`);
            }
        }
    } catch (e) {
        console.error('ac webhook store error:', e.message);
    }
}

module.exports = { handler, ensureTables };
