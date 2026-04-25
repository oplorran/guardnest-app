# ZapSpy Funnel — Documentação Completa do Projeto

> **Objetivo**: Documento para onboarding de assistentes IA (Claude, GPT, etc.) ou novos desenvolvedores. Explica toda a arquitetura, fluxo do funil, integrações, e como fazer modificações.

---

## 1. Visão Geral do Projeto

### O que é

**ZapSpy** é um funil de vendas de alta conversão para um produto digital de "espionagem de WhatsApp". O produto promete recuperar mensagens apagadas, fotos, vídeos e localização de um número de telefone — tudo via tecnologia de análise de dados.

### Público-alvo

- Pessoas que suspeitam de traição do parceiro(a)
- Já tentaram outros apps espiões que não funcionaram (mSpy, FlexiSpy, etc.)
- Buscam prova definitiva antes de confrontar ou tomar decisões

### Idiomas suportados

| Código | Idioma | Variantes |
|---|---|---|
| `espanhol` / `mtz-es` | Espanhol | dark + light |
| `ingles` / `mtz-en` | Inglês | dark + light |
| `frances` | Francês | dark + light |
| `portugues` | Português | dark + light |

> **mtz-*** = Variantes que usam Monetizze como gateway de pagamento (vs. PerfectPay/Centerpag nas outras).

---

## 2. Arquitetura Geral

```
┌─────────────────────────────────────────────────────────────────────┐
│                          INFRAESTRUTURA                              │
├─────────────────────────────────────────────────────────────────────┤
│                                                                      │
│   ┌─────────────┐    ┌─────────────┐    ┌─────────────┐             │
│   │   Railway   │    │  Cloudflare │    │   GitHub    │             │
│   │   (Host)    │◄───│    (CDN)    │◄───│   (Repo)    │             │
│   └─────────────┘    └─────────────┘    └─────────────┘             │
│          │                                     │                     │
│          ▼                                     │                     │
│   ┌─────────────┐                              │                     │
│   │ PostgreSQL  │                         git push                   │
│   │  (Railway)  │                              │                     │
│   └─────────────┘                              │                     │
│                                                ▼                     │
│                                    ┌───────────────────┐            │
│                                    │   Auto-deploy     │            │
│                                    │   (Railway CI)    │            │
│                                    └───────────────────┘            │
│                                                                      │
└─────────────────────────────────────────────────────────────────────┘
```

### Domínios

| Domínio | Uso |
|---|---|
| `go.zappdetect.com` | Funil principal (usuários finais) |
| `zapspy-funnel-production.up.railway.app` | Backend Railway direto |

---

## 3. Estrutura de Diretórios

```
zapspy-funnel-backend/
├── backend/                    # API Node.js (Express)
│   ├── server.js              # Ponto de entrada principal
│   ├── src/
│   │   ├── routes/            # Rotas da API
│   │   │   ├── public.js      # Rotas públicas (/api/leads, /api/whatsapp-check, etc.)
│   │   │   ├── postbacks.js   # Webhooks de pagamento (Monetizze, PerfectPay)
│   │   │   ├── admin-*.js     # Rotas do painel admin
│   │   │   └── ...
│   │   ├── services/          # Lógica de negócios
│   │   │   ├── monetizze.js   # Integração Monetizze
│   │   │   ├── activecampaign.js # Email automation
│   │   │   └── ...
│   │   ├── middleware/        # Middlewares Express
│   │   │   └── cloaking.js    # Sistema anti-fraude/cloaking
│   │   └── database.js        # Pool PostgreSQL
│   ├── public/                # Assets do painel admin
│   └── package.json
│
├── perfectpay/                 # FRONTEND DO FUNIL (HTML estático)
│   ├── espanhol/              # Funil em espanhol
│   │   ├── index.html         # Página de cadastro/login
│   │   ├── quiz/index.html    # Quiz de 3 perguntas
│   │   ├── phone.html         # Página da VSL + validação telefone
│   │   ├── conversas.html     # Preview de conversas (blur)
│   │   ├── cta-unified.html   # CTA final (página de venda)
│   │   ├── light/             # Variante tema claro
│   │   │   └── (mesmos arquivos)
│   │   ├── upsell/            # Páginas de upsell pós-compra
│   │   ├── remarketing/       # Páginas de retargeting
│   │   └── recovery/          # Páginas de recuperação
│   ├── ingles/                # Funil em inglês (mesma estrutura)
│   ├── frances/               # Funil em francês
│   ├── portugues/             # Funil em português
│   ├── mtz-es/                # Espanhol + Monetizze
│   ├── mtz-en/                # Inglês + Monetizze
│   └── shared/                # CSS/JS compartilhado
│
├── railway.toml               # Config de deploy Railway
└── README.md
```

---

## 4. Fluxo do Funil (Jornada do Usuário)

```
┌─────────────────────────────────────────────────────────────────────┐
│                        JORNADA DO USUÁRIO                            │
├─────────────────────────────────────────────────────────────────────┤
│                                                                      │
│  1. CADASTRO                    2. QUIZ                              │
│  ┌─────────────┐               ┌─────────────┐                      │
│  │ index.html  │──────────────▶│ quiz/       │                      │
│  │             │               │ index.html  │                      │
│  │ - Nome      │               │             │                      │
│  │ - Telefone  │               │ 3 perguntas │                      │
│  │   do alvo   │               │ emocionais  │                      │
│  └─────────────┘               └──────┬──────┘                      │
│                                       │                              │
│  3. VSL + LOADING                     ▼                              │
│  ┌─────────────────────────────────────────┐                        │
│  │              phone.html                  │                        │
│  │                                          │                        │
│  │  - Busca foto do WhatsApp (API)          │                        │
│  │  - Animação "Fingerprint biometric"      │                        │
│  │  - Loading dramático                     │                        │
│  │  - VSL com 6 depoimentos                 │                        │
│  │  - Retenção: viewers, urgência, etc.     │                        │
│  └────────────────────┬─────────────────────┘                        │
│                       │                                              │
│  4. CONVERSAS                 5. CTA (VENDA)                         │
│  ┌─────────────┐            ┌─────────────────────────────────────┐ │
│  │conversas.   │───────────▶│         cta-unified.html            │ │
│  │html         │            │                                      │ │
│  │             │            │  - Foto do alvo ampliada             │ │
│  │ Preview de  │            │  - Countdown urgência                │ │
│  │ mensagens   │            │  - OSINT reveal block                │ │
│  │ borradas    │            │  - Comparativo vs concorrentes       │ │
│  │             │            │  - Timeline 24h interceptado         │ │
│  │ Áudio blur  │            │  - Pricing: Básico vs Completo       │ │
│  │             │            │  - Garantias + social proof          │ │
│  └─────────────┘            │  - Exit intent modal                 │ │
│                             └──────────────┬──────────────────────┘ │
│                                            │                         │
│                                            ▼                         │
│                             ┌─────────────────────────────────────┐ │
│                             │     CHECKOUT (Monetizze/PerfectPay) │ │
│                             └─────────────────────────────────────┘ │
│                                                                      │
└─────────────────────────────────────────────────────────────────────┘
```

---

## 5. Backend API — Principais Endpoints

### Rotas Públicas (`/api/...`)

| Método | Rota | Descrição |
|---|---|---|
| POST | `/api/leads` | Salva lead (nome, telefone alvo, idioma) |
| GET | `/api/whatsapp-check?phone=XXX` | Busca foto do WhatsApp + valida número |
| GET | `/api/avatar?phone=XXX` | Proxy para foto do WhatsApp (evita CORS) |
| GET | `/api/geo?lang=XX` | Geolocalização do IP do usuário |
| POST | `/api/capi` | Envia evento pro Facebook CAPI |
| GET | `/api/t/:id/open.gif` | Tracking de abertura de email |

### Rotas de Postback (Webhooks)

| Método | Rota | Descrição |
|---|---|---|
| POST | `/api/postback/monetizze` | Webhook Monetizze (compra, cancelamento, etc.) |
| POST | `/api/postback/perfectpay` | Webhook PerfectPay |
| POST | `/api/postback/suitpay` | Webhook SuitPay |

### Rotas Admin (`/api/admin/...`)

| Método | Rota | Descrição |
|---|---|---|
| POST | `/api/admin/login` | Login do painel admin |
| GET | `/api/admin/leads` | Lista leads com filtros |
| GET | `/api/admin/stats` | Dashboard de estatísticas |
| GET | `/api/admin/ab-tests` | Testes A/B |
| GET | `/api/admin/cloaking` | Stats do sistema de cloaking |

---

## 6. Integrações Externas

### 6.1 WhatsApp Profile Check

Busca foto de perfil do WhatsApp pelo número. Fluxo:

```
1. RapidAPI (whatsapp-data1) → tenta primeiro
2. Z-API → fallback se Rapid falhar
3. Cache 12h no PostgreSQL
```

**Variáveis de ambiente:**
- `RAPIDAPI_KEY`
- `ZAPI_INSTANCE`, `ZAPI_TOKEN`, `ZAPI_CLIENT_TOKEN`

### 6.2 Facebook Conversions API (CAPI)

Envia eventos de conversão server-side para melhor atribuição.

**Pixels por idioma:**
- EN: `726299943423075`
- ES: `534495082571779`
- PT: `820651673268238`

**Variáveis:**
- `FB_PIXEL_TOKEN_EN`, `FB_PIXEL_TOKEN_ES`, `FB_PIXEL_TOKEN_PT`

### 6.3 Gateways de Pagamento

| Gateway | Variantes | Webhook |
|---|---|---|
| **Monetizze** | mtz-en, mtz-es | `/api/postback/monetizze` |
| **PerfectPay/Centerpag** | todas as outras | `/api/postback/perfectpay` |

### 6.4 ActiveCampaign (Email)

Automações de email para:
- Carrinho abandonado
- Vendas canceladas
- Recuperação de leads

**Variáveis:**
- `AC_API_URL`
- `AC_API_KEY`

### 6.5 Sistema de Cloaking

Protege o funil de:
- Revisores (Facebook, Google)
- Concorrentes copiando
- Tráfego não-alvo

**Regras:**
- Bloqueia desktop (mobile-only)
- Bloqueia países específicos (ex: BR para funis ES/EN)
- Redireciona para "white page" se bloqueado

**Variáveis:**
- `CLOAKING_ENABLED`
- `CLOAKING_WHITE_URL`
- `CLOAKING_BLOCKED_COUNTRIES`
- `CLOAKING_BYPASS_TOKEN` (para devs testarem)

---

## 7. localStorage — Dados Persistentes

O funil usa `localStorage` extensivamente para passar dados entre páginas:

| Chave | Descrição | Setado em |
|---|---|---|
| `userName` | Nome do usuário que cadastrou | index.html |
| `targetPhone` | Telefone do alvo (completo) | index.html |
| `targetAvatar` | URL da foto do WhatsApp do alvo | phone.html |
| `targetName` | Nome do alvo (se disponível) | phone.html |
| `userCity` | Cidade do usuário (geoloc) | phone.html |
| `userState` | Estado do usuário | phone.html |
| `deletedMsgs` | Contagem fake de msgs apagadas | phone.html |
| `osint` | Dados OSINT simulados | phone.html |
| `gender` | Gênero do alvo (male/female) | URL param |

---

## 8. Deploy e CI/CD

### Railway

O projeto faz deploy automático no Railway a cada push para `main`:

```bash
git push origin main
# Railway detecta, builda, e deploya automaticamente
```

**Configuração:** `railway.toml`
```toml
[build]
builder = "NIXPACKS"
nixpacksConfigPath = "backend/nixpacks.toml"
watchPatterns = ["backend/**", "perfectpay/**"]

[deploy]
startCommand = "cd backend && node server.js"
```

### Comandos Úteis

```bash
# Ver logs no Railway
railway logs

# Rodar localmente
cd backend && npm run dev

# Migrar banco de dados
cd backend && npm run db:migrate
```

---

## 9. Banco de Dados (PostgreSQL)

### Tabelas Principais

| Tabela | Descrição |
|---|---|
| `leads` | Todos os leads capturados |
| `sales` | Vendas confirmadas |
| `refunds` | Reembolsos |
| `ab_tests` | Configuração de testes A/B |
| `whatsapp_cache` | Cache de fotos do WhatsApp |
| `email_sends` | Emails enviados (tracking) |
| `cloaking_stats` | Estatísticas do cloaking |

### Conexão

```javascript
// backend/src/database.js
const { Pool } = require('pg');
const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: false }
});
```

---

## 10. Modificando o Funil

### Padrão para modificar arquivos HTML

Como temos 12 variantes (6 idiomas × 2 temas), usamos **scripts Python** para aplicar mudanças em batch:

```python
# Exemplo: aplicar mudança em todos os cta-unified.html
import os, re

files = [
    'perfectpay/espanhol/cta-unified.html',
    'perfectpay/espanhol/light/cta-unified.html',
    'perfectpay/mtz-es/cta-unified.html',
    'perfectpay/mtz-es/light/cta-unified.html',
    # ... etc
]

for f in files:
    with open(f) as fp: html = fp.read()
    # Fazer substituição
    html = html.replace('OLD_TEXT', 'NEW_TEXT')
    with open(f, 'w') as fp: fp.write(html)
```

### Arquivos principais por página

| Página | Arquivo | Principais elementos |
|---|---|---|
| Cadastro | `index.html` | Form de nome + telefone |
| Quiz | `quiz/index.html` + `quiz/script.js` | 3 perguntas, SIGNAL_MAP |
| VSL/Loading | `phone.html` | Fingerprint screen, VSL embed, loading animations |
| Conversas | `conversas.html` | Preview mensagens, áudio blur |
| CTA (venda) | `cta-unified.html` | Pricing, garantias, social proof, exit intent |

---

## 11. Features Implementadas (Onda 1)

| Feature | Descrição | Localização |
|---|---|---|
| Quiz 3 perguntas | Reduzido de 5 para 3 | `quiz/index.html` |
| Fingerprint biometric | Animação de scan | `phone.html` |
| VSL retention | Viewers ao vivo, headline urgente | `phone.html` |
| Áudio blur | Player com áudio borrado | `conversas.html` |
| Timeline 24h | "Últimas 24h interceptadas" | `cta-unified.html` |
| Comparativo | WhatsApp Spy vs mSpy, FlexiSpy | `cta-unified.html` |
| OSINT reveal | Sinais cruzados (Telegram, breaches) | `cta-unified.html` |
| Stealth mode | "Por que nunca descobrem" | `cta-unified.html` |
| Personalização H1 | Nome do usuário no título | `cta-unified.html` |
| Foto alvo ampliada | Avatar com borda pulsante | `cta-unified.html` |
| Exit intent | Modal "Wait — Don't Lose..." | `cta-unified.html` |
| Geo localização | Cidade do usuário na scarcity | `cta-unified.html` |

---

## 12. Git — Repositório

```bash
# Clone
git clone https://github.com/oplorran/zapspy-funnel.git

# Principais branches
main        # Produção (auto-deploy)

# Workflow típico
git add -A
git commit -m "feat: descrição da mudança"
git push origin main
```

**Últimos commits relevantes:**
- `fix(geo): localize fakeCity per language + use localStorage as smart fallback`
- `fix(mobile): correct VSL/phone overflow + sticky CTA transparency`
- `feat: WAVE1 — personalize CTA + OSINT reveal + stealth mode`

---

## 13. Troubleshooting Comum

### Problema: Cidade aparece como "Unknown"/"Desconocida"

**Causa:** API de geolocalização falhou e salvou placeholder no localStorage.

**Fix:** O código agora verifica placeholders e re-fetcha:
```javascript
var needsFetch = !savedCity || savedCity === 'Unknown' || savedCity === 'Desconocida' || ...
```

### Problema: Overflow horizontal no mobile

**Causa:** Strings longas (hex, telefones) quebrando layout.

**Fix:**
```css
.container { overflow-x: hidden; }
.card { overflow: hidden; min-width: 0; }
.text { overflow-wrap: anywhere; word-break: break-word; }
```

### Problema: CTA transparente/ilegível

**Causa:** Variáveis CSS de tema resolvendo para cores erradas.

**Fix:** Hardcode cores críticas:
```css
.sticky-cta-data-grid span { color: #1f2937 !important; }
```

---

## 14. Variáveis de Ambiente Necessárias

```bash
# Obrigatórias
DATABASE_URL=
JWT_SECRET=
ADMIN_EMAIL=
ADMIN_PASSWORD=

# WhatsApp check
RAPIDAPI_KEY=
ZAPI_INSTANCE=
ZAPI_TOKEN=
ZAPI_CLIENT_TOKEN=

# Facebook CAPI
FB_PIXEL_TOKEN_EN=
FB_PIXEL_TOKEN_ES=
FB_PIXEL_TOKEN_PT=

# Email
AC_API_URL=
AC_API_KEY=

# Cloaking
CLOAKING_ENABLED=true
CLOAKING_WHITE_URL=
CLOAKING_BYPASS_TOKEN=
```

---

## 15. Contatos e Recursos

| Recurso | Link |
|---|---|
| Repositório | https://github.com/oplorran/zapspy-funnel |
| Railway Dashboard | https://railway.app |
| Monetizze | https://monetizze.com.br |
| ActiveCampaign | https://activecampaign.com |
| RapidAPI | https://rapidapi.com |
| Z-API | https://z-api.io |

---

*Documento gerado em: 2026-04-25*
*Última atualização: Onda 1 completa + fixes de geo/mobile/CTA*
