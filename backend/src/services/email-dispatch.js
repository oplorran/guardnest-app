/**
 * Email Dispatch Service v2
 * 
 * Complete backend-managed email recovery pipeline:
 * 1. Pulls leads from PostgreSQL by category
 * 2. Adds contacts to ActiveCampaign + subscribes to list
 * 3. Sends Email 1 immediately via campaign_send (API v1)
 * 4. Schedules Emails 2-4 in the database
 * 5. Cron job processes scheduled emails at the right time
 * 6. After all 4 emails, removes contact from list (cleanup)
 */

const pool = require('../database');
const acService = require('./activecampaign');
const { AC_API_URL, AC_API_KEY } = require('../config');
const trackingService = require('./email-tracking');
const sesMailer = require('./ses-mailer');

// Quem já está em sent/scheduled não reentra. error/failed SIM — senão o
// bug da lista errada queimava o lead pra sempre.
// 'holdout' é bloqueante: quem foi sorteado pro grupo de controle tem que
// CONTINUAR sem receber. Se ele reentrasse no lote seguinte, receberia o e-mail
// mesmo assim e o grupo de controle deixaria de existir — a comparação viraria
// "quem recebeu tarde contra quem recebeu na hora".
const BLOCKING_DISPATCH = "('sent','scheduled','invalid','skipped','cancelled','holdout')";

// Quem entra na esteira de recusa. Isto era escrito à mão em quatro queries
// (duas de contagem, uma do painel, uma do disparo), e foi assim que 'rejected'
// — o cartão negado, o grupo de maior intenção — ficou de fora de todas elas
// sem ninguém ver. Uma constante só: mudar aqui muda o que o painel conta E o
// que sai, que antes podiam divergir.
//
// Crédito fica fora de propósito: recusa de recarga/upsell tem esteira própria
// (`credit_refusal`, instantânea, pelo Resend), com a copy certa. Sem este
// filtro a pessoa recebia a copy do funil por uma compra de crédito.
const RECUSA_STATUS = "('refunded', 'cancelled', 'chargeback', 'rejected')";

// "Chegou na tela de preço" — uma definição só, usada pela audiência do
// funnel_abandon E pelas três contagens do painel.
//
// Escrita à mão em cada lugar, ela divergiria na primeira correção: foi assim
// que a definição de checkout abandonado acabou em cinco lugares apontando pra
// um evento que o front não dispara mais. Aqui a divergência já apareceu no
// teste — o painel contava 65 pessoas em inglês e a fila real era 0.
//
// Quem viu preço é do price_abandon, que tem copy de objeção de preço em vez
// de "você abandonou seu relatório". Depende de `visitor_id_canon`, que é a
// ligação lead→comportamento (ver visitor-link.js).
const VIU_PRECO = `EXISTS (
    SELECT 1 FROM funnel_events e
    WHERE e.visitor_id = l.visitor_id_canon
      AND e.event_type = 'cta_view'
      AND e.created_at > NOW() - INTERVAL '96 hours'
)`;
const RECUSA_NAO_CREDITO = `(t.product IS NULL OR (
    t.product NOT ILIKE '%credit%'
    AND t.product NOT ILIKE '%crédit%'
    AND t.product NOT ILIKE '%console boost%'
))`;

// ─────────────────────────────────────────────────────────────────────────
// AUDIÊNCIA DE CHECKOUT ABANDONADO — uma definição só.
//
// Ela vivia escrita à mão em CINCO lugares (contagem EN, contagem ES, o laço
// de PT/FR, o painel e o disparo), todas apontando pra `funnel_events` casado
// por endereço de IP com o evento 'checkout_clicked'. Esse evento tem 382
// registros na história INTEIRA — o front praticamente não dispara — e casar
// por IP ainda perde celular, que rotaciona de IP.
//
// O preço disso, medido: em 30 dias 4.384 pessoas chegaram no checkout e não
// pagaram; o fluxo mandou QUATRO e-mails. E é o fluxo de maior conversão que
// existe aqui — US$5.615 por mil, contra US$151/mil de um blast de lista.
//
// A fonte certa é `checkout_sessions`, que grava o e-mail de quem chegou no
// checkout. Pela mesma janela de 72h ela devolve 1.319 pessoas.
// UMA passada em `leads` por sessão, via LATERAL. A versão anterior fazia três
// subconsultas correlacionadas (nome, telefone, idioma) e a query estourava o
// timeout: `leads` tem 174 mil linhas e o índice era em `email`, não em
// `lower(email)`, então cada LOWER() virava varredura completa — três vezes por
// sessão. Índice `idx_leads_email_lower` criado junto com esta mudança.
//
// O E-MAIL DA SESSÃO É O LOOK-ALIKE, NÃO O REAL. O funil manda ao checkout do
// processador uma variação determinística do e-mail (uma letra duplicada —
// ver lib/email-lookalike.js) pra que o reembolso 1-clique do processador caia
// numa caixa que ninguém lê. `checkout_sessions.email` é capturado do
// formulário do processador, então é essa caixa inexistente. Esta audiência
// usava `cs.email` cru: em 72h, 93% dos endereços tinham o par duplicado
// (contra 35% nos leads, a taxa natural) e o validador, quando finalmente os
// checou, devolveu 89% 'invalid/no_mailbox' — estava certo, a caixa não
// existe. Ou seja: a esteira de MAIOR conversão do sistema nunca mirou a
// pessoa; os poucos 'sent' eram quem digitou outro e-mail no checkout.
//
// `em` agora é o e-mail REAL, revertido por `checkout_email_pairs` (92% das
// sessões), `leads.email_checkout` e `insta_stalker_leads.email_checkout`
// (juntos 97%), com o próprio cs.email como último recurso. Medido no
// momento da correção: 1.694 dos 1.948 reais já estavam validados. Nome,
// telefone e idioma do funil passam a vir do lead REAL — antes o lead quase
// nunca casava (o look-alike não está em `leads.email`) e o idioma caía no
// locale do navegador, jogando francês em 'en'. Os três índices em
// lower(email_checkout) já existem.
const CHECKOUT_ABANDON_BASE = `
        SELECT r.em,
               COALESCE(NULLIF(lead.name, ''), split_part(r.em, '@', 1)) AS nome,
               NULLIF(lead.whatsapp, '') AS tel,
               -- Idioma do FUNIL, não do navegador: cs.language é locale
               -- ('hi_IN', 'de_DE', 'en-US'), então filtrar por ele sozinho
               -- deixaria de fora quase todo mundo do funil inglês. O lead
               -- sabe qual funil a pessoa viu; o locale entra só como reserva.
               COALESCE(
                 CASE WHEN lead.funnel_language IN ('en','es','pt','fr','it','de')
                      THEN lead.funnel_language END,
                 CASE
                   WHEN LOWER(COALESCE(cs.language,'')) LIKE 'es%' THEN 'es'
                   WHEN LOWER(COALESCE(cs.language,'')) LIKE 'pt%' THEN 'pt'
                   WHEN LOWER(COALESCE(cs.language,'')) LIKE 'fr%' THEN 'fr'
                   WHEN LOWER(COALESCE(cs.language,'')) LIKE 'it%' THEN 'it'
                   WHEN LOWER(COALESCE(cs.language,'')) LIKE 'de%' THEN 'de'
                   ELSE 'en'
                 END
               ) AS idioma,
               cs.created_at
        FROM checkout_sessions cs
        CROSS JOIN LATERAL (
          -- Sem ORDER BY de propósito: o look-alike é determinístico, então
          -- toda linha com o mesmo email_checkout tem o mesmo e-mail real, e
          -- um ORDER BY created_at LIMIT 1 fazia o planner varrer o índice de
          -- data em vez do de email_checkout (127ms × sessão = 24s, timeout).
          SELECT COALESCE(
            (SELECT LOWER(p.email_original) FROM checkout_email_pairs p
              WHERE LOWER(p.email_checkout) = LOWER(cs.email) LIMIT 1),
            (SELECT LOWER(l.email) FROM leads l
              WHERE LOWER(l.email_checkout) = LOWER(cs.email) LIMIT 1),
            (SELECT LOWER(l.email) FROM insta_stalker_leads l
              WHERE LOWER(l.email_checkout) = LOWER(cs.email) LIMIT 1),
            LOWER(cs.email)
          ) AS em
        ) r
        LEFT JOIN LATERAL (
          SELECT l.name, l.whatsapp, l.funnel_language
          FROM leads l
          WHERE LOWER(l.email) = r.em
          ORDER BY l.created_at DESC
          LIMIT 1
        ) lead ON TRUE
        WHERE cs.email IS NOT NULL AND cs.email <> ''
          AND cs.created_at > NOW() - INTERVAL '72 hours'
          AND cs.sale_is_approved IS NOT TRUE`;

// Exclusões da audiência acima. `idioma` e `categoria` chegam como texto de
// placeholder ($1/$2) ou literal, porque a contagem do painel e o disparo
// parametrizam de formas diferentes.
function checkoutAbandonExclusoes(idioma, categoria) {
    return `NOT EXISTS (
        SELECT 1 FROM transactions t
        WHERE LOWER(t.email) = s.em AND LOWER(t.status) IN ('approved','paid','completed')
      )
      AND NOT EXISTS (
        SELECT 1 FROM email_dispatch_log d
        WHERE d.email = s.em AND d.category = ${categoria} AND d.language = ${idioma}
          AND d.email_num = 1 AND d.status IN ${BLOCKING_DISPATCH}
      )
      -- Quem teve o pagamento RECUSADO pertence aos fluxos de recusa, não a
      -- este. Sem esta linha a pessoa recebe "você esqueceu o checkout" e "seu
      -- pagamento falhou" no mesmo dia, e um desmente o outro.
      AND NOT EXISTS (
        SELECT 1 FROM email_dispatch_log d2
        WHERE d2.email = s.em AND d2.status = 'sent'
          AND d2.category IN ('sale_cancelled','credit_refusal','upsell_refusal')
          AND d2.sent_at > NOW() - INTERVAL '7 days'
      )
      AND ${require('./blast-guard').hygieneClause('s.em')}`;
}

// Descadastro/bounce não muda com retry: marca como 'invalid' (bloqueante) pra
// não reentrar a cada tick.
function isPermanentRefusal(msg) {
  return /not to receive|unsubscrib|does not exist|no longer|invalid email|bad email|hard bounce|bounce/i.test(String(msg || ''));
}

// Endereço que o AC nunca vai aceitar (ponto duplo, ponto no fim, sem TLD...).
// Sem isto o lead falha no sync, grava 'error' (não bloqueante) e volta no lote
// seguinte pra sempre — foi o loop infinito de 20/08.
function isSendableEmail(email) {
  const s = String(email || '').trim();
  if (s.length < 6 || s.length > 254) return false;
  if (/[\s,"':;()\[\]\\]/.test(s)) return false;
  if (s.includes('..')) return false;
  if (/[.@-]$/.test(s)) return false;
  if ((s.match(/@/g) || []).length !== 1) return false;
  const [local, domain] = s.split('@');
  if (!local || !domain) return false;
  if (local.startsWith('.') || domain.startsWith('.') || domain.startsWith('-')) return false;
  return /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*\.[a-z]{2,}$/i.test(domain);
}

// ==================== CAMPAIGN MAPPING ====================
// Maps category_language_emailNumber to campaign and message IDs
const CAMPAIGN_MAP = {
  'checkout_abandon_en_1': { campaignId: 191, messageId: 256 },
  'checkout_abandon_en_2': { campaignId: 192, messageId: 257 },
  'checkout_abandon_en_3': { campaignId: 193, messageId: 258 },
  'checkout_abandon_en_4': { campaignId: 194, messageId: 259 },
  'checkout_abandon_es_1': { campaignId: 195, messageId: 260 },
  'checkout_abandon_es_2': { campaignId: 196, messageId: 261 },
  'checkout_abandon_es_3': { campaignId: 197, messageId: 262 },
  'checkout_abandon_es_4': { campaignId: 198, messageId: 263 },
  'sale_cancelled_en_1': { campaignId: 199, messageId: 264 },
  'sale_cancelled_en_2': { campaignId: 200, messageId: 265 },
  'sale_cancelled_en_3': { campaignId: 201, messageId: 266 },
  'sale_cancelled_en_4': { campaignId: 202, messageId: 267 },
  'sale_cancelled_es_1': { campaignId: 203, messageId: 268 },
  'sale_cancelled_es_2': { campaignId: 204, messageId: 269 },
  'sale_cancelled_es_3': { campaignId: 205, messageId: 270 },
  'sale_cancelled_es_4': { campaignId: 206, messageId: 271 },
  'funnel_abandon_en_1': { campaignId: 207, messageId: 272 },
  'funnel_abandon_en_2': { campaignId: 208, messageId: 273 },
  'funnel_abandon_en_3': { campaignId: 209, messageId: 274 },
  'funnel_abandon_en_4': { campaignId: 210, messageId: 275 },
  'funnel_abandon_es_1': { campaignId: 211, messageId: 276 },
  'funnel_abandon_es_2': { campaignId: 212, messageId: 277 },
  'funnel_abandon_es_3': { campaignId: 213, messageId: 278 },
  'funnel_abandon_es_4': { campaignId: 214, messageId: 279 },
};

// Email schedule: delay in hours after initial dispatch for each email
const EMAIL_SCHEDULE = {
  1: 0,       // Immediately
  2: 24,      // 1 day later
  3: 72,      // 3 days later (2 days after email 2)
  4: 120,     // 5 days later (2 days after email 3)
};

// Quantos e-mails a esteira tem. Quatro é o padrão das esteiras vindas da AC;
// o `price_abandon` tem três porque a copy dele derruba três objeções e um
// quarto toque só repetiria a terceira. Sem isto o agendador criava a linha do
// e-mail 4 mesmo sem copy, e ela ficaria 'scheduled' pra sempre — poluindo a
// contagem de agendados e a medição da esteira.
const ULTIMO_EMAIL = { price_abandon: 3 };
function ultimoEmailDa(categoria) {
  return ULTIMO_EMAIL[categoria] || 4;
}

// O sorteio do grupo de controle vive no blast-guard porque as esteiras e os
// disparos de lista têm que sortear IGUAL. Ver o bloco lá pra o motivo de o
// default ser zero e de a categoria entrar na semente.
const { emControle } = require('./blast-guard');

// Cleanup: 48 hours after email 4
const CLEANUP_DELAY_HOURS = 168; // 7 days after dispatch

// ==================== DISPATCH STATUS ====================
let dispatchStatus = {
  running: false,
  category: null,
  language: null,
  total: 0,
  processed: 0,
  success: 0,
  failed: 0,
  startedAt: null,
  lastUpdate: null,
  errors: [],
  batchId: null
};

// ==================== AC API v1 (GET) ====================

async function acApiV1Get(action, params = {}) {
  if (!AC_API_URL || !AC_API_KEY) {
    throw new Error('AC_API_URL or AC_API_KEY not configured');
  }

  const queryParams = new URLSearchParams({
    api_key: AC_API_KEY,
    api_action: action,
    api_output: 'json',
    ...params
  });

  const url = `${AC_API_URL}/admin/api.php?${queryParams.toString()}`;

  const response = await fetch(url, { method: 'GET' });
  const text = await response.text();
  try { return JSON.parse(text); }
  catch { return { result_code: 0, result_message: text.slice(0, 240) }; }
}

const campaignListCache = {};

async function getCampaignListIds(campaignId) {
  if (campaignListCache[campaignId]) return campaignListCache[campaignId];
  const ids = new Set();
  try {
    const view = await acApiV1Get('campaign_view', { id: String(campaignId) });
    if (view && typeof view === 'object') {
      if (view.listslist) {
        String(view.listslist).split(/[,\s]+/).filter(Boolean).forEach((x) => ids.add(String(x)));
      }
      for (const [k] of Object.entries(view)) {
        const m = String(k).match(/^p\[(\d+)\]$/);
        if (m) ids.add(m[1]);
      }
    }
  } catch (e) {
    console.error(`📧 campaign_view ${campaignId}:`, e.message);
  }
  try {
    const v3 = await acService.apiRequest('GET', `campaignLists?filters[campaignid]=${campaignId}&limit=50`);
    const rows = v3?.campaignLists || v3?.campaignlists || [];
    for (const row of rows) {
      if (row.list) ids.add(String(row.list));
    }
  } catch (_) { /* optional */ }
  const arr = [...ids];
  campaignListCache[campaignId] = arr;
  console.log(`📧 Campaign ${campaignId} lists: ${arr.join(',') || '(none)'}`);
  return arr;
}

async function subscribeContactForCampaign(contactId, category, language, emailNum) {
  const key = `${category}_${language}_${emailNum}`;
  const campaign = CAMPAIGN_MAP[key];
  if (!campaign) throw new Error(`No campaign found for key: ${key}`);

  let listIds = await getCampaignListIds(campaign.campaignId);
  if (!listIds.length) {
    const eventType = category === 'checkout_abandon' ? 'checkout_abandoned'
      : category === 'sale_cancelled' ? 'sale_cancelled' : 'lead_captured';
    const listMapping = acService.LIST_MAP[eventType];
    if (listMapping && listMapping[language]) {
      const lid = await acService.getOrCreateList(listMapping[language]);
      if (lid) listIds = [String(lid)];
    }
  }
  let ok = false;
  for (const lid of listIds) {
    if (await acService.subscribeToList(contactId, lid)) ok = true;
  }
  if (!ok) {
    throw new Error(`subscribeToList failed campaign=${campaign.campaignId} lists=${listIds.join(',') || 'empty'}`);
  }
  await new Promise((r) => setTimeout(r, 400));
  return listIds;
}

async function fetchMessageHtml(messageId) {
  if (!messageId) return null;
  try {
    const msg = await acApiV1Get('message_view', { id: String(messageId) });
    return msg?.html || msg?.message || null;
  } catch (_) { return null; }
}

// ==================== SEND EMAIL VIA CAMPAIGN_SEND ====================

async function sendCampaignEmail(email, category, language, emailNum, opts = {}) {
  const key = `${category}_${language}_${emailNum}`;
  const campaign = CAMPAIGN_MAP[key];

  // Esteira sem campanha na ActiveCampaign é legítima desde que a copy exista
  // aqui no repositório: é o caso do `price_abandon`, que nasceu fora da AC e
  // só sai pelo Resend. O que não pode existir é chave sem campanha E sem copy
  // — aí não há e-mail nenhum pra mandar, e falhar alto é melhor que gravar
  // 'sent' de um envio que não aconteceu.
  const copyPropria = require('./copy-esteiras').pega(category, language, emailNum);
  if (!campaign && !copyPropria) {
    throw new Error(`No campaign found for key: ${key}`);
  }

  // Blocklist global E validação, conferidas AQUI — que é o único ponto de
  // envio por destinatário.
  //
  // A blocklist já era checada; a validação não era, e por isso vazava. As
  // queries de audiência filtram por `hygieneClause` no instante em que a lista
  // nasce, mas a lista é uma fotografia e o lote leva horas pra drenar. Em 30
  // dias isso mandou 877 e-mails de funnel_abandon e 109 de sale_cancelled pra
  // endereço que a nossa própria tabela já tinha marcado como inexistente —
  // 390 pessoas recebendo 2,2 e-mails cada, todos em caixa morta.
  //
  // Bounce assim não é desperdício de envio, é reputação: é o número que já
  // suspendeu a conta do Resend uma vez, e a AC é hoje o único caminho do
  // marketing.
  try {
    const guard = require('./blast-guard');
    if (guard.idiomaPausado(language, category)) {
      return { result_code: 1, result_message: 'skipped_lang_paused', via: 'paused', skipped: true };
    }
    const veto = await guard.bloqueado(email);
    if (veto) {
      return { result_code: 1, result_message: `skipped_${veto}`, via: 'blocked', skipped: true };
    }
  } catch (_e) { /* fail-open: falha de banco não trava a esteira */ }

  // ── Resend primeiro, AC como reserva ──────────────────────────────────
  // A esteira toda vai migrar pro Resend, mas migra pela capacidade, não por
  // data: os domínios estão em aquecimento e o roteador é quem sabe se cabe
  // hoje (ver email-router.js). Aqui é o único ponto de envio por
  // destinatário, então é onde a decisão entra.
  //
  // Duas coisas fazem isso ser seguro de ligar: a copy agora está no
  // repositório (copy-esteiras.js — antes ela só existia dentro da AC, e era
  // por isso que não dava pra trocar de provedor), e QUALQUER falha no Resend
  // cai no caminho da AC logo abaixo, sem o lead perder o e-mail. Motivos
  // comuns de cair: sem cota no aquecimento, endereço não validado enquanto o
  // domínio é jovem, ou o e-mail está em `resend_suppressions`.
  try {
    const router = require('./email-router');
    const decisao = await router.decide(category, 1);
    if (decisao.provedor === 'resend' || decisao.provedor === 'parcial') {
      // O alvo entra na copy só aqui, no caminho do Resend. Pela AC o HTML mora
      // lá dentro e o campaign_send não aceita variável por destinatário — o
      // dado só existe pra quem sai por este lado, e é uma razão a mais pra
      // esteira migrar.
      let alvo = null;
      try {
        alvo = await require('./dados-alvo').carrega(pool, email);
      } catch (_e) { /* copy cai no texto neutro; e-mail sai igual */ }
      const pronto = require('./copy-esteiras').renderiza(category, language, emailNum, { email, nome: opts.name, alvo });
      if (pronto) {
        const resendBlast = require('./resend-blast');
        const r = await resendBlast.sendBlast({
          to: email,
          subject: pronto.subject,
          html: pronto.html,
          text: pronto.text,
          headers: pronto.headers,
          language,
          emailNum,
          category,
        });
        if (r.sent) {
          return { result_code: 1, result_message: 'sent_via_resend', via: 'resend', dominio: r.from || null };
        }
        // Recusa por QUALIDADE (nunca validado / inválido) ou SUPRESSÃO não cai
        // pra AC. Cair seria furo: entrega pelo outro provedor exatamente o
        // endereço que o piso do Resend recusou, e foi isso que encheu a AC de
        // bounce duro. O chamador decide pelo motivo — nunca_validado reentra
        // (volta quando o validador de fundo checar), invalid/suppressed saem.
        if (r.reason === 'suppressed' || r.reason === 'nunca_validado' || r.reason === 'invalid') {
          return { result_code: 0, result_message: r.reason, via: 'nenhum' };
        }
        console.log(`📧 ${key} ${email}: Resend não enviou (${r.reason}) — indo pela AC`);
      }
    }
  } catch (err) {
    console.log(`📧 ${key} ${email}: roteador falhou (${err.message}) — indo pela AC`);
  }

  // Esteira que só existe aqui não tem pra onde cair: a AC não conhece a
  // campanha. Devolve erro NÃO bloqueante (o lead reentra no lote seguinte) em
  // vez de estourar, senão uma queda momentânea do Resend derrubaria o laço do
  // auto-dispatch inteiro por causa de uma categoria.
  if (!campaign) {
    return { result_code: 0, result_message: 'resend_indisponivel_sem_campanha_ac', via: 'nenhum' };
  }

  const result = await acApiV1Get('campaign_send', {
    email: email,
    campaignid: campaign.campaignId,
    messageid: 0,
    type: 'mime',
    action: 'send',
  });

  if (result.result_code === 1) return result;

  const errMsg = result.result_message || JSON.stringify(result);
  if (sesMailer.isConfigured()) {
    const html = await fetchMessageHtml(campaign.messageId);
    if (html) {
      const ses = await sesMailer.sendSesEmail({
        to: email,
        subject: opts.subject || `ZapSpy.ai`,
        html,
        name: opts.name,
      });
      if (ses.sent) {
        console.log(`📧 SES fallback sent ${email} (${key})`);
        return { result_code: 1, result_message: 'sent_via_ses', via: 'ses' };
      }
    }
  }
  throw new Error(`campaign_send failed: ${errMsg}`);
}

// ==================== DATABASE TABLE ====================
async function ensureDispatchTable() {
  // Create table if not exists, then safely add UNIQUE constraint if missing
  // NEVER drop the table - dispatch_log data must persist across deploys
  await pool.queryRetry(`
    CREATE TABLE IF NOT EXISTS email_dispatch_log (
      id SERIAL PRIMARY KEY,
      email VARCHAR(255) NOT NULL,
      category VARCHAR(50) NOT NULL,
      language VARCHAR(10) NOT NULL,
      email_num INTEGER NOT NULL DEFAULT 1,
      status VARCHAR(20) DEFAULT 'scheduled',
      batch_id VARCHAR(100),
      ac_contact_id VARCHAR(50),
      scheduled_for TIMESTAMP,
      sent_at TIMESTAMP,
      dispatched_at TIMESTAMP DEFAULT NOW(),
      cleaned_up BOOLEAN DEFAULT FALSE,
      cleanup_at TIMESTAMP,
      created_at TIMESTAMP DEFAULT NOW()
    );
  `);

  // Add UNIQUE constraint if missing (safe - won't error if already exists)
  try {
    const check = await pool.queryRetry(`
      SELECT constraint_name FROM information_schema.table_constraints 
      WHERE table_name = 'email_dispatch_log' AND constraint_type = 'UNIQUE'
    `);
    if (check.rows.length === 0) {
      console.log('📧 Adding UNIQUE constraint to email_dispatch_log...');
      // Remove duplicates first (keep the latest entry)
      await pool.queryRetry(`
        DELETE FROM email_dispatch_log a USING email_dispatch_log b
        WHERE a.id < b.id 
        AND a.email = b.email AND a.category = b.category 
        AND a.language = b.language AND a.email_num = b.email_num
      `);
      await pool.queryRetry(`
        ALTER TABLE email_dispatch_log 
        ADD CONSTRAINT email_dispatch_log_email_category_language_email_num_key 
        UNIQUE (email, category, language, email_num)
      `);
      console.log('✅ UNIQUE constraint added successfully');
    }
  } catch (e) {
    console.log('📧 UNIQUE constraint already exists or could not be added:', e.message);
  }

  // Ensure indexes exist
  await pool.queryRetry(`
    CREATE INDEX IF NOT EXISTS idx_dispatch_status ON email_dispatch_log(status);
    CREATE INDEX IF NOT EXISTS idx_dispatch_scheduled ON email_dispatch_log(status, scheduled_for);
    CREATE INDEX IF NOT EXISTS idx_dispatch_cleanup ON email_dispatch_log(cleaned_up, dispatched_at);
    CREATE INDEX IF NOT EXISTS idx_dispatch_batch ON email_dispatch_log(batch_id);
  `);

  // Toda seleção de audiência e a atribuição de vendas cruzam por LOWER(email),
  // que o índice UNIQUE (email, ...) não atende — sem este funcional o Postgres
  // varre a tabela inteira, e ela cresce ~110k linhas/dia.
  await pool.queryRetry(`
    CREATE INDEX IF NOT EXISTS idx_dispatch_email_lower ON email_dispatch_log(LOWER(email));
    CREATE INDEX IF NOT EXISTS idx_dispatch_cat_lang_num_status
      ON email_dispatch_log(category, language, email_num, status);
  `);
}

// ==================== LEAD COUNT QUERIES ====================

async function getLeadCounts() {
  try {
    // Checkout Abandoned EN
    const checkoutEN = await pool.queryRetry(`
      SELECT COUNT(DISTINCT s.em) as count
      FROM (${CHECKOUT_ABANDON_BASE}) s
      WHERE s.idioma = 'en'
      AND ${checkoutAbandonExclusoes("'en'", "'checkout_abandon'")}
    `);

    // Checkout Abandoned ES
    const checkoutES = await pool.queryRetry(`
      SELECT COUNT(DISTINCT s.em) as count
      FROM (${CHECKOUT_ABANDON_BASE}) s
      WHERE s.idioma = 'es'
      AND ${checkoutAbandonExclusoes("'es'", "'checkout_abandon'")}
    `);

    // Sale Cancelled EN
    const cancelledEN = await pool.queryRetry(`
      SELECT COUNT(DISTINCT t.email) as count
      FROM transactions t
      WHERE t.status IN ${RECUSA_STATUS} AND ${RECUSA_NAO_CREDITO}
      AND t.created_at > NOW() - INTERVAL '14 days'
      AND t.email IS NOT NULL AND t.email != ''
      AND t.funnel_language = 'en'
      AND NOT EXISTS (
        SELECT 1 FROM transactions t2 WHERE t2.email = t.email AND t2.status = 'approved'
      )
      AND NOT EXISTS (
        SELECT 1 FROM email_dispatch_log d 
        WHERE d.email = t.email AND d.category = 'sale_cancelled' AND d.language = 'en' AND d.email_num = 1 AND d.status IN ${BLOCKING_DISPATCH}
      )
    `);

    // Sale Cancelled ES
    const cancelledES = await pool.queryRetry(`
      SELECT COUNT(DISTINCT t.email) as count
      FROM transactions t
      WHERE t.status IN ${RECUSA_STATUS} AND ${RECUSA_NAO_CREDITO}
      AND t.created_at > NOW() - INTERVAL '14 days'
      AND t.email IS NOT NULL AND t.email != ''
      AND t.funnel_language = 'es'
      AND NOT EXISTS (
        SELECT 1 FROM transactions t2 WHERE t2.email = t.email AND t2.status = 'approved'
      )
      AND NOT EXISTS (
        SELECT 1 FROM email_dispatch_log d 
        WHERE d.email = t.email AND d.category = 'sale_cancelled' AND d.language = 'es' AND d.email_num = 1 AND d.status IN ${BLOCKING_DISPATCH}
      )
    `);

    // Funnel Abandon EN
    const funnelEN = await pool.queryRetry(`
      SELECT COUNT(DISTINCT l.email) as count
      FROM leads l
      WHERE l.email IS NOT NULL AND l.email != ''
      AND l.funnel_language = 'en'
      AND l.created_at > NOW() - INTERVAL '48 hours'
      AND NOT EXISTS (
        SELECT 1 FROM transactions t WHERE t.email = l.email AND t.status = 'approved'
      )
      -- Quem chegou no CHECKOUT é do checkout_abandon, que converte 67% mais
      -- (US$5.615 por mil contra US$3.369). Esta exclusão existia, mas olhava
      -- 'checkout_clicked' no funnel_events casado por IP — um evento com 382
      -- registros na história inteira. Ou seja, não excluía ninguém, e o lead
      -- quente levava a copy genérica em vez da do checkout.
      AND NOT EXISTS (
        SELECT 1 FROM checkout_sessions cs
        WHERE LOWER(cs.email) IN (LOWER(l.email), LOWER(l.email_checkout))
          AND cs.created_at > NOW() - INTERVAL '72 hours'
      )
      -- Mesma exclusão da audiência: sem ela o painel conta gente que o
      -- disparo não manda (medido: contava 65 em inglês, fila real 0).
      AND NOT ${VIU_PRECO}
      AND NOT EXISTS (
        SELECT 1 FROM email_dispatch_log d 
        WHERE d.email = l.email AND d.category = 'funnel_abandon' AND d.language = 'en' AND d.email_num = 1 AND d.status IN ${BLOCKING_DISPATCH}
      )
    `);

    // Funnel Abandon ES
    const funnelES = await pool.queryRetry(`
      SELECT COUNT(DISTINCT l.email) as count
      FROM leads l
      WHERE l.email IS NOT NULL AND l.email != ''
      AND l.funnel_language = 'es'
      AND l.created_at > NOW() - INTERVAL '48 hours'
      AND NOT EXISTS (
        SELECT 1 FROM transactions t WHERE t.email = l.email AND t.status = 'approved'
      )
      -- Quem chegou no CHECKOUT é do checkout_abandon, que converte 67% mais
      -- (US$5.615 por mil contra US$3.369). Esta exclusão existia, mas olhava
      -- 'checkout_clicked' no funnel_events casado por IP — um evento com 382
      -- registros na história inteira. Ou seja, não excluía ninguém, e o lead
      -- quente levava a copy genérica em vez da do checkout.
      AND NOT EXISTS (
        SELECT 1 FROM checkout_sessions cs
        WHERE LOWER(cs.email) IN (LOWER(l.email), LOWER(l.email_checkout))
          AND cs.created_at > NOW() - INTERVAL '72 hours'
      )
      -- Mesma exclusão da audiência: sem ela o painel conta gente que o
      -- disparo não manda (medido: contava 65 em inglês, fila real 0).
      AND NOT ${VIU_PRECO}
      AND NOT EXISTS (
        SELECT 1 FROM email_dispatch_log d 
        WHERE d.email = l.email AND d.category = 'funnel_abandon' AND d.language = 'es' AND d.email_num = 1 AND d.status IN ${BLOCKING_DISPATCH}
      )
    `);

    // Demais idiomas (same queries, different language filter). Tem que cobrir
    // todo idioma do auto-dispatch: o laço lá trata `counts[cat][lang]`
    // ausente como zero e PULA o idioma — foi assim que 'de' ficaria fora
    // mesmo listado em AUTO_DISPATCH_LANGUAGES.
    const ptFrCounts = {};
    const outros = Array.from(new Set(['pt', 'fr', ...AUTO_DISPATCH_LANGUAGES]))
      .filter((l) => l !== 'en' && l !== 'es');
    for (const lang of outros) {
      const checkoutLang = await pool.queryRetry(`
        SELECT COUNT(DISTINCT s.em) as count
        FROM (${CHECKOUT_ABANDON_BASE}) s
        WHERE s.idioma = $1
        AND ${checkoutAbandonExclusoes('$1', "'checkout_abandon'")}
      `, [lang]);
      const cancelledLang = await pool.queryRetry(`
        SELECT COUNT(DISTINCT t.email) as count FROM transactions t
        WHERE t.status IN ${RECUSA_STATUS} AND ${RECUSA_NAO_CREDITO} AND t.email IS NOT NULL AND t.email != ''
        AND t.funnel_language = $1
        AND NOT EXISTS (SELECT 1 FROM transactions t2 WHERE t2.email = t.email AND t2.status = 'approved')
        AND NOT EXISTS (SELECT 1 FROM email_dispatch_log d WHERE d.email = t.email AND d.category = 'sale_cancelled' AND d.language = $1 AND d.email_num = 1 AND d.status IN ${BLOCKING_DISPATCH})
      `, [lang]);
      const funnelLang = await pool.queryRetry(`
        SELECT COUNT(DISTINCT l.email) as count FROM leads l
        WHERE l.email IS NOT NULL AND l.email != '' AND l.funnel_language = $1
        AND NOT EXISTS (SELECT 1 FROM transactions t WHERE t.email = l.email AND t.status = 'approved')
        AND NOT EXISTS (SELECT 1 FROM checkout_sessions cs WHERE LOWER(cs.email) IN (LOWER(l.email), LOWER(l.email_checkout)) AND cs.created_at > NOW() - INTERVAL '72 hours')
        AND NOT ${VIU_PRECO}
        AND NOT EXISTS (SELECT 1 FROM email_dispatch_log d WHERE d.email = l.email AND d.category = 'funnel_abandon' AND d.language = $1 AND d.email_num = 1 AND d.status IN ${BLOCKING_DISPATCH})
      `, [lang]);
      ptFrCounts[lang] = {
        checkout: parseInt(checkoutLang.rows[0]?.count || 0),
        cancelled: parseInt(cancelledLang.rows[0]?.count || 0),
        funnel: parseInt(funnelLang.rows[0]?.count || 0),
      };
    }

    const porIdioma = (campo) => Object.fromEntries(
      Object.entries(ptFrCounts).map(([l, c]) => [l, c[campo]])
    );
    return {
      checkout_abandon: {
        en: parseInt(checkoutEN.rows[0]?.count || 0),
        es: parseInt(checkoutES.rows[0]?.count || 0),
        ...porIdioma('checkout'),
      },
      sale_cancelled: {
        en: parseInt(cancelledEN.rows[0]?.count || 0),
        es: parseInt(cancelledES.rows[0]?.count || 0),
        ...porIdioma('cancelled'),
      },
      funnel_abandon: {
        en: parseInt(funnelEN.rows[0]?.count || 0),
        es: parseInt(funnelES.rows[0]?.count || 0),
        ...porIdioma('funnel'),
      }
    };
  } catch (error) {
    console.error('Error getting lead counts:', error.message);
    throw error;
  }
}

// ==================== RE-DISPATCH COUNTS ====================

async function getRedispatchCounts(minDaysAgo = 30) {
  try {
    const interval = `${minDaysAgo} days`;

    const categories = ['checkout_abandon', 'sale_cancelled', 'funnel_abandon'];
    const languages = ['en', 'es'];
    const result = {};

    for (const cat of categories) {
      result[cat] = {};
      for (const lang of languages) {
        const q = await pool.queryRetry(`
          SELECT COUNT(DISTINCT d.email) as count
          FROM email_dispatch_log d
          WHERE d.category = $1 AND d.language = $2 AND d.email_num = 1
          AND d.dispatched_at < NOW() - INTERVAL '${interval}'
          AND NOT EXISTS (
            SELECT 1 FROM transactions t WHERE t.email = d.email AND t.status = 'approved'
          )
          AND NOT EXISTS (
            SELECT 1 FROM email_dispatch_log d2
            WHERE d2.email = d.email AND d2.category = $1 AND d2.language = $2 AND d2.email_num = 1
            AND d2.dispatched_at >= NOW() - INTERVAL '${interval}'
          )
        `, [cat, lang]);
        result[cat][lang] = parseInt(q.rows[0]?.count || 0);
      }
    }

    return result;
  } catch (error) {
    console.error('Error getting redispatch counts:', error.message);
    throw error;
  }
}

// ==================== PREPARE RE-DISPATCH ====================

async function prepareRedispatch(category, language, minDaysAgo = 30) {
  try {
    const interval = `${minDaysAgo} days`;

    const result = await pool.queryRetry(`
      DELETE FROM email_dispatch_log
      WHERE email IN (
        SELECT DISTINCT d.email
        FROM email_dispatch_log d
        WHERE d.category = $1 AND d.language = $2 AND d.email_num = 1
        AND d.dispatched_at < NOW() - INTERVAL '${interval}'
        AND NOT EXISTS (
          SELECT 1 FROM transactions t WHERE t.email = d.email AND t.status = 'approved'
        )
        AND NOT EXISTS (
          SELECT 1 FROM email_dispatch_log d2
          WHERE d2.email = d.email AND d2.category = $1 AND d2.language = $2 AND d2.email_num = 1
          AND d2.dispatched_at >= NOW() - INTERVAL '${interval}'
        )
      )
      AND category = $1 AND language = $2
    `, [category, language]);

    const cleared = result.rowCount || 0;
    console.log(`🔄 Re-dispatch: Cleared ${cleared} dispatch logs for ${category}/${language} (older than ${minDaysAgo} days)`);
    return { cleared };
  } catch (error) {
    console.error('Error preparing redispatch:', error.message);
    throw error;
  }
}

// ==================== GET LEADS FOR DISPATCH ====================

async function getLeadsForDispatch(category, language, limit = 500) {
  let query;

  if (category === 'checkout_abandon') {
    // Fonte: checkout_sessions, que grava o e-mail de quem chegou no checkout.
    //
    // Antes esta audiência era `leads` casado com `funnel_events` pelo
    // ENDEREÇO DE IP, exigindo o evento 'checkout_clicked'. Dois furos
    // somados: o evento existe 382 vezes na história INTEIRA (o front
    // praticamente não dispara), e casar por IP perde celular, que rotaciona.
    //
    // O resultado medido: em 30 dias, 4.384 pessoas chegaram no checkout e não
    // pagaram, e o fluxo mandou 4 e-mails. Não 4%, quatro. E é o fluxo de MAIOR
    // conversão do sistema — US$5.615 por mil, contra US$151/mil do blast de
    // lista. Era o melhor cano do negócio, entupido.
    //
    // A mesma audiência pelo checkout_sessions dá 1.319 pessoas em 72h.
    query = `
      SELECT DISTINCT ON (em) em AS email, nome AS name, tel AS phone
      FROM (${CHECKOUT_ABANDON_BASE}) s
      WHERE s.idioma = $1
      AND ${checkoutAbandonExclusoes('$1', '$2')}
      ORDER BY s.em, s.created_at DESC
      LIMIT $3
    `;
  } else if (category === 'sale_cancelled') {
    query = `
      SELECT DISTINCT ON (t.email) t.email, t.name, t.phone
      FROM transactions t
      WHERE t.status IN ${RECUSA_STATUS} AND ${RECUSA_NAO_CREDITO}
      AND t.created_at > NOW() - INTERVAL '14 days'
      AND t.email IS NOT NULL AND t.email != ''
      AND t.funnel_language = $1
      AND NOT EXISTS (
        SELECT 1 FROM transactions t2 WHERE t2.email = t.email AND t2.status = 'approved'
      )
      AND NOT EXISTS (
        SELECT 1 FROM email_dispatch_log d 
        WHERE d.email = t.email AND d.category = $2 AND d.language = $1 AND d.email_num = 1 AND d.status IN ${BLOCKING_DISPATCH}
      )
      AND NOT EXISTS (
        SELECT 1 FROM global_blocks gb WHERE gb.active = true AND gb.email IS NOT NULL AND LOWER(gb.email) = LOWER(t.email)
      )
      ORDER BY t.email, t.created_at DESC
      LIMIT $3
    `;
  } else if (category === 'funnel_abandon') {
    query = `
      SELECT DISTINCT ON (l.email) l.email, l.name, l.whatsapp as phone
      FROM leads l
      WHERE l.email IS NOT NULL AND l.email != ''
      AND l.funnel_language = $1
      AND l.created_at > NOW() - INTERVAL '48 hours'
      AND NOT EXISTS (
        SELECT 1 FROM transactions t WHERE t.email = l.email AND t.status = 'approved'
      )
      -- Quem chegou no CHECKOUT é do checkout_abandon, que converte 67% mais
      -- (US$5.615 por mil contra US$3.369). Esta exclusão existia, mas olhava
      -- 'checkout_clicked' no funnel_events casado por IP — um evento com 382
      -- registros na história inteira. Ou seja, não excluía ninguém, e o lead
      -- quente levava a copy genérica em vez da do checkout.
      AND NOT EXISTS (
        SELECT 1 FROM checkout_sessions cs
        WHERE LOWER(cs.email) IN (LOWER(l.email), LOWER(l.email_checkout))
          AND cs.created_at > NOW() - INTERVAL '72 hours'
      )
      -- Quem chegou na tela de preço é do price_abandon (ver VIU_PRECO). Sem
      -- esta exclusão o funnel_abandon varria todo lead de 48h — 6.826 pessoas
      -- em 7 dias — e sobravam ZERO para a esteira específica.
      AND NOT ${VIU_PRECO}
      AND NOT EXISTS (
        SELECT 1 FROM email_dispatch_log d 
        WHERE d.email = l.email AND d.category = $2 AND d.language = $1 AND d.email_num = 1 AND d.status IN ${BLOCKING_DISPATCH}
      )
      AND NOT EXISTS (
        SELECT 1 FROM global_blocks gb WHERE gb.active = true AND gb.email IS NOT NULL AND LOWER(gb.email) = LOWER(l.email)
      )
      ORDER BY l.email, l.created_at DESC
      LIMIT $3
    `;
  } else if (category === 'price_abandon') {
    // ── VIU O PREÇO E NÃO ESCOLHEU PLANO ──────────────────────────────────
    //
    // 470 pessoas/dia. É o maior segmento de intenção que não tinha esteira
    // própria: passaram pelo funil todo, digitaram o número do alvo, deixaram
    // o e-mail, chegaram na tela de preço e pararam. Caíam no `funnel_abandon`
    // com a copy de "você abandonou o relatório", que não responde a objeção
    // de preço nenhuma. Copy própria em copy-preco.js.
    //
    // Depende de `leads.visitor_id_canon`, que é o que liga o lead ao
    // comportamento. Essa coluna vinha preenchida em 34,5% dos leads e a
    // audiência aqui era 68/dia; a costura de visitor-link.js subiu pra 86,8%
    // e liberou os 470. Se este número desabar, olhe a cobertura da ligação
    // antes de mexer na copy.
    query = `
      WITH perfil AS (${require('./visitor-link').perfilSql(96)})
      SELECT DISTINCT ON (l.email) l.email, l.name, l.whatsapp as phone
      FROM leads l
      JOIN perfil p ON p.vid = l.visitor_id_canon
      WHERE l.email IS NOT NULL AND l.email != ''
      AND l.funnel_language = $1
      AND l.created_at > NOW() - INTERVAL '96 hours'
      -- Viu preço, não escolheu plano, não clicou no checkout. Quem escolheu
      -- plano ou clicou é do checkout_abandon, que converte mais e tem copy
      -- de pagamento.
      AND p.viu_preco = 1 AND p.escolheu_plano = 0 AND p.clicou_checkout = 0
      -- Deixa o evento esfriar 2h: quem acabou de sair da tela de preço pode
      -- estar voltando pra ela, e e-mail de recuperação no meio da sessão
      -- interrompe a compra em vez de resgatar.
      AND p.ultimo_evento < NOW() - INTERVAL '2 hours'
      AND NOT EXISTS (
        SELECT 1 FROM transactions t WHERE LOWER(t.email) = LOWER(l.email)
          AND LOWER(t.status) IN ('approved','paid','completed')
      )
      AND NOT EXISTS (
        SELECT 1 FROM checkout_sessions cs
        WHERE LOWER(cs.email) IN (LOWER(l.email), LOWER(l.email_checkout))
          AND cs.created_at > NOW() - INTERVAL '96 hours'
      )
      -- Nunca repetir esta esteira pra mesma pessoa, e nunca sobrepor à do
      -- checkout, que é mais quente e tem copy de pagamento.
      AND NOT EXISTS (
        SELECT 1 FROM email_dispatch_log d
        WHERE d.email = l.email AND d.email_num = 1
          AND d.category IN ($2, 'checkout_abandon')
          AND d.status IN ${BLOCKING_DISPATCH}
          AND d.dispatched_at > NOW() - INTERVAL '14 days'
      )
      -- Do funnel_abandon a janela é curta de propósito. Ela existe pra não
      -- mandar duas esteiras na MESMA semana, não pra queimar o lead: daqui
      -- pra frente o funnel_abandon nem pega mais quem viu preço (ele cede
      -- este público), mas quem já recebeu antes desta mudança precisa poder
      -- entrar aqui — senão o acumulado nunca é trabalhado.
      AND NOT EXISTS (
        SELECT 1 FROM email_dispatch_log d
        WHERE d.email = l.email AND d.email_num = 1
          AND d.category = 'funnel_abandon'
          AND d.status IN ${BLOCKING_DISPATCH}
          AND d.dispatched_at > NOW() - INTERVAL '3 days'
      )
      AND ${require('./blast-guard').hygieneClause('l.email')}
      AND NOT EXISTS (
        SELECT 1 FROM global_blocks gb WHERE gb.active = true AND gb.email IS NOT NULL AND LOWER(gb.email) = LOWER(l.email)
      )
      ORDER BY l.email, l.created_at DESC
      LIMIT $3
    `;
  }

  const result = await pool.queryRetry(query, [language, category, limit]);
  return result.rows;
}

// ==================== BATCH DISPATCH ====================

async function startBatchDispatch(category, language, batchSize = 500) {
  if (dispatchStatus.running) {
    return { success: false, message: 'A dispatch is already running. Wait for it to finish.' };
  }

  await ensureDispatchTable();

  const batchId = `batch_${Date.now()}_${category}_${language}`;

  dispatchStatus = {
    running: true,
    category,
    language,
    total: 0,
    processed: 0,
    success: 0,
    failed: 0,
    startedAt: new Date().toISOString(),
    lastUpdate: new Date().toISOString(),
    errors: [],
    batchId
  };

  // Run in background
  runDispatch(category, language, batchSize, batchId).catch(err => {
    console.error('Dispatch error:', err);
    dispatchStatus.running = false;
    dispatchStatus.errors.push(err.message);
  });

  return { success: true, batchId, message: `Dispatch started for ${category} ${language}` };
}

async function runDispatch(category, language, batchSize, batchId) {
  if (require('./blast-guard').idiomaPausado(language, category)) {
    console.log(`⏸️ Dispatch ${category} ${language} pausado (email_paused_languages)`);
    return;
  }
  try {
    console.log(`📧 Starting FULL dispatch: ${category} ${language} (batch size: ${batchSize})`);

    // First, get total count to show in progress
    let totalRemaining = 0;
    let batchNumber = 0;
    let globalProcessed = 0;
    let globalSuccess = 0;
    let globalFailed = 0;

    // Loop: fetch and process batches until no more leads remain
    while (true) {
      batchNumber++;
      const leads = await getLeadsForDispatch(category, language, batchSize);

      if (leads.length === 0) {
        if (batchNumber === 1) {
          console.log('📧 No leads to dispatch');
        } else {
          console.log(`📧 No more leads remaining after ${batchNumber - 1} batches`);
        }
        break;
      }

      // On first batch, estimate total by adding current batch to what we already processed
      if (batchNumber === 1) {
        // Get approximate total count for progress display
        try {
          const countResult = await getLeadCounts();
          const catCounts = countResult[category] || {};
          totalRemaining = catCounts[language] || leads.length;
        } catch (e) {
          totalRemaining = leads.length;
        }
        dispatchStatus.total = totalRemaining;
      }

      console.log(`📧 Batch #${batchNumber}: Processing ${leads.length} leads...`);

      let batchSuccess = 0;

      for (let i = 0; i < leads.length; i++) {
        const lead = leads[i];

        if (!isSendableEmail(lead.email)) {
          await pool.queryRetry(`
            INSERT INTO email_dispatch_log (email, category, language, email_num, status, batch_id, dispatched_at)
            VALUES ($1, $2, $3, 1, 'invalid', $4, NOW())
            ON CONFLICT (email, category, language, email_num) DO UPDATE SET status = 'invalid'
          `, [lead.email, category, language, batchId]).catch(() => {});
          globalProcessed++;
          dispatchStatus.processed = globalProcessed;
          continue;
        }

        // GRUPO DE CONTROLE. Uma fatia da audiência NÃO recebe o e-mail, e a
        // diferença de conversão entre os dois grupos é o único número que diz
        // quanto o e-mail acrescentou.
        //
        // Sem isto toda esteira parece boa: ela mira quem já demonstrou
        // intenção, então parte dessa gente compraria sozinha e a compra entra
        // no crédito do e-mail. A esteira de recusa de crédito passou meses
        // parecendo boa assim — quando ganhou controle, o ganho medido sobre o
        // grupo que não recebeu nada foi indistinguível de zero.
        //
        // Marca 'holdout' (bloqueante) pra pessoa não voltar no lote seguinte e
        // acabar recebendo o que devia ter sido retido.
        if (emControle(lead.email, category)) {
          await pool.queryRetry(`
            INSERT INTO email_dispatch_log (email, category, language, email_num, status, batch_id, dispatched_at)
            VALUES ($1, $2, $3, 1, 'holdout', $4, NOW())
            ON CONFLICT (email, category, language, email_num) DO NOTHING
          `, [lead.email, category, language, batchId]).catch(() => {});
          globalProcessed++;
          dispatchStatus.processed = globalProcessed;
          continue;
        }

        try {
          // Gate de qualidade de lista ANTES de tocar na AC. O piso do Resend
          // (temQualidadeMinima) barra endereço NUNCA VALIDADO e inválido; sem
          // este gate aqui, o lead recusado caía pra AC e bounçava lá — foi o
          // que subiu o bounce duro do Active. nunca_validado => msg NÃO
          // permanente => catch grava 'error' (não bloqueante) e reentra quando
          // o validador de fundo checar. invalid => msg permanente => 'invalid'
          // e sai da esteira. Também evita criar contato AC à toa.
          const qualidade = await require('./resend-blast').temQualidadeMinima(lead.email);
          if (!qualidade.ok) {
            throw new Error(qualidade.motivo === 'invalid' ? 'invalid email (validador)' : 'aguardando validação de lista');
          }

          // Esteira que só sai pelo Resend não passa pela ActiveCampaign.
          //
          // Isto NÃO é otimização, é o que faz a esteira funcionar: o passo de
          // inscrever na lista da campanha (subscribeContactForCampaign) estoura
          // com "No campaign found" quando a categoria não existe na AC, e isso
          // acontecia ANTES do envio. O price_abandon acumulou 936 erros e zero
          // e-mails assim, com a fila cheia e a copy pronta.
          //
          // De quebra derruba de 4 pra 1 as chamadas de API por destinatário
          // (sincroniza contato, inscreve, dispara, remove) — que é o teto de
          // vazão real das esteiras, não o limite por rodada.
          const soResend = !CAMPAIGN_MAP[`${category}_${language}_1`];
          let contactId = null;

          if (!soResend) {
            // 1. Add contact to ActiveCampaign + subscribe to list
            contactId = await acService.syncContact(lead.email, lead.name, lead.phone);

            if (!contactId) {
              throw new Error('Failed to sync contact to AC');
            }

            // Inscreve na LISTA DA CAMPANHA (não numa lista genérica de leads —
            // senão o AC recusa: "contato não está inscrito nas listas desta campanha").
            await subscribeContactForCampaign(contactId, category, language, 1);
          }

          // 2. Send Email 1 immediately via campaign_send
          const envio = await sendCampaignEmail(lead.email, category, language, 1, { name: lead.name });

          // Sem campanha na AC não existe caminho de reserva: se o Resend não
          // mandou, não saiu e-mail nenhum. Falhar aqui grava 'error' (não
          // bloqueante) e a pessoa volta no lote seguinte — em vez de gravar
          // 'sent' de um envio que não aconteceu.
          if (soResend && envio && envio.result_code !== 1) {
            throw new Error(envio.result_message || 'resend não enviou');
          }

          // 2.5. Full cleanup: unsubscribe from ALL lists + delete contact
          if (!soResend) {
            await acService.fullCleanupByEmail(lead.email);
          }

          // 2.7. Create tracking record for Email 1
          try {
            await trackingService.createTrackingRecord(lead.email, category, language, 1, batchId);
          } catch (trackErr) {
            console.error(`Tracking record error for ${lead.email}:`, trackErr.message);
          }

          // 3. Log Email 1 as sent
          await pool.queryRetry(`
            INSERT INTO email_dispatch_log (email, category, language, email_num, status, batch_id, ac_contact_id, scheduled_for, sent_at, dispatched_at)
            VALUES ($1, $2, $3, 1, 'sent', $4, $5, NOW(), NOW(), NOW())
            ON CONFLICT (email, category, language, email_num) DO UPDATE SET 
              status = 'sent', batch_id = $4, ac_contact_id = $5, sent_at = NOW()
          `, [lead.email, category, language, batchId, contactId ? String(contactId) : null]);

          // 3.5. "Checkout vence": quem já estava no price_abandon/funnel_abandon
          // (entrou antes de chegar ao checkout) tem os toques ainda agendados
          // dessas duas cancelados — senão empilha até 7 e-mails em 5 dias com
          // copies que se contradizem ("viu o preço e parou" vs "chegou no
          // pagamento"). O toque 1 delas, já enviado, fica registrado.
          if (category === 'checkout_abandon') {
            await pool.queryRetry(`
              UPDATE email_dispatch_log SET status = 'cancelled'
              WHERE LOWER(email) = LOWER($1) AND status = 'scheduled'
                AND category IN ('price_abandon', 'funnel_abandon')
            `, [lead.email]).catch(() => {});
          }

          // 4. Schedule Emails 2, 3, 4
          const now = Date.now();
          for (let emailNum = 2; emailNum <= ultimoEmailDa(category); emailNum++) {
            const delayMs = EMAIL_SCHEDULE[emailNum] * 60 * 60 * 1000;
            const scheduledFor = new Date(now + delayMs);
            
            await pool.queryRetry(`
              INSERT INTO email_dispatch_log (email, category, language, email_num, status, batch_id, ac_contact_id, scheduled_for, dispatched_at)
              VALUES ($1, $2, $3, $4, 'scheduled', $5, $6, $7, NOW())
              ON CONFLICT (email, category, language, email_num) DO NOTHING
            `, [lead.email, category, language, emailNum, batchId, contactId ? String(contactId) : null, scheduledFor]);
          }

          globalSuccess++;
          batchSuccess++;
          dispatchStatus.success = globalSuccess;
        } catch (error) {
          console.error(`Error dispatching to ${lead.email}:`, error.message);
          globalFailed++;
          dispatchStatus.failed = globalFailed;
          if (dispatchStatus.errors.length < 50) {
            dispatchStatus.errors.push(`${lead.email}: ${error.message}`);
          }

          // Log as error
          try {
            const logStatus = isPermanentRefusal(error.message) ? 'invalid' : 'error';
            await pool.queryRetry(`
              INSERT INTO email_dispatch_log (email, category, language, email_num, status, batch_id, dispatched_at)
              VALUES ($1, $2, $3, 1, $5, $4, NOW())
              ON CONFLICT (email, category, language, email_num) DO UPDATE SET status = $5
            `, [lead.email, category, language, batchId, logStatus]);
          } catch (e) { /* ignore logging errors */ }
        }

        globalProcessed++;
        dispatchStatus.processed = globalProcessed;
        dispatchStatus.lastUpdate = new Date().toISOString();

        // Rate limiting: 500ms between contacts (AC API limit ~5/sec)
        if (i < leads.length - 1) {
          await new Promise(r => setTimeout(r, 500));
        }

        // Log progress every 50 contacts
        if (globalProcessed % 50 === 0) {
          console.log(`📧 Progress: ${globalProcessed}/${dispatchStatus.total} (${globalSuccess} ok, ${globalFailed} failed) [batch #${batchNumber}]`);
        }
      }

      console.log(`📧 Batch #${batchNumber} complete: ${leads.length} processed. Total so far: ${globalProcessed} (${globalSuccess} ok, ${globalFailed} failed)`);

      // Lote inteiro falhou: os mesmos leads voltam no próximo fetch (status
      // 'error' não bloqueia) e o dispatch giraria pra sempre. Para aqui.
      if (batchSuccess === 0) {
        console.error(`📧 Abortando ${category}/${language}: lote #${batchNumber} não teve nenhum envio OK (${leads.length} leads). Evitando loop.`);
        break;
      }

      // Update total estimate for next batch
      dispatchStatus.total = globalProcessed + batchSize; // Will be corrected when next batch loads

      // Small pause between batches to avoid overloading
      await new Promise(r => setTimeout(r, 2000));
    }

    // Final totals
    dispatchStatus.total = globalProcessed;
    console.log(`✅ FULL dispatch complete: ${globalSuccess} sent, ${globalFailed} failed out of ${globalProcessed} total across ${batchNumber} batches`);
  } catch (error) {
    console.error('❌ Dispatch error:', error);
    dispatchStatus.errors.push(error.message);
  } finally {
    dispatchStatus.running = false;
    dispatchStatus.lastUpdate = new Date().toISOString();
  }
}

// ==================== CRON: PROCESS SCHEDULED EMAILS ====================

async function processScheduledEmails() {
  try {
    await ensureDispatchTable();

    // Find emails that are scheduled and due now
    const result = await pool.queryRetry(`
      SELECT id, email, category, language, email_num, ac_contact_id, dispatched_at
      FROM email_dispatch_log
      WHERE status = 'scheduled'
      AND scheduled_for <= NOW()
      ORDER BY scheduled_for ASC
      LIMIT 500
    `);

    if (result.rows.length === 0) {
      return { processed: 0, errors: 0 };
    }

    console.log(`📧 Processing ${result.rows.length} scheduled emails...`);

    let sent = 0;
    let errors = 0;

    for (const row of result.rows) {
      try {
        // Check if contact already purchased (skip recovery emails for buyers)
        const buyerCheck = await pool.queryRetry(`
          SELECT id FROM transactions
          WHERE LOWER(email) = LOWER($1) AND status = 'approved'
          LIMIT 1
        `, [row.email]);

        if (buyerCheck.rows.length > 0) {
          console.log(`📧 Skipping email #${row.email_num} for ${row.email} - already purchased`);
          await pool.queryRetry(`
            UPDATE email_dispatch_log
            SET status = 'cancelled'
            WHERE id = $1
          `, [row.id]);

          // Cancel remaining emails and unsubscribe
          cancelEmailFunnel(row.email, 'already_purchased').catch(err => 
            console.error(`Error cancelling funnel for buyer ${row.email}:`, err.message)
          );
          continue;
        }

        // Esteira que só sai pelo Resend NÃO passa pela ActiveCampaign — a mesma
        // guarda `soResend` do runDispatch. Sem ela, este laço criava o contato
        // na AC e chamava subscribeContactForCampaign, que lança "No campaign
        // found" pra chave sem campanha ANTES de chegar no envio. Resultado
        // medido (30d): price_abandon #2 = 1 enviado / 6.374 'error', #3 = 0 /
        // 5.083. A esteira de 3 toques saía com 1 — a garantia (#2) e o
        // downsell (#3) nunca chegaram a ninguém. O mesmo valeria pra qualquer
        // idioma novo sem campanha na AC (fr/de).
        const soResend = !CAMPAIGN_MAP[`${row.category}_${row.language}_${row.email_num}`];

        // Re-create contact → subscribe → send → unsubscribe → delete
        // Contact must be re-synced because it was deleted after previous email
        let contactId = row.ac_contact_id;
        if (!soResend) {
          try {
            const syncResult = await acService.syncContact(row.email);
            if (syncResult) {
              contactId = syncResult;
              await pool.queryRetry(`
                UPDATE email_dispatch_log SET ac_contact_id = $1
                WHERE LOWER(email) = LOWER($2) AND category = $3 AND language = $4
              `, [contactId, row.email, row.category, row.language]);
            }
          } catch (syncErr) {
            console.error(`AC: Error re-syncing ${row.email} for scheduled email:`, syncErr.message);
          }

          if (contactId) {
            await subscribeContactForCampaign(contactId, row.category, row.language, row.email_num);
          }
        }

        // Send the email via campaign_send. Se não saiu por provedor real
        // (qualidade/supressão/sem-AC devolvem via:'nenhum'), NÃO marca 'sent':
        // joga pro catch como 'error' em vez de mentir 'sent' de um e-mail que
        // não saiu. Os toques 2-4 só existem pós-validação do toque 1, então na
        // prática isto quase nunca dispara — é rede de segurança.
        const envioAgendado = await sendCampaignEmail(row.email, row.category, row.language, row.email_num);
        if (!envioAgendado || envioAgendado.result_code !== 1) {
          throw new Error(envioAgendado && envioAgendado.result_message ? envioAgendado.result_message : 'não enviado');
        }

        // Full cleanup: unsubscribe from ALL lists + delete contact
        if (!soResend) {
          await acService.fullCleanupByEmail(row.email);
        }

        // Create tracking record
        try {
          await trackingService.createTrackingRecord(row.email, row.category, row.language, row.email_num, null);
        } catch (trackErr) {
          console.error(`Tracking record error for ${row.email} #${row.email_num}:`, trackErr.message);
        }

        // Update status to sent
        await pool.queryRetry(`
          UPDATE email_dispatch_log
          SET status = 'sent', sent_at = NOW()
          WHERE id = $1
        `, [row.id]);

        sent++;
      } catch (error) {
        console.error(`Error sending scheduled email ${row.email} #${row.email_num}:`, error.message);

        // Falha TRANSITÓRIA não mata o toque. 'error' aqui era terminal — o
        // agendador só relê 'scheduled' —, então um soluço do Resend (sem cota
        // no aquecimento, roteador caído) ou um endereço ainda na fila do
        // validador apagavam o e-mail 2/3/4 pra sempre. Reagenda +2h enquanto
        // o toque tem menos de 7 dias; depois disso desiste de vez. Recusa
        // permanente (inválido/suprimido) continua saindo na hora.
        const msg = String(error.message || '');
        const transitoria = /resend_indisponivel|aguardando valida|nunca_validado|roteador|sem cota|budget|timeout|ECONNRESET|ETIMEDOUT|429|5\d\d/i.test(msg)
          && !isPermanentRefusal(msg);
        const idadeMs = row.dispatched_at ? Date.now() - new Date(row.dispatched_at).getTime() : Infinity;
        if (transitoria && idadeMs < 7 * 24 * 60 * 60 * 1000) {
          await pool.queryRetry(`
            UPDATE email_dispatch_log
            SET status = 'scheduled', scheduled_for = NOW() + interval '2 hours'
            WHERE id = $1
          `, [row.id]);
        } else {
          await pool.queryRetry(`
            UPDATE email_dispatch_log
            SET status = 'error'
            WHERE id = $1
          `, [row.id]);
        }

        errors++;
      }

      // Rate limiting
      await new Promise(r => setTimeout(r, 300));
    }

    console.log(`📧 Scheduled emails processed: ${sent} sent, ${errors} errors`);
    return { processed: sent, errors };
  } catch (error) {
    console.error('Error processing scheduled emails:', error);
    return { processed: 0, errors: 0, error: error.message };
  }
}

// ==================== CANCEL FUNNEL: Remove contact when they buy or need to be removed ====================

async function cancelEmailFunnel(email, reason = 'sale_approved') {
  try {
    await ensureDispatchTable();

    if (!email) return { cancelled: false, reason: 'no_email' };

    const pending = await pool.queryRetry(`
      SELECT DISTINCT category, language, ac_contact_id
      FROM email_dispatch_log
      WHERE LOWER(email) = LOWER($1)
      AND status = 'scheduled'
    `, [email]);

    if (pending.rows.length === 0) {
      const existing = await pool.queryRetry(`
        SELECT DISTINCT category, language, ac_contact_id
        FROM email_dispatch_log
        WHERE LOWER(email) = LOWER($1)
        AND cleaned_up = FALSE
      `, [email]);

      if (existing.rows.length === 0) {
        return { cancelled: false, reason: 'not_in_funnel' };
      }

      for (const row of existing.rows) {
        await unsubscribeAndCleanup(row, email);
      }

      return { cancelled: true, reason, scheduledCancelled: 0, listsRemoved: existing.rows.length };
    }

    const cancelResult = await pool.queryRetry(`
      UPDATE email_dispatch_log
      SET status = 'cancelled'
      WHERE LOWER(email) = LOWER($1)
      AND status = 'scheduled'
    `, [email]);

    const cancelledCount = cancelResult.rowCount || 0;
    console.log(`📧 Cancelled ${cancelledCount} scheduled emails for ${email} (reason: ${reason})`);

    const distinctEntries = await pool.queryRetry(`
      SELECT DISTINCT category, language, ac_contact_id
      FROM email_dispatch_log
      WHERE LOWER(email) = LOWER($1)
      AND cleaned_up = FALSE
    `, [email]);

    for (const row of distinctEntries.rows) {
      await unsubscribeAndCleanup(row, email);
    }

    return { cancelled: true, reason, scheduledCancelled: cancelledCount, listsRemoved: distinctEntries.rows.length };
  } catch (error) {
    console.error(`Error cancelling email funnel for ${email}:`, error.message);
    return { cancelled: false, error: error.message };
  }
}

async function unsubscribeAndCleanup(row, email) {
  try {
    await acService.fullCleanupByEmail(email);

    await pool.queryRetry(`
      UPDATE email_dispatch_log
      SET cleaned_up = TRUE, cleanup_at = NOW()
      WHERE LOWER(email) = LOWER($1) AND category = $2 AND language = $3
    `, [email, row.category, row.language]);

  } catch (error) {
    console.error(`Error cleaning up ${email} from ${row.category}/${row.language}:`, error.message);
  }
}

// ==================== CLEANUP: REMOVE COMPLETED CONTACTS ====================

async function cleanupCompletedContacts() {
  try {
    await ensureDispatchTable();

    // Phase 1: Clean contacts who completed all 4 emails (2h after last email)
    const completed = await pool.queryRetry(`
      SELECT DISTINCT d.email, d.category, d.language, d.ac_contact_id
      FROM email_dispatch_log d
      WHERE d.email_num = 4
      AND d.status = 'sent'
      AND d.sent_at < NOW() - INTERVAL '2 hours'
      AND d.cleaned_up = FALSE
      LIMIT 200
    `);

    // Phase 2: Clean contacts who received at least 1 email more than 72h ago
    // (they may not have completed all 4 due to errors/cancellation)
    const stale = await pool.queryRetry(`
      SELECT DISTINCT ON (d.email, d.category, d.language) 
        d.email, d.category, d.language, d.ac_contact_id
      FROM email_dispatch_log d
      WHERE d.status = 'sent'
      AND d.sent_at < NOW() - INTERVAL '72 hours'
      AND d.cleaned_up = FALSE
      AND NOT EXISTS (
        SELECT 1 FROM email_dispatch_log d2
        WHERE d2.email = d.email AND d2.category = d.category
        AND d2.language = d.language AND d2.cleaned_up = TRUE
      )
      LIMIT 200
    `);

    const allContacts = [...completed.rows, ...stale.rows];
    const seen = new Set();
    const unique = allContacts.filter(r => {
      const key = `${r.email}|${r.category}|${r.language}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });

    if (unique.length === 0) {
      return { cleaned: 0 };
    }

    console.log(`📧 Cleaning up ${unique.length} contacts (${completed.rows.length} completed, ${stale.rows.length} stale)...`);

    let cleaned = 0;

    for (const row of unique) {
      try {
        await acService.fullCleanupByEmail(row.email);

        await pool.queryRetry(`
          UPDATE email_dispatch_log
          SET cleaned_up = TRUE, cleanup_at = NOW()
          WHERE email = $1 AND category = $2 AND language = $3
        `, [row.email, row.category, row.language]);

        cleaned++;
      } catch (error) {
        console.error(`Error cleaning up ${row.email}:`, error.message);
      }

      await new Promise(r => setTimeout(r, 250));
    }

    console.log(`✅ Cleaned up ${cleaned} contacts`);
    return { cleaned };
  } catch (error) {
    console.error('Error in cleanup:', error);
    return { cleaned: 0, error: error.message };
  }
}

// ==================== STATUS & STATS ====================

function getDispatchStatus() {
  return { ...dispatchStatus };
}

async function getDispatchHistory(limit = 20) {
  await ensureDispatchTable();

  const result = await pool.queryRetry(`
    SELECT 
      batch_id,
      category,
      language,
      COUNT(DISTINCT email) as total_contacts,
      COUNT(*) FILTER (WHERE status = 'sent') as emails_sent,
      COUNT(*) FILTER (WHERE status = 'scheduled') as emails_pending,
      COUNT(*) FILTER (WHERE status = 'error') as emails_failed,
      COUNT(DISTINCT email) FILTER (WHERE cleaned_up = TRUE) as cleaned,
      MIN(dispatched_at) as started_at,
      MAX(sent_at) as last_sent_at
    FROM email_dispatch_log
    WHERE batch_id IS NOT NULL
    GROUP BY batch_id, category, language
    ORDER BY MAX(dispatched_at) DESC
    LIMIT $1
  `, [limit]);

  return result.rows;
}

async function getDispatchStats() {
  try {
    await ensureDispatchTable();

    const stats = await pool.queryRetry(`
      SELECT 
        category, language,
        COUNT(DISTINCT email) FILTER (WHERE email_num = 1 AND status = 'sent') as email1_sent,
        COUNT(DISTINCT email) FILTER (WHERE email_num = 2 AND status = 'sent') as email2_sent,
        COUNT(DISTINCT email) FILTER (WHERE email_num = 3 AND status = 'sent') as email3_sent,
        COUNT(DISTINCT email) FILTER (WHERE email_num = 4 AND status = 'sent') as email4_sent,
        COUNT(DISTINCT email) FILTER (WHERE status = 'scheduled') as pending,
        COUNT(DISTINCT email) FILTER (WHERE status = 'error') as errors,
        COUNT(DISTINCT email) FILTER (WHERE cleaned_up = TRUE) as cleaned
      FROM email_dispatch_log
      GROUP BY category, language
      ORDER BY category, language
    `);
    return stats.rows;
  } catch (error) {
    console.error('Error getting dispatch stats:', error);
    return [];
  }
}

// ==================== TEST EMAIL ====================

async function sendTestEmails(testEmail, category, language, emailNumbers = [1, 2, 3, 4]) {
  const results = [];

  for (const emailNum of emailNumbers) {
    const key = `${category}_${language}_${emailNum}`;
    const campaign = CAMPAIGN_MAP[key];

    if (!campaign) {
      results.push({ emailNum, success: false, error: `No campaign found for key: ${key}` });
      continue;
    }

    try {
      const contactId = await acService.syncContact(testEmail, 'Test User', '');
      if (contactId) {
        await subscribeContactForCampaign(contactId, category, language, emailNum);
      }
      const result = await sendCampaignEmail(testEmail, category, language, emailNum, { name: 'Test' });

      if (result.result_code === 1) {
        results.push({ 
          emailNum, 
          success: true, 
          campaignId: campaign.campaignId,
          message: `Email ${emailNum} sent successfully` 
        });
      } else {
        results.push({ 
          emailNum, 
          success: false, 
          campaignId: campaign.campaignId,
          error: result.result_message || 'Unknown error' 
        });
      }
    } catch (error) {
      results.push({ 
        emailNum, 
        success: false, 
        error: error.message 
      });
    }

    // Small delay between sends
    await new Promise(r => setTimeout(r, 1000));
  }

  return {
    testEmail,
    category,
    language,
    results,
    totalSent: results.filter(r => r.success).length,
    totalFailed: results.filter(r => !r.success).length
  };
}

// ==================== AUTO-DISPATCH ====================

// A ORDEM aqui é prioridade real, porque o laço abaixo espera cada lote
// terminar antes do próximo: quem vem primeiro come a janela do cron. E a
// ordem está certa pelo que a receita mostra — checkout_abandon rende
// US$5.615 por mil, sale_cancelled US$5.276 e funnel_abandon US$3.369.
//
// `price_abandon` entra DEPOIS do checkout e da recusa e ANTES do funil: é um
// público mais quente que o funnel_abandon (chegou até a tela de preço) e mais
// frio que os dois primeiros (não pôs cartão nenhum). Ele também é o único que
// sai só pelo Resend — não tem campanha na AC —, então não briga pela vazão de
// 4 chamadas de API que limita os outros.
const AUTO_DISPATCH_CATEGORIES = ['checkout_abandon', 'sale_cancelled', 'price_abandon', 'funnel_abandon'];
// Idiomas que o auto-dispatch percorre. Era ['en','es'] cravado, e o funil
// tem 6 idiomas: medido em 16/09, o francês gerava 534 não-compradores por
// semana e 522 (98%) nunca receberam UM e-mail — nem funil, nem preço, nem
// checkout, nem recusa; alemão 44 de 46. Não é falta de página (todas as
// línguas têm /recovery/ e /remarketing/), era o laço que não passava por
// elas. fr/de saem só pelo Resend, com a copy de copy-idiomas.js — o laço
// abaixo já pula idioma sem campanha na AC E sem copy no repositório, então
// listar um idioma aqui sem copy não manda nada errado, só não manda.
const AUTO_DISPATCH_LANGUAGES = String(process.env.DISPATCH_LANGUAGES || 'en,es,fr,de,it,pt')
  .split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);

// Teto de pessoas NOVAS por rodada, por categoria.
//
// Por que checkout_abandon leva mais: a janela dele é de 72h e some depois —
// lead que não entrar hoje não entra nunca, ao contrário do funnel_abandon,
// que pega o lead de novo no tick seguinte. E ele é o de maior conversão do
// sistema. Com a fonte consertada o público novo é ~1.120/dia em inglês, então
// 500 deixaria metade morrer na janela.
//
// Aviso pra quem mexer nisso depois: subir estes números NÃO sobe a vazão
// automaticamente. Cada envio pela AC são 4 chamadas de API (sincroniza
// contato, inscreve na lista, dispara campanha, desinscreve), então um lote de
// 500 já passa dos 30 minutos do cron e o tick seguinte é pulado por
// `dispatchStatus.running`. O teto de verdade é a vazão da AC, e quebrá-lo
// exige paralelismo ou o Resend (1 chamada em vez de 4) — não um número maior
// aqui.
const AUTO_DISPATCH_LIMITS = {
  checkout_abandon: parseInt(process.env.DISPATCH_LIMIT_CHECKOUT || '1200', 10),
  sale_cancelled: parseInt(process.env.DISPATCH_LIMIT_CANCELLED || '600', 10),
  funnel_abandon: parseInt(process.env.DISPATCH_LIMIT_FUNNEL || '500', 10),
  // Público novo medido: ~470/dia somando os dois idiomas. O teto por rodada
  // fica acima disso de propósito, pra dar folga se um tick for pulado — e
  // porque sendo só Resend cada envio é 1 chamada, não 4.
  price_abandon: parseInt(process.env.DISPATCH_LIMIT_PRECO || '600', 10),
};

async function autoDispatchAll() {
  if (dispatchStatus.running) {
    console.log('📧 Auto-dispatch: skipped — a dispatch is already running');
    return { skipped: true, reason: 'already_running' };
  }

  const results = [];

  for (const category of AUTO_DISPATCH_CATEGORIES) {
    for (const language of AUTO_DISPATCH_LANGUAGES) {
      const key = `${category}_${language}_1`;
      // Esteira que só existe no repositório (sem campanha na AC) é válida —
      // é o caso do price_abandon, que sai apenas pelo Resend. Exigir
      // CAMPAIGN_MAP aqui a descartava antes de qualquer consulta, e foi por
      // isso que ela ficou 2h no ar sem mandar um e-mail.
      if (!CAMPAIGN_MAP[key] && !require('./copy-esteiras').pega(category, language, 1)) continue;

      try {
        const counts = await getLeadCounts();
        // `getLeadCounts` só sabe contar as esteiras antigas. Categoria que ela
        // não conhece vem `undefined`, e tratar isso como zero é diferente de
        // uma esteira conhecida que está genuinamente vazia: no primeiro caso
        // ninguém consultou nada. Quem não é contado aqui segue adiante, e
        // `runDispatch` descobre a fila vazia sozinho se for o caso.
        const conhecida = counts[category] !== undefined;
        const count = conhecida ? (counts[category][language] || 0) : null;
        if (conhecida && count === 0) {
          results.push({ category, language, count: 0, status: 'empty' });
          continue;
        }

        const limite = AUTO_DISPATCH_LIMITS[category] || 500;
        console.log(`📧 Auto-dispatch: starting ${category}/${language} (${count == null ? 'fila não contada' : count + ' leads'}, teto ${limite})`);
        const r = await startBatchDispatch(category, language, limite);
        results.push({ category, language, count, status: r.success ? 'started' : 'error', batchId: r.batchId });

        if (r.success) {
          // Wait for this batch to finish before starting the next
          while (dispatchStatus.running) {
            await new Promise(r => setTimeout(r, 5000));
          }
          console.log(`📧 Auto-dispatch: ${category}/${language} complete`);
        }
      } catch (err) {
        console.error(`📧 Auto-dispatch error ${category}/${language}:`, err.message);
        results.push({ category, language, status: 'error', error: err.message });
      }
    }
  }

  console.log(`📧 Auto-dispatch complete: ${results.filter(r => r.status === 'started').length} batches dispatched`);
  return { results };
}

// ==================== REDISPATCH ALL ====================

let redispatchProgress = {
  running: false,
  phase: null,
  currentCategory: null,
  currentLanguage: null,
  totalLeadsCleared: 0,
  totalLeadsSent: 0,
  totalFailed: 0,
  completedBatches: [],
  startedAt: null,
  lastUpdate: null,
  error: null
};

function getRedispatchProgress() {
  return {
    ...redispatchProgress,
    currentDispatch: dispatchStatus.running ? { ...dispatchStatus } : null
  };
}

async function redispatchAllLeads(minDaysAgo = 1) {
  if (redispatchProgress.running) {
    return { success: false, message: 'Redispatch already running' };
  }

  redispatchProgress = {
    running: true,
    phase: 'waiting_current',
    currentCategory: null,
    currentLanguage: null,
    totalLeadsCleared: 0,
    totalLeadsSent: 0,
    totalFailed: 0,
    completedBatches: [],
    startedAt: new Date().toISOString(),
    lastUpdate: new Date().toISOString(),
    error: null
  };

  // Run in background
  _runFullRedispatch(minDaysAgo).catch(err => {
    console.error('Full redispatch error:', err);
    redispatchProgress.error = err.message;
    redispatchProgress.running = false;
  });

  return { success: true, message: 'Full redispatch started in background' };
}

async function _runFullRedispatch(minDaysAgo) {
  try {
    // Wait for any running dispatch to finish
    if (dispatchStatus.running) {
      console.log('📧 Redispatch: waiting for current dispatch to finish...');
      redispatchProgress.phase = 'waiting_current';
      while (dispatchStatus.running) {
        redispatchProgress.lastUpdate = new Date().toISOString();
        await new Promise(r => setTimeout(r, 5000));
      }
      console.log('📧 Redispatch: current dispatch finished, starting redispatch...');
    }

    const categories = ['checkout_abandon', 'sale_cancelled', 'funnel_abandon'];
    const languages = ['en', 'es'];

    for (const category of categories) {
      for (const language of languages) {
        const key = `${category}_${language}_1`;
        if (!CAMPAIGN_MAP[key]) continue;

        redispatchProgress.phase = 'clearing';
        redispatchProgress.currentCategory = category;
        redispatchProgress.currentLanguage = language;
        redispatchProgress.lastUpdate = new Date().toISOString();

        // Clear old dispatch logs
        console.log(`📧 Redispatch: clearing logs for ${category}/${language} (older than ${minDaysAgo} days)...`);
        const prepResult = await prepareRedispatch(category, language, minDaysAgo);
        redispatchProgress.totalLeadsCleared += prepResult.cleared;
        console.log(`📧 Redispatch: cleared ${prepResult.cleared} old logs for ${category}/${language}`);

        // Check how many leads are now eligible
        const counts = await getLeadCounts();
        const count = counts[category]?.[language] || 0;

        if (count === 0) {
          console.log(`📧 Redispatch: no leads for ${category}/${language}, skipping`);
          redispatchProgress.completedBatches.push({ category, language, count: 0, status: 'empty' });
          continue;
        }

        // Start dispatch
        redispatchProgress.phase = 'dispatching';
        redispatchProgress.lastUpdate = new Date().toISOString();
        console.log(`📧 Redispatch: starting ${category}/${language} (${count} leads)...`);

        const r = await startBatchDispatch(category, language, 500);
        if (r.success) {
          while (dispatchStatus.running) {
            redispatchProgress.lastUpdate = new Date().toISOString();
            await new Promise(r => setTimeout(r, 5000));
          }

          redispatchProgress.totalLeadsSent += dispatchStatus.success;
          redispatchProgress.totalFailed += dispatchStatus.failed;
          redispatchProgress.completedBatches.push({
            category, language,
            sent: dispatchStatus.success,
            failed: dispatchStatus.failed,
            total: dispatchStatus.processed
          });

          console.log(`📧 Redispatch: ${category}/${language} complete — ${dispatchStatus.success} sent, ${dispatchStatus.failed} failed`);
        } else {
          redispatchProgress.completedBatches.push({ category, language, status: 'error', message: r.message });
        }

        await new Promise(r => setTimeout(r, 2000));
      }
    }

    redispatchProgress.phase = 'complete';
    console.log(`✅ Full redispatch complete: ${redispatchProgress.totalLeadsSent} sent, ${redispatchProgress.totalFailed} failed, ${redispatchProgress.totalLeadsCleared} logs cleared`);
  } catch (error) {
    console.error('Full redispatch error:', error);
    redispatchProgress.error = error.message;
    redispatchProgress.phase = 'error';
  } finally {
    redispatchProgress.running = false;
    redispatchProgress.lastUpdate = new Date().toISOString();
  }
}

module.exports = {
  CAMPAIGN_MAP,
  sendCampaignEmail,
  getLeadCounts,
  getLeadsForDispatch,
  startBatchDispatch,
  getDispatchStatus,
  getDispatchHistory,
  getDispatchStats,
  processScheduledEmails,
  cleanupCompletedContacts,
  cancelEmailFunnel,
  ensureDispatchTable,
  sendTestEmails,
  getRedispatchCounts,
  prepareRedispatch,
  autoDispatchAll,
  redispatchAllLeads,
  getRedispatchProgress,
  CAMPAIGN_MAP,
  EMAIL_SCHEDULE,
};
