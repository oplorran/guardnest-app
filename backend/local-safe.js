/* eslint-disable no-global-assign */
/**
 * ============================================================================
 *  MODO SEGURO LOCAL  ->  node local-safe.js   (ou: npm run start:safe)
 * ============================================================================
 *
 * Por que isto existe
 * -------------------
 * O `.env` deste projeto é de PRODUÇÃO: aponta para o banco real da Cúpula
 * (`s_guardnest_app`) e liga todas as automações de envio
 * (ABANDON_AUTO, BLAST_V4_AUTO, BLAST_APP_AUTO, NUDGE_CREDITS_AUTO, ...).
 *
 * Subir o servidor com esse `.env` e "npm start" faz o app disparar campanha
 * de verdade contra os leads reais: ~5 min depois do boot ele roda o
 * `autoDispatchAll()` (e-mails de recuperação), além de blasts, CAPI para o
 * Meta, drip do CRM e auto-resposta da IA.
 *
 * O que este wrapper faz (duas camadas, de propósito)
 * ---------------------------------------------------
 *  1) CINTURÃO PRINCIPAL — neutraliza os temporizadores na raiz do processo:
 *       - setInterval  -> no-op (mata TODOS os crons periódicos)
 *       - setTimeout com atraso >= 8s -> no-op (mata as tarefas agendadas pós-boot
 *         e os primeiros disparos: autoDispatch, blasts, CAPI catch-up, drip...)
 *     Isto vale mesmo para crons cujo nome de kill-switch a gente não conhece,
 *     porque age no mecanismo, não no nome.
 *
 *  2) SEGUNDO CINTURÃO — kill-switches de envio em process.env ANTES de carregar
 *     o servidor. O dotenv NÃO sobrescreve variável já definida, então estes
 *     valores vencem o `.env`. Serve para bloquear envio também se algum código
 *     for chamado manualmente (rota, clique no painel).
 *
 * O que continua funcionando
 * --------------------------
 * Servidor HTTP, rotas, painel /admin, leitura/escrita normal no banco (o
 * `initDatabase` roda), e o CAPI só POR AÇÃO MANUAL. Nada de envio automático.
 *
 * Porta padrão: 3001 (evita colidir com um "server.js" de produção na 3000).
 * Para mudar: defina PORT antes de rodar.
 * ============================================================================
 */

const path = require('path');

// Carrega o .env ANTES de tudo, com os mesmos caminhos que o server.js usa
// (backend/.env e a raiz do projeto). Assim o banner abaixo já mostra o banco
// real e o PORT definido no .env é respeitado. O server.js carrega de novo
// depois; o dotenv não sobrescreve o que já existe, então não há conflito.
require('dotenv').config({ path: path.join(__dirname, '.env') });
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

// Guarda os originais ANTES de sobrescrever (para o log final e o safety net).
const realSetTimeout = global.setTimeout;
const realSetInterval = global.setInterval;

// ---------------------------------------------------------------- camada 2 ---
// Kill-switches de envio. Só desligam AUTOMAÇÃO; não quebram leitura/escrita.
Object.assign(process.env, {
  // Recuperação de venda / abandono
  ABANDON_AUTO: '0',
  CREDIT_REFUSAL_FOLLOWUP_ENABLED: '0',
  CREDIT_REFUSAL_RECOVERY_ENABLED: '0',

  // Blasts de e-mail (ActiveCampaign, Resend, v3/v4, ramp, fila do #6)
  BLAST_AUTO: '0',
  BLAST_EMAIL6_DAILY: '0',
  BLAST_V4_AUTO: '0',
  BLAST_RAMP_AUTO: '0',
  RESEND_WARMUP_AUTO: '0',
  RESEND_BLAST_AUTO: '0',
  AC_AUTO_PRUNE: '0',

  // Blasts por canal / follow-ups
  BLAST_INSTA_RECOVERY_AUTO: '0',
  BLAST_INSTA_LAUNCH_AUTO: '0',
  BLAST_ZAP_RECOVERY_AUTO: '0',
  TINDER_RECOVERY_AUTO: '0',
  BLAST_BASE_AUTO: '0',
  BLAST_CROSS_ZAP_AUTO: '0',
  BLAST_CROSS_GRAM_AUTO: '0',
  BLAST_CLICKERS_AUTO: '0',
  BLAST_OPENERS_AUTO: '0',
  BLAST_FOLLOWUPS_AUTO: '0',

  // App / créditos / nudges
  BLAST_APP_AUTO: '0',
  BLAST_APP_FOLLOWUP_AUTO: '0',
  NUDGE_CREDITS_AUTO: '0',

  // Atendimento / suporte
  SUPPORT_DRIP_ENABLED: '0',
  SUPPORT_AI_AUTOREPLY: '0',

  // Mensageria (WhatsApp) — já vinha 0, reafirmado por segurança
  ZAPI_SEND_ENABLED: '0',
  ZAPI_PROFILE_PICTURE_ENABLED: '0',

  // Observabilidade agendada / réguas / relatórios / faxina
  DELIVERY_WATCHDOG: '0',
  ACCESS_ACTIVATION_ENABLED: '0',
  AC_USAGE_GUARD: '0',
  EMAIL_SALES_REPORT: '0',
  LOG_RETENTION: '0',

  // Reconciliações que falam com API externa
  PERFECTPAY_RECONCILE_AUTO: '0',
  MONETIZZE_AUTO_SYNC: '0',

  PORT: process.env.PORT || '3001',
});

// ---------------------------------------------------------------- camada 1 ---
// Desliga os temporizadores. Atraso minimo de 8s: abaixo disso, o que existe
// sao esperas internas curtas de I/O (pg, retry do initDatabase 3s/6s,
// backoff de HTTP), que precisam continuar funcionando.
const LIMITE_MS = 8000;
let intervalsBloqueados = 0;
let timeoutsBloqueados = 0;

global.setInterval = function () {
  intervalsBloqueados++;
  return { unref() {}, ref() {}, _safeDisabled: true, _bloqueado: true };
};

global.setTimeout = function (fn, ms, ...rest) {
  if ((ms || 0) >= LIMITE_MS) {
    timeoutsBloqueados++;
    return { unref() {}, ref() {}, _safeDisabled: true, _bloqueado: true };
  }
  return realSetTimeout(fn, ms, ...rest);
};

// ------------------------------------------------------------------ banner ---
const url = process.env.DATABASE_URL || '(sem DATABASE_URL)';
const urlMascarada = url.replace(/:\/\/([^:]+):[^@]+@/, '://$1:***@');
const host = (url.match(/@([^/:]+)/) || [, '?'])[1];

console.log('');
console.log('============================================================');
console.log('  MODO SEGURO LOCAL (guardnest)');
console.log('  Nenhuma automacao de envio sera executada.');
console.log('------------------------------------------------------------');
console.log('  Porta ..........: ' + process.env.PORT);
console.log('  Banco (host) ...: ' + host);
console.log('  DATABASE_URL ...: ' + urlMascarada);
console.log('  setInterval ....: DESLIGADO (crons periodicos)');
console.log('  setTimeout >=8s : DESLIGADO (tarefas pos-boot)');
console.log('  Disparos .......: kill-switches de envio aplicados');
console.log('------------------------------------------------------------');
console.log('  Painel: http://localhost:' + process.env.PORT + '/admin');
console.log('  Parar .: Ctrl+C');
console.log('============================================================');
console.log('');

realSetTimeout(() => {
  console.log(
    `\n[modo seguro] bloqueios acumulados -> setInterval: ${intervalsBloqueados}, setTimeout>=8s: ${timeoutsBloqueados}\n`
  );
}, 30000).unref();

// ------------------------------------------------------------------ server ---
require(path.join(__dirname, 'server.js'));
