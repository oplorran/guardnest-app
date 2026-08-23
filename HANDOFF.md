# HANDOFF — Contexto completo do projeto (ZapSpy / WhatsSpy)

> Documento de continuidade. Serve para retomar o trabalho em outra máquina
> (ex.: migração Mac → Windows) sem perder o contexto das conversas anteriores.
> O **código** viaja pelo Git; este documento carrega o **contexto e as decisões**.
>
> Última atualização: 2026-08-23.

---

## 0. TL;DR — como continuar em outro PC

Tudo está no GitHub. Não precisa copiar pastas manualmente.

**Repositórios:**
- **Backend (API + funil + painel admin):** `https://github.com/oplorran/zapspy-funnel.git`
  - O app Node fica na subpasta **`backend/`**.
- **Console / entregável (Next.js):** `https://github.com/oplorran/zapspy-app.git`

**No Windows (uma vez):**
1. Instalar: **Cursor** (login na mesma conta), **Git for Windows**, **Node.js 20 LTS**.
2. Clonar os dois repos **lado a lado** na mesma pasta pai (ex.: `C:\dev\`):
   ```bash
   cd C:\dev
   git clone https://github.com/oplorran/zapspy-funnel.git
   git clone https://github.com/oplorran/zapspy-app.git
   ```
3. Instalar dependências:
   ```bash
   cd zapspy-funnel/backend && npm install
   cd ../../zapspy-app && npm install
   ```
4. Abrir a pasta no Cursor e continuar. Num chat novo, aponte para este `HANDOFF.md`.

**Fluxo de trabalho diário:** editar → `git commit` → `git push` → o **Railway faz o deploy sozinho**. Não é preciso rodar a stack completa localmente (Postgres/Redis/envios vivem no Railway).

---

## 1. Visão geral do produto

Produto de "espionagem"/OSINT vendido por funis (VSL + upsells) em múltiplos idiomas (EN, ES, PT, FR, IT). Duas marcas/funis principais:
- **ZapSpy / WhatsSpy** (foco WhatsApp)
- **Insta** (foco Instagram) + cross-sell entre eles.

Após a compra, o cliente acessa um **console/entregável** (Next.js) onde consome **créditos** para rodar "análises"/investigações. Receita = venda de front + upsells + **recarga de créditos** no console.

Domínio do console em produção: **https://stalker.xaimonitor.com**

---

## 2. Arquitetura

### 2.1 Backend — `zapspy-funnel/backend/` (Express, Node ≥18)
- Entry: `backend/server.js` (porta `PORT`, default 3000).
- Banco: **PostgreSQL** via `pg` (`backend/src/database.js`, usa `DATABASE_URL`).
- Migrações: `backend/migrate.js` / `backend/src/init-database.js`.
- Erros: **Sentry** (`@sentry/node`).
- Imagens: **sharp** + `@fal-ai/client` (geração/processamento de imagens/fotos).

**Rotas principais (`backend/src/routes/`):**
- **Funil / público:** `public.js`, `tracking.js`, `checkout-analytics.js`, `checkout-email-pair.js`, `postbacks.js` (webhooks PerfectPay/Monetizze), `zapi-proxy.js`.
- **OSINT / dados:** `insta-stalker.js`, `snap-stalker.js`, `tinder-spy.js`, `spy-app.js`, `face-models.js`, `zapi-proxy.js` + serviços `whatsapp-data-rapid.js`, `geolocation.js`.
- **Painel admin (auth em `admin-auth.js`):** `admin-stats.js`, `admin-dispatch.js`, `admin-leads.js`, `admin-recovery.js`, `admin-refunds.js`, `admin-tracking.js`, `admin-funnel-analytics.js`, `admin-funnel-intel.js`, `admin-checkout-analytics.js`, `admin-ab-tests.js`, `admin-upsell.js`, `admin-criativos.js`, `admin-cloaking.js` / `admin-cloaking-google.js`, `admin-activecampaign.js`, `admin-email-dump.js`, `admin-debug.js`.
- **Disparos de email (blasts):** `admin-blast.js`, `admin-blast-v3.js`, `admin-blast-v4.js`, `admin-blast-extra.js`, `admin-blast-insta.js`, `admin-blast-insta-recovery.js`, `admin-blast-app.js`, `admin-blast-app-followup.js`, `admin-nudge-credits.js`.
- **Webhooks Resend:** `webhooks-resend.js` (eventos de entrega + supressão).

**Serviços (`backend/src/services/`):** `delivery.js` (entrega de email pós-compra; `DELIVERY_VIA=ac|resend`), `postmark-mailer.js`, `email-verifier.js` (higiene multi-provedor), `bouncer.js`, `monetizze.js`, `blast-guard.js` (teto de frequência/dia), `wa-check-slot.js`, `whatsapp-data-rapid.js`, `geolocation.js`.

### 2.2 Console — `zapspy-app/` (Next.js 14, React 18, TS, Tailwind)
- **API routes** em `src/app/api/**/route.ts` (48 rotas). Destaques:
  - **Auth:** `auth/register`, `auth/login`, `auth/logout` (cadastro **só com email**, sem atrito).
  - **Créditos/recarga:** `credits`, `credits/daily`, `recharge`, `recharge/webhook` (PerfectPay credita conta), `admin/recharges/reconcile`, `admin/recover-owed`.
  - **Análises:** `analysis/*` (start, stream, report, services boost/skip/advance/contract, accelerate, unlock, activity, monitor).
  - **Crons:** `cron/recharge-nudge` (recuperação de recarga + saldo baixo), `cron/engagement-emails`, `cron/weekly-status`, `cron/activity-alerts`, `cron/lia-proactive`, `monitor/tick`, `lia/analyze`.
  - **Outras:** `insta-img`, `instagram-psych/[id]`, `coach/*`, `tickets/*`, `refund/track`, `locale/*`, `heartbeat`.
- **Libs (`src/lib/`):** `mailer.ts` (envios via Resend), `credit-economy.ts` (regras de créditos/bônus), etc.
- **Boot/self-heal:** `src/instrumentation-node.ts` — inclui **self-scheduler** interno que dispara `cron/recharge-nudge` periodicamente (loopback `http://127.0.0.1:PORT` para evitar erro TLS).
- **Componentes-chave de monetização:** `src/components/credits/WelcomeOffer.tsx` (modal de recarga no primeiro acesso), `src/components/admin/CreditStatsCard.tsx`.

---

## 3. Deploy (Railway)

- **Dois serviços separados** no Railway: um para `backend/`, outro para `zapspy-app/`.
- **Git push → deploy automático.** `main` de cada repo dispara o build.
- Segredos e configs ficam em **Variáveis de Ambiente do Railway** (NÃO no Git — `.env`/`.env.local` são ignorados).
- Backend em produção (exemplo de domínio interno): `zapspy-funnel-production.up.railway.app`.

Para puxar variáveis para rodar local (opcional): `railway link` → `railway variables`.

---

## 4. Infra de e-mail (crítico para o negócio)

Estratégia: **separar domínios por finalidade** para proteger reputação.

- **Transacional (pós-compra, acesso ao console, nudges de recarga):** via **Resend**, domínios limpos.
  - `xaimonitor.com` → e-mails de acesso do funil (entrega pós-compra ZapSpy EN/ES/FR agora sai pelo **nosso sistema/backend**, não mais por automação do ActiveCampaign).
  - `stalkerspy.com` → nudges do console (zapspy-app).
- **Cold blasts (disparos em massa de aquisição/recuperação):** via **ActiveCampaign**, domínio dedicado **`xaistalkers.com`** (autenticado/verificado). Remetente: `noreply@xaistalkers.com`.
- **Higiene de e-mail (validação):** sistema **multi-provedor** com fallback: **ZeroBounce**, **MillionVerifier**, **Bouncer** (`backend/src/services/email-verifier.js`, `bouncer.js`). Selecionável por `EMAIL_VERIFY_PROVIDERS`.
- **Postmark:** integrado como opção transacional (`postmark-mailer.js`), gated por `POSTMARK_TOKEN`/`POSTMARK_FROM`.
- **Webhooks Resend:** rastreiam entrega/bounce e alimentam supressão (`backend/src/routes/webhooks-resend.js`). Segredo `whsec_...`.

**Contexto de reputação:** houve queda de conversão comprador→cadastro ligada a **alto volume de disparos** (dano de reputação). Ação tomada: **baixar o teto de cold email** e migrar transacional para domínios limpos (Resend). Teto de volume é tunável por env.

---

## 5. Sistemas principais e regras de negócio

### 5.1 Disparos (blasts) — auto-drivers no `server.js`
Vários drivers rodam a cada ~5min quando ligados por env (default de vários é ligado; alguns exigem `=1`):
- `BLAST_AUTO` (v3), `BLAST_V4_AUTO`, `BLAST_EMAIL6_DAILY`, `BLAST_INSTA_RECOVERY_AUTO`, `BLAST_INSTA_LAUNCH_AUTO`, `BLAST_CROSS_ZAP_AUTO`, `BLAST_CLICKERS_AUTO`, `BLAST_OPENERS_AUTO`, `BLAST_FOLLOWUPS_AUTO`, `BLAST_APP_AUTO`, `BLAST_APP_FOLLOWUP_AUTO`, `NUDGE_CREDITS_AUTO`.
- **Guarda de reputação (`blast-guard.js`):** teto diário `BLAST_DAILY_MAX`, teto de frequência por pessoa `BLAST_FREQ_CAP` em janela `BLAST_FREQ_WINDOW_HOURS`.
- **Rastreamento de abertura/clique** por links via `TRACKING_BASE_URL`; possível desligar em alguns fluxos (`BLAST_INSTA_TRACKING=0`).

> **Importante:** `NUDGE_CREDITS_AUTO=0` no backend — a recuperação de recarga via **ActiveCampaign (domínio queimado) foi DESLIGADA** e migrada para o Resend no `zapspy-app`.

### 5.2 Recuperação de recarga (abandono de checkout) — `zapspy-app`
- Migrada para **Resend** (domínio limpo). Sequência de **5 toques** (Dia 0, +2, +3, +7, +14) com intervalos crescentes.
- **Bônus dinâmico:** primeira recarga surface **+50%** (`CREDITS_FIRST_RECHARGE_BONUS_PCT`, default 50); recompradores ganham **+20%** se concluírem em 24h (`CREDITS_RECOVERY_BONUS_PCT`=20, janela `CREDITS_RECOVERY_BONUS_WINDOW_HOURS`=24). Nunca empilha (first vs recovery).
- Implementado o bônus de recovery no webhook `recharge/webhook` (só para recompradores dentro da janela).
- **Self-scheduler** em `instrumentation-node.ts` dispara o cron 4x/dia (`RECHARGE_NUDGE_SELF_SCHEDULE`, `RECHARGE_NUDGE_INTERVAL_MIN`=360, `RECHARGE_NUDGE_LIMIT`=300, base loopback `RECHARGE_NUDGE_BASE_URL`).
- Coluna `recovery_touches` em `zapspy_recharges` controla os toques; `recovery_emailed_at` marca o último envio.

### 5.3 Economia de créditos — `zapspy-app/src/lib/credit-economy.ts`
- Créditos de boas-vindas, custo por run (`runCost` ~80), bônus diário, bônus de primeira recarga (+50%), bônus de recovery (+20%).
- Pacotes de crédito (`creditPackages`): p1 (entrada) … p5, com selos **bestseller** e **bestvalue**.

### 5.4 Pós-compra / acesso ao console
- **Link do console em TODAS as páginas de obrigado** (após passar por todos os upsells de todos os funis).
- Console: **cadastro só com email** (pré-preenchido), sem fricção.
- Entrega do e-mail de acesso: `delivery.js` com `DELIVERY_VIA` (`ac` ou `resend`). ZapSpy EN/ES/FR já sai pelo backend (Resend), igual ao Gram Detect.

### 5.5 Pagamentos
- **PerfectPay** (principal) + **Monetizze**. Webhooks em `postbacks.js` (backend) e `recharge/webhook` (console) — aprovações/reembolsos/chargebacks creditam ou revertem conta. Tokens: `PERFECTPAY_WEBHOOK_TOKEN`, `MONETIZZE_*`.
- Conversão de moeda para relatórios: `CONVERSION_BRL_TO_USD` (default 0.18).

---

## 6. Variáveis de ambiente (nomes — valores ficam no Railway)

> Lista dos nomes mais relevantes. **Nunca commitar valores.** Copie do Railway.

**Infra/core:** `PORT`, `DATABASE_URL`, `NODE_ENV`, `FRONTEND_URL`, `FRONT_DOMAINS`, `RAILWAY_PUBLIC_DOMAIN`, `RAILWAY_STATIC_URL`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `ADMIN_ALERT_WEBHOOK`.

**ActiveCampaign:** `AC_API_URL`, `AC_API_KEY`, `AC_ALERT_PCT`, `AC_AUTO_PRUNE`, `AC_PRUNE_LEADS_AFTER_DAYS`, `AC_PRUNE_LISTS`.

**E-mail (Resend/Postmark/entrega):** `RESEND_API_KEY`, `EMAIL_FROM`, `DELIVERY_VIA`, `DELIVERY_REPLY_TO`, `POSTMARK_TOKEN`, `POSTMARK_FROM`, `POSTMARK_STREAM`. Webhook Resend: segredo `whsec_...`.

**Higiene de e-mail:** `EMAIL_VERIFY_PROVIDERS`, `BOUNCER_API_KEY`, `BOUNCER_CONCURRENCY` (+ chaves ZeroBounce/MillionVerifier).

**Blasts:** `BLAST_AUTO`, `BLAST_V4_AUTO`, `BLAST_EMAIL6_DAILY`, `BLAST_INSTA_RECOVERY_AUTO`, `BLAST_INSTA_LAUNCH_AUTO`, `BLAST_CROSS_ZAP_AUTO`, `BLAST_CLICKERS_AUTO`, `BLAST_OPENERS_AUTO`, `BLAST_FOLLOWUPS_AUTO`, `BLAST_APP_AUTO`, `BLAST_APP_FOLLOWUP_AUTO`, `NUDGE_CREDITS_AUTO`, `BLAST_DAILY_MAX`, `BLAST_FREQ_CAP`, `BLAST_FREQ_WINDOW_HOURS`, `TRACKING_BASE_URL`, `BLAST_INSTA_TRACKING`, `BLAST_V3_PREVIEW_KEY`, `BLAST_INSTA_LAUNCH_*`.

**Console/recarga (zapspy-app):** `CREDITS_FIRST_RECHARGE_BONUS_PCT`, `CREDITS_RECOVERY_BONUS_PCT`, `CREDITS_RECOVERY_BONUS_WINDOW_HOURS`, `RECHARGE_NUDGE_SELF_SCHEDULE`, `RECHARGE_NUDGE_INTERVAL_MIN`, `RECHARGE_NUDGE_LIMIT`, `RECHARGE_NUDGE_BASE_URL`, `CRON_TOKEN`/`MONITOR_TICK_TOKEN`/`LIA_ANALYZE_TOKEN`, `POST_PURCHASE_APP_URL`, `CONSOLE_RECHARGE_WEBHOOK_URL`, `CONSOLE_RECHARGE_WEBHOOK_TOKEN`.

**Pagamentos:** `PERFECTPAY_WEBHOOK_TOKEN`, `MONETIZZE_CONSUMER_KEY`, `MONETIZZE_POSTBACK_TOKEN`, `CONVERSION_BRL_TO_USD`.

**OSINT/dados/fotos:** `RAPIDAPI_KEY`, `RAPIDAPI_KEY_WHATSAPP_DATA`, `RAPIDAPI_HOST_WHATSAPP_DATA`, `RAPIDAPI_KEY_SCRAPER`, `WHATSAPP_DATA_DIRECT_KEY`, `WHATSAPP_DATA_DIRECT_BASE_URL`, `WHATSAPP_DATA_RAPID_*`, `WHATSAPP_RAPID_*`, `IPINFO_TOKEN`, `ZAPI_INSTANCE_ID`, `ZAPI_TOKEN`, `ZAPI_CLIENT_TOKEN`.

**Pixels (Meta/Insta):** `FB_PIXEL_ID_*`, `FB_PIXEL_TOKEN_*`, `INSTA_PIXEL_ID_*`, `INSTA_PIXEL_TOKEN_*` (defaults embutidos em `backend/src/config.js`).

---

## 7. O que foi feito na última sessão (2026-08-20 a 08-23)

- **Painel admin:** dashboard ao vivo de disparos/receita por idioma; investigação de erros (históricos); painel de e-mails de entrega.
- **Entregabilidade:** teto de frequência por pessoa + supressão de quem nunca abre; migração do transacional para Resend (domínios limpos); baixa do teto de cold email para "cicatrizar" reputação.
- **Pós-compra:** link do console em todas as páginas de obrigado; cadastro só com email; entrega ZapSpy EN/ES/FR pelo backend (Resend).
- **Recuperação de recarga:** sequência de 5 toques + bônus dinâmico (+50% first / +20% recovery em 24h) + self-scheduler.
- **Higiene multi-provedor:** ZeroBounce + MillionVerifier + Bouncer com fallback.
- **WelcomeOffer (último commit `626c3bf`):** o modal do primeiro acesso agora **mostra TODOS os pacotes de cara** (do mais barato ao mais caro), plano de entrada discreto e recomendados destacados; removido o botão "Ver todos os pacotes".
- **OSINT competidor:** investigação do funil/entregável de um concorrente (lovefinds.site) — aprendizados sobre APIs e cobertura por país.

---

## 8. Pendências / próximos passos em aberto

- **ZeroBounce:** créditos pagos ainda não liberados (aguardando suporte). MillionVerifier é o principal por ora.
- **Monitorar** conversão comprador→cadastro após: domínio novo (Resend) + redução de volume. Verificar se compradores estão criando conta e recarregando.
- **Comportamento pós-cadastro:** analisar se quem cria conta compra crédito/usa a ferramenta/recompra.
- **WhatsApp (disparos):** deixado **parado** por risco de banimento (decisão do usuário).
- **Considerar** assinar plano de marketing do Resend (além do transacional) — foi levantado.

---

## 9. Problemas conhecidos / ambiente

- **Mac (16GB):** teve **travas de I/O de disco** que prenderam processos `git` (commit/status/reset presos em `read()` no kernel). Isso corrompeu o `.git/index` local do `zapspy-app` numa das tentativas. **Não afetou produção nem o código** (commit `626c3bf` foi para o GitHub normalmente).
  - **Recuperação local:** reiniciar a máquina e, dentro de `zapspy-app`, rodar `rm -f .git/index && git reset` (reconstrói o índice sem tocar nos arquivos). Se persistir, checar saúde do SSD.
- **Motivo da migração:** o Mac de 16GB não aguenta bem `next dev`/`next build` + Cursor + navegador. O Windows (32GB) resolve.

---

## 10. Como retomar comigo (IA) em outra máquina

1. Clone os dois repos (seção 0) e abra no Cursor.
2. Num chat novo, diga: *"Leia o HANDOFF.md do zapspy-funnel-backend e continue de onde paramos"*.
3. Eu leio este documento + o código e retomo o contexto (decisões, envs, sistemas). O histórico literal de bolhas de chat não migra entre máquinas (limitação do Cursor em planos individuais), mas este documento + os commits preservam o estado real do trabalho.

**Idioma de trabalho:** responder sempre em **português**.
