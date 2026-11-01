# HANDOFF — Contexto completo do projeto (ZapSpy / WhatsSpy)

> Documento de continuidade. Serve para retomar o trabalho em outra máquina
> (ex.: migração Mac → Windows) sem perder o contexto das conversas anteriores.
> O **código** viaja pelo Git; este documento carrega o **contexto e as decisões**.
>
> Última atualização: 2026-11-01 (repos/remotes e deploy — §0 e §3). Conteúdo
> técnico das demais seções é de 2026-09-03.
>
> **Se a barra lateral do Cursor está vazia, é de propósito.** Em 3/set o banco de
> estado do Cursor (`state.vscdb`) chegou a 145 GB, e 93% disso era UMA conversa
> aberta desde 16/mai — ~85 GB num chat só. Era o que travava a máquina inteira
> (leitura a 24 MB/s, `git status` pendurado 11 min, crashes pedindo reopen). O
> chat foi apagado e o conteúdo dele está em `historico/2026-09-03-5367f962.md`.
> Detalhes, script de limpeza e a regra pra não repetir: seção "Máquina — o Cursor
> estava ocupando 145 GB" no `PENDENCIAS.md`.

---

## 0. TL;DR — como continuar em outro PC

Tudo está no GitHub. Não precisa copiar pastas manualmente.

**Repositórios:**
- **Backend (API + funil + painel admin)** — o mesmo código vive em **dois repos**:
  - `https://github.com/oplorran/guardnest-app.git` → **é daqui que o Render faz o deploy** (desde 2026-10-26, ver §3).
  - `https://github.com/oplorran/zapspy-funnel.git` → repo original, hoje **só arquivo/espelho** (push aqui não deploya nada).
  - O app Node fica na subpasta **`backend/`**.
- **Console / entregável (Next.js):** `https://github.com/oplorran/zapspy-app.git`

**Nomes dos remotes (iguais no Mac e no Windows, desde 2026-11-01):**
- `origin` → `guardnest-app` (deploy)
- `origin-zapspy` → `zapspy-funnel` (arquivo)

**No Windows (uma vez):**
1. Instalar: **Cursor** (login na mesma conta), **Git for Windows**, **Node.js 20 LTS**.
2. Clonar os dois repos **lado a lado** na mesma pasta pai (ex.: `C:\dev\`):
   ```bash
   cd C:\dev
   git clone https://github.com/oplorran/guardnest-app.git zapspy-funnel
   cd zapspy-funnel && git remote add origin-zapspy https://github.com/oplorran/zapspy-funnel.git && cd ..
   git clone https://github.com/oplorran/zapspy-app.git
   ```
3. Instalar dependências:
   ```bash
   cd zapspy-funnel/backend && npm install
   cd ../../zapspy-app && npm install
   ```
4. Abrir a pasta no Cursor e continuar. Num chat novo, aponte para este `HANDOFF.md`.

**Fluxo de trabalho diário:** editar → `git commit` → `git push origin main` → o **Render faz o deploy sozinho** (via `render.yaml`) → `git push origin-zapspy main` para manter o arquivo em dia. Não é preciso rodar a stack completa localmente (Postgres/envios vivem no Render).

> ⚠️ **Trabalhando em 2 máquinas (Mac + Windows):** sempre `git pull --ff-only origin main` **antes** de começar e os **dois pushes** ao terminar, em qualquer uma. O histórico de chat não sincroniza sozinho — por isso existe a pasta `historico/` (ver §10). Fora do Git e que precisa ir à mão: `backend/.env` (`RAPIDAPI_KEY_SNAP`, `PERFECTPAY_API_TOKEN`) e `.env-backups/`.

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

## 3. Deploy (Render)

> **Migrou de Railway → Render em 2026-08-28.** A migração **perdeu tabelas
> antigas**, incluindo a "memória de disparo" (quem já recebeu cada e-mail).
> Isso fez os motores de e-mail reenviarem para quem já tinha recebido (queima
> de reputação). A memória foi **reconstruída a partir do ActiveCampaign** em
> 2026-09-02 (ver §7). Se algo de e-mail parecer "reenviando pra todo mundo",
> suspeite dessa memória.

> **2026-10-26: o Render suspendeu o serviço `zapspy-funnel`** (suspensão de
> conteúdo, direcionada só a esse serviço). O funil foi recriado como
> **`guardnest-web`** a partir de um repo novo, **`oplorran/guardnest-app`**
> (remote `origin`). Detalhes em `historico/2026-10-26-09fddcc1.md`.

- **Dois serviços** no Render (via `render.yaml` na raiz): `backend/` (serviço `guardnest-web`, repo `guardnest-app`) e `zapspy-app/` (repo `zapspy-app`).
- **Git push → deploy automático.** `main` do `guardnest-app` dispara o build do backend; `main` do `zapspy-app`, o do console. **Push no `zapspy-funnel` não deploya nada** — é só arquivo.
- Alterar env no Render **não** redeploya sozinho: depois de mudar variável, dispare um deploy manual.
- Segredos e configs ficam em **Environment do Render** (NÃO no Git — `.env`/`.env.local` são ignorados).
- Acesso via API: `RENDER_API_KEY`. O `DATABASE_URL` interno só resolve dentro do Render;
  para rodar scripts localmente contra o banco, use `backend/_scripts/_db-ext.js --url`
  (URL externa). Ver o cabeçalho do `PENDENCIAS.md` para o passo exato.
- Observação: o código ainda lê algumas envs herdadas do Railway
  (`RAILWAY_PUBLIC_DOMAIN`, `RAILWAY_STATIC_URL`) só para montar CORS/origens —
  inofensivas se ausentes no Render.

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

## 6. Variáveis de ambiente (nomes — valores ficam no Render)

> Lista dos nomes mais relevantes. **Nunca commitar valores.** Copie do Environment do Render.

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

### Sessão 2026-08-23 (analytics + recarga)

- **Card no `/admin` — "Funil Comprador→Cadastro→Recarga"** (commit `a15e143`): coorte diária por data da 1ª compra (BRT), comparativo **Antes (12d) × Desde as melhorias** (`BUYER_FUNNEL_GO_LIVE`, default `2026-08-22`), reativação da base e referência all-time. Arquivos: `src/lib/buyer-funnel.ts`, `src/components/admin/BuyerFunnelCard.tsx`, fiado em `src/app/admin/page.tsx`.
- **Diagnóstico da recarga (números reais):**
  - Intenção→compra: 1.231 abriram checkout → **47,8% compraram**, 52,2% abandonaram.
  - Funil 30d: paywall→abrir loja **95,6%** (ótimo), **abrir→pagar só 54%** (é aqui o vazamento).
  - Mix: **p1 (entrada) = ~64% do volume**; recompra saudável (**32,4%** voltam, média 1,58).
  - **Demanda latente: 1.374 usuários** (usaram, saldo <80, nunca recarregaram) — **99,9% já e-mailados**, nenhum dormente, **90% EN**. Conclusão: gargalo é **oferta**, não alcance.
- **Melhoria da oferta no "momento do dinheiro"** (commit `16d2ac7`) — atrás do `CREDITS_FIRST_RECHARGE_BONUS_PCT` existente, só para 1ª recarga (recomprador não muda):
  - `WelcomeOffer.tsx`: card do pacote passa a mostrar o **total turbinado** que o first-timer recebe de fato (`(créditos+bônus)×1,5`), com base riscado e selo "+X · 1ª recarga +50%". Antes a oferta se subvendia ~50%.
  - `mailer.ts`: e-mail de **saldo baixo** ganhou **callout concreto** (🎁 +50% na 1ª recarga) em vez do "bônus genérico", só para quem nunca recarregou.
  - `cron/recharge-nudge/route.ts`: identifica 1ª recarga (`has_approved`) e passa `firstBonusPct`/`isFirstRecharge` ao e-mail.
- **Mailer verificado funcionando:** envios via Resend com timestamps fresquíssimos (`low_balance_emailed_at`/`recovery_emailed_at` marcados minutos atrás), self-scheduler rodando. **Atenção:** o count diário de "recovery" conta *linhas* (o cron marca todas as linhas pendentes do comprador por envio) — superestima os e-mails reais; o número real é de compradores distintos.

### Sessão 2026-08-28 a 09-03 (Render + reconstrução de e-mail + Tinder + CRM)

- **Migração Railway → Render (28/ago):** perdeu tabelas antigas → memória de disparo sumiu (ver §3).
- **Reconstrução da memória de disparo (02/set):** a partir do ActiveCampaign, via `backend/_scripts/reconstruir-dispatch-ac.js`. Recompôs quem já passou por cada lista (v3 118k, v4 ~110k, insta launch 143k, insta recovery 12,7k) e restaurou 2.023 opt-outs no `global_blocks`. Objetivo: parar de reenviar o mesmo e-mail e poder religar o insta launch (o motor que mais vendia) com segurança. **Plano em aberto:** sequência nova `insta_launch_v2` com copy nova, base inteira (171k válidos/Million) uma vez, ordem 108k nunca-contactados → abridores/clicadores → nunca-abriram, teto 25k/dia. *Decisão do Pablo:* copy nova só Insta ou Zap também.
- **🆕 Funil Tinder (Tinder Spy):** funil completo novo — entrega, checkout PerfectPay (9 produtos/PPU), fotos reais do alvo, recuperação, conversas como diálogo real, e o **gênero declarado pelo lead dirige a copy** (app, "analyzing", CTA). Rota `admin`/entrega em `tinder-spy.js`. Última sessão de código: 03/set 11:05.
- **🆕 CRM com IA (atendimento/retenção):** oferta de retenção escalonada (300/500/800), **aceite por "sim" na mensagem credita sozinho**, monitor liga no aceite, IA responde ≤15 min **sem citar prazo de garantia** e sem contestar o cliente. Card frio de retenção no console foi desligado por padrão (`TICKET_RETENTION_CREDITS`). Eventos em `support_events`; aceites em `retention_accepted_at`/`zapspy_owed_credits`.
- **Scripts de diagnóstico (só leitura):** `backend/_scripts/checagem-diaria.js` (vendas + e-mail) e `checagem-produto.js` (conta/crédito/uso/ativação/recarga). Precisam de `RENDER_API_KEY` e `DATABASE_URL` (externo via `_db-ext.js --url`).

---

## 8. Pendências / próximos passos em aberto

- **ZeroBounce:** ❌ **descontinuado** (08-23) — falta só **pedir reembolso** no painel/suporte do ZeroBounce (créditos nunca liberados). **Já estava 100% off:** `ZEROBOUNCE_API_KEY` **não está configurada** no serviço `zapspy-funnel` (só `MILLIONVERIFIER_API_KEY`), então `isConfigured()=false` e 0 registros no `email_validation`. Nada a remover no Render nem no código. **MillionVerifier assumiu 100%** (validou ~27k, **94,3% sendable**: valid 89,1% + unknown/catch-all; 5,7% barrados como inválidos).
- **Monitorar** conversão comprador→cadastro após: domínio novo (Resend) + redução de volume. ✅ *Resolvido:* card no `/admin` (ver §7, sessão 08-23) acompanha isso ao vivo.
- **Comportamento pós-cadastro:** analisar se quem cria conta compra crédito/usa a ferramenta/recompra. 🔄 *Em andamento:* recarga diagnosticada em 08-23; funil dentro do console já existe (`getConversionFunnel`).
- **Medir efeito das melhorias de oferta (08-23):** acompanhar no card `/admin` e no funil 30d se **abrir→pagar** (hoje 54%) e a **recarga das coortes recentes** sobem. Maior efeito esperado no público **EN** (90% dos latentes).
- **Abandono no checkout (open→pay, ~46% desistem):** próxima grande alavanca de recarga — ainda **não atacada** (1-clique, urgência, prova, menos atrito no checkout PerfectPay).
- **Entregabilidade / reputação do domínio:** volume alto de recovery (sequência de 5 toques processando backlog) — vigiar reputação antes de escalar mais e-mail.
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
3. Eu leio este documento + o código e retomo o contexto (decisões, envs, sistemas).

**Onde está a memória do projeto** (três camadas, da mais curta pra mais longa):

- **`PENDENCIAS.md`** (raiz) — o que está em espera, com o limiar de decisão de
  cada item e o que já foi verificado e fechado. É o arquivo pra abrir "no dia
  seguinte". Roda `cd backend && node _scripts/checagem-diaria.js` (~8s) e ele
  mede quase toda a parte de e-mail sozinho.
- **`historico/`** — as conversas inteiras com o agente, em Markdown. Antes isto
  vivia só em `~/.cursor/` e sumia na troca de máquina; agora é gerado por
  `backend/_scripts/historico-export.js` e versionado. Um hook em
  `.cursor/hooks.json` roda o export ao fim de cada resposta, então não depende
  de ninguém lembrar. As credenciais são redigidas na exportação.
- **Este documento** — arquitetura e decisões estruturais, escrito à mão.

**Idioma de trabalho:** responder sempre em **português**.
