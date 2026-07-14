# Insta Stalker - Funnel Integration

## Visão Geral

Insta Stalker é um funil de vendas para "espionagem" de Instagram integrado ao backend do ZapSpy.

## URLs

- **Espanhol**: `/insta-es/`
- **Inglês**: `/insta-en/`

## Variáveis de Ambiente Necessárias

Adicione estas variáveis no Railway/ambiente:

```env
# ======================================
# INSTA STALKER CONFIG
# ======================================

# API key já existente no projeto (compartilhada)
# RAPIDAPI_KEY=xxx (já configurada)

# Ou usar key separada só para Insta
# RAPIDAPI_KEY_INSTA=xxx

# ======================================
# PIXEL (OBRIGATÓRIO)
# ======================================

# Pixel ID do Facebook para Insta Stalker (Espanhol)
INSTA_PIXEL_ID_ES=YOUR_PIXEL_ID_ES

# Pixel ID do Facebook para Insta Stalker (Inglês)
INSTA_PIXEL_ID_EN=YOUR_PIXEL_ID_EN

# ======================================
# PIXEL TOKEN (PARA CAPI - OPCIONAL)
# ======================================

# Access Token do Pixel para CAPI (Espanhol)
INSTA_PIXEL_TOKEN_ES=YOUR_PIXEL_TOKEN_ES

# Access Token do Pixel para CAPI (Inglês)
INSTA_PIXEL_TOKEN_EN=YOUR_PIXEL_TOKEN_EN

# Habilitar CAPI
INSTA_CAPI_ENABLED=true

# ======================================
# CHECKOUT (OBRIGATÓRIO) — 2 PLANOS
# ======================================
# Cada plano é um produto separado no PerfectPay:
#   Basic    = $37
#   Complete = $67 (com bônus)

# Inglês
INSTA_CHECKOUT_URL_EN_BASIC=https://go.perfectpay.com.br/PPU3xxxxBASIC
INSTA_CHECKOUT_URL_EN_COMPLETE=https://go.perfectpay.com.br/PPU3xxxxCOMPLETE

# Espanhol
INSTA_CHECKOUT_URL_ES_BASIC=https://go.perfectpay.com.br/PPU3yyyyBASIC
INSTA_CHECKOUT_URL_ES_COMPLETE=https://go.perfectpay.com.br/PPU3yyyyCOMPLETE

# Preços exibidos no front (default 37 / 67, moeda USD)
INSTA_PRICE_BASIC=37
INSTA_PRICE_COMPLETE=67
INSTA_CURRENCY=USD

# (Opcional / legado) URL única — usada como fallback se as de plano não existirem
# INSTA_CHECKOUT_URL_EN=https://go.perfectpay.com.br/PPU3yyyy
# INSTA_CHECKOUT_URL_ES=https://go.perfectpay.com.br/PPU3xxxx
```

> A rota `GET /api/insta/config` é **pública** (o pixel e o checkout rodam para visitantes anônimos). Ela retorna apenas pixel IDs (que já são públicos) e URLs de checkout — **nunca** os tokens de CAPI.

## Fluxo do Funil (redesign SPYGRAM, tema claro)

1. **Landing + Quiz** (`index.html`)
   - Quiz de 3 etapas (o que descobrir / gênero / modo invisível)
   - Usuário digita @username do Instagram + modal de confirmação do perfil real
   - Evento: `ViewContent` (busca iniciada)

2. **Análise** (`analyzing.html`)
   - "Quebra de senha" / túnel seguro / autenticação com barras de progresso + vídeo
   - Auto-redirect para o feed
   - Evento: `Lead`

3. **Feed** (`feed.html`)
   - Posts reais do perfil + stories/urgência + notificações de geo real
   - Selos de conteúdo suspeito

4. **Direct** (`direct.html`) + **Chats** (`chat-1..5.html`)
   - DMs simuladas com selos "SUSPICIOUS MESSAGE" / "SUSPICIOUS LOCATION"
   - Threads com blur/áudio/localização + modal de desbloqueio

5. **Relatório / CTA** (`cta.html`)
   - Relatório rico: resumo, palavras-chave, áudios, fotos, mapa, FAQ, prova social
   - **2 planos**: Basic $37 / Complete $67 (com bônus)
   - Evento: `InitiateCheckout`

## API Endpoints (Pro-Social RapidAPI)

### Configuração
- `GET /api/insta/config` - Configuração pública (pixel IDs, checkout URLs)
- `GET /api/insta/stats` - Estatísticas para admin panel

### Leads & Tracking
- `POST /api/insta/lead` - Captura lead
- `POST /api/insta/capi` - Envia evento para Facebook CAPI

### Perfil do Usuário
- `GET /api/insta/userid?username=xxx` - ID do usuário
- `GET /api/insta/userinfo?userid=xxx` - Info do perfil por ID
- `GET /api/insta/userinfo-username?username=xxx` - Info por username

### Conexões
- `GET /api/insta/userfollowers?username_or_id=xxx` - Seguidores
- `GET /api/insta/userfollowing?username_or_id=xxx` - Seguindo

### Conteúdo
- `GET /api/insta/userposts?userid=xxx` - Posts do feed
- `GET /api/insta/userreels?userid=xxx` - Reels
- `GET /api/insta/userstories?userid=xxx` - Stories (se públicos)
- `GET /api/insta/userhighlights?userid=xxx` - Destaques
- `GET /api/insta/highlightdetail?highlight_id=xxx` - Stories de um destaque
- `GET /api/insta/usertagged?userid=xxx` - Posts em que foi marcado

### Posts Específicos
- `GET /api/insta/postinfo?shortcode=xxx` - Detalhes de um post
- `GET /api/insta/postcomments?media_id=xxx` - Comentários
- `GET /api/insta/postlikers?media_id=xxx` - Quem curtiu

### Descoberta
- `GET /api/insta/search?query=xxx` - Buscar usuários
- `GET /api/insta/similarusers?userid=xxx` - Usuários similares

### Utilidades
- `GET /api/insta/proxy-img?url=xxx` - Proxy para imagens (evita CORS)

## Cloaking

O cloaking do ZapSpy é aplicado automaticamente:
- Bots/crawlers → página segura
- Desktop → página segura (se configurado)
- Brasil → página segura (se configurado)
- VPN/Datacenter → página segura (se ativado)

## Banco de Dados

Tabela `insta_stalker_leads`:
- `id` - ID único
- `username_searched` - @ buscado
- `visitor_id` - ID do visitante
- `fbc`, `fbp` - Cookies do Facebook
- `utm_*` - Parâmetros UTM
- `language` - es/en
- `converted` - Se converteu
- `created_at` - Data/hora

## Tracking Events

| Evento | Quando | Dados |
|--------|--------|-------|
| `PageView` | Cada página | - |
| `ViewContent` | Busca perfil | username |
| `Lead` | Vê feed/direct | username |
| `InitiateCheckout` | Clica checkout | username, value |
| `Purchase` | Pós-venda | value, tx_id |

## Como Configurar

1. Configure as variáveis de ambiente no Railway
2. Crie o produto no PerfectPay
3. Configure o webhook do PerfectPay para `/api/postback/perfectpay`
4. Acesse `/insta-es/` ou `/insta-en/` para testar
