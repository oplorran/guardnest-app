# ZapSpy --- Checkout, Pixel & Conversions API

**Documentação técnica do sistema de checkout e rastreamento (Pixel +
CAPI)**

-   **Repositório:** `github.com/oplorran/guardnest-app`
-   **Deploy:** Render (`guardnest-web`)
-   **Runtime:** Node 20 / Express
-   **Documento de origem:** `ZapSpy-Checkout-Pixel-CAPI.pdf`
-   **Data indicada no documento de origem:** 25/11/2026

------------------------------------------------------------------------

## 1. Visão geral

O sistema possui dois subsistemas independentes que se encontram no
momento da compra:

-   **Checkout:** leva o lead do funil até o checkout da Paggins e
    ajusta a página de pagamento.
-   **Pixel + CAPI:** rastreamento duplo (navegador + servidor) dos
    eventos de conversão para o Meta, deduplicados pelo mesmo
    `event_id`.

Os três eventos relevantes para o negócio são:

-   `PageView`
-   `InitiateCheckout`
-   `Purchase`

### Fluxo resumido

1.  O lead navega pelo funil (`cta.html`).
2.  `checkout.js` monta a URL e envia o evento `InitiateCheckout`.
3.  O lead é redirecionado para a Paggins.
4.  `widget.js` ajusta a página de pagamento.
5.  A plataforma de pagamento envia um postback quando a venda é
    aprovada.
6.  O backend envia `Purchase` via CAPI.

### Localização dos arquivos no repositório

Todos os arquivos estão no mesmo repositório/servidor. Os caminhos são
relativos à raiz do repositório.

  ---------------------------------------------------------------------------------
  Componente                          Caminho
  ----------------------------------- ---------------------------------------------
  Páginas do funil Instagram          `backend/public/insta-stalker/<idioma>/`

  Scripts JS do funil                 `backend/public/insta-stalker/<idioma>/js/`

  Script do checkout Paggins          `backend/public/js/widget.js`

  Rotas de API                        `backend/src/routes/`

  Serviços (CAPI, domínios)           `backend/src/services/`

  Bootstrap do servidor               `backend/server.js`
  ---------------------------------------------------------------------------------

------------------------------------------------------------------------

## 2. Parte 1 --- Checkout

Existem dois scripts com funções diferentes: um executa no funil e o
outro dentro da página da Paggins.

### 2.1 `checkout.js` --- executado no funil

**Arquivo:** `backend/public/insta-stalker/<idioma>/js/checkout.js`

Existe uma versão por idioma, incluindo `en`, `es`, `pt`, `fr`, `it`,
`de` e variantes `iso`.

**Quando executa:** na página `cta.html`, quando o lead clica no botão
de compra (`[data-checkout]`).

**Ordem de execução:**

1.  Lê o plano clicado (`basic` ou `complete`), o username do alvo e os
    dados do lead (nome/e-mail) no `localStorage`.
2.  Dispara `AddToCart` e `InitiateCheckout` via CAPI usando
    `navigator.sendBeacon`. O `sendBeacon` permite que o envio sobreviva
    ao redirecionamento; uma chamada `fetch` normal poderia ser
    cancelada pela navegação.
3.  Monta a URL do checkout Paggins com os parâmetros `vid`,
    `insta_user`, `plan`, `name`, `email`, UTMs e referência do
    afiliado.
4.  Grava `checkout_started_at`, `plan` e `username` no `localStorage` e
    redireciona para a Paggins.

**Trecho ilustrativo:**

``` javascript
var cart = {
  value: price,
  currency: currency,
  content_type: 'product',
  content_ids: ['app_' + plan],
  content_name: 'App',
  num_items: 1
};

sendCAPIEvent('AddToCart', cart, newEventId('atc'));
sendCAPIEvent('InitiateCheckout', cart, icEventId);

var target = buildUrl(urlForPlan(config, plan), username, plan);
window.location.href = target;
```

**Nota de conformidade:** `content_name` deve permanecer com o rótulo
neutro `App`, nunca com nomes como `Instagram` ou `Gram Detect`, para
não revelar o conteúdo da oferta ao Meta por meio do Pixel.

### 2.2 `widget.js` --- executado dentro da Paggins

**Arquivo:** `backend/public/js/widget.js`

**Disponibilização:** rota Express `GET /js/widget.js`, definida em
`backend/server.js`. A rota libera CORS porque o script é executado em
outro domínio.

Trecho da rota:

``` javascript
app.get('/js/widget.js', (req, res) => {
  res.set('Access-Control-Allow-Origin', '*');
  res.set('Cross-Origin-Resource-Policy', 'cross-origin');
  res.set('Cache-Control', 'no-cache');
  res.sendFile(path.join(__dirname, 'public', 'js', 'widget.js'));
});
```

**Como é carregado na Paggins:** a URL
`https://go.zappdetect.com/js/widget.js?v=NN` é inserida no campo de
script personalizado do painel da Paggins. O nome `widget` funciona como
disfarce, aparentando ser um chat semelhante ao Tawk.to.

**Funções da versão v23 ("leve"):**

-   Esconde o texto de assinatura/recorrência via CSS em
    `[data-testid="subscription-terms"]`.
-   Faz uma varredura leve por textos como "por mês", "monthly" e
    "subscription".
-   Corrige o zoom do iOS (`maximum-scale=1` no viewport).
-   Substitui o e-mail de suporte da Paggins por
    `suportwhatsdetect@gmail.com`.

**Atenção à performance:** a versão v23 foi reescrita sem
`MutationObserver` e sem loop contínuo. A versão antiga fazia varreduras
pesadas, elevava o TTFI para aproximadamente 31 segundos e quebrava o
3DS do cartão. A versão leve reduz esse tempo para menos de 2 segundos.
Alterações futuras devem preservar esse princípio.

**Arquivos relacionados na mesma pasta:**

-   `widget-engine.js`
-   `widget-metrics.js` (também identificado como
    `checkout-analytics.js`, responsável pela captura de dados)
-   `checkout-email-only.js`

------------------------------------------------------------------------

## 3. Parte 2 --- Pixel & Conversions API (CAPI)

O rastreamento é feito em duas frentes: o evento é enviado pelo Pixel do
navegador (`fbq`) e pela CAPI no servidor. Ambos usam o mesmo
`event_id`, permitindo que o Meta deduplique o evento e não conte a
conversão duas vezes.

### 3.1 Lado do navegador --- `pixel-loader.js`

**Arquivo:** `backend/public/insta-stalker/<idioma>/js/pixel-loader.js`

Responsabilidades:

-   Carrega `fbevents.js` somente na landing page.
-   Usa `fbq('set', 'autoConfig', false, PIXEL)` para desativar a
    leitura automática de título, URL e texto de botão, evitando expor
    informações da oferta.
-   Dispara `PageView`.
-   Páginas "black" (`analyzing`, `direct`, `chat`, `cta` e
    `lead-capture`) são CAPI-only: o Pixel de navegador não é carregado
    nelas e o `PageView` é enviado diretamente ao servidor.
-   Mantém uma allowlist: somente `PageView`, `InitiateCheckout` e
    `Purchase` são enviados. Outros eventos, como `ViewContent`, `Lead`
    e `AddToCart`, são no-op nesse fluxo.
-   Cria `_fbc` a partir do `fbclid` da URL e `_fbp`, com backup no
    `localStorage` para resistir ao ITP do Safari.
-   Descobre o IPv6 do aparelho por meio de `api64.ipify.org`, pois o
    servidor enxerga apenas IPv4.
-   Disponibiliza a função central
    `window.sendCAPIEvent(evento, dados, eventId)`, que executa
    `fbq('track', ...)` quando permitido e envia o evento ao backend.

**Formato geral enviado ao backend:**

``` javascript
POST `${API_BASE}/capi`

{
  event_name,
  event_id,
  event_source_url: location.origin + '/',
  language,
  client_ip: ipv6,
  user_data: {
    fbc,
    fbp,
    external_id,
    email,
    phone,
    name,
    city,
    state,
    country
  },
  custom_data: { ... }
}
```

O pixel correto do domínio é descoberto antes da inicialização por meio
de `GET /api/insta/config`.

### 3.2 Rota do backend --- `POST /api/insta/capi`

**Arquivo:** `backend/src/routes/insta-stalker.js`

**Handler:** `router.post('/capi', ...)`

Responsabilidades:

1.  Resolve qual pixel utilizar (ver seção [3.5 --- Resolução de pixel
    por domínio](#35-resolução-de-pixel-por-domínio)), considerando
    domínio, BM ou afiliado. Como fallback, utiliza `INSTA_PIXEL_ID_EN`
    e `INSTA_PIXEL_TOKEN_EN`.
2.  Enriquece `user_data` com geolocalização por IP (cidade, estado e
    país offline; CEP somente em `InitiateCheckout`, `Purchase` e
    `Lead`) e com os dados do lead salvos no banco, por meio de
    `enrichUserDataFromLead`.
3.  Utiliza o IPv6 enviado pelo navegador para corresponder ao endereço
    visto pelo Pixel.
4.  Chama `sendToFacebookCAPI(...)`.

### 3.3 Cliente CAPI --- `facebook-capi.js`

**Arquivo:** `backend/src/services/facebook-capi.js`

Funções principais:

  -----------------------------------------------------------------------
  Função                              Responsabilidade
  ----------------------------------- -----------------------------------
  `hashData()`                        Aplica SHA-256 a e-mail, telefone,
                                      nome, cidade e outros dados
                                      pessoais. O Meta exige esses dados
                                      hasheados.

  `sanitizeEventSourceUrl()`          Neutraliza a URL reportada e impede
                                      que a URL real da oferta seja
                                      exposta ao Meta. Ver seção 3.6.

  `sendToFacebookCAPI()`              Monta o payload, aplica hash aos
                                      dados de usuário e faz o POST para
                                      a Graph API. Suporta múltiplos
                                      pixels (`pixelIds + extraPixels`)
                                      com o mesmo `event_id` e registra
                                      os envios em `capi_purchase_logs`.
  -----------------------------------------------------------------------

**Destino do envio:**

``` javascript
const url = `https://graph.facebook.com/${FB_API_VERSION}/${pixel.id}/events?access_token=${pixel.token}`;

// Body:
// {
//   data: [{
//     event_name,
//     event_time,
//     event_id,
//     event_source_url,
//     action_source: 'website',
//     user_data: { ...hasheado },
//     custom_data
//   }]
// }
```

### 3.4 `Purchase` --- somente server-side (postback)

**Arquivo:** `backend/src/routes/postbacks.js`

Quando a venda é aprovada, a plataforma de pagamento chama o webhook do
sistema. A partir desse webhook, o backend dispara `Purchase` via CAPI.

**O evento `Purchase` nunca é disparado no navegador.** Por esse motivo,
a página da Paggins não possui `fbq`; isso é intencional.

  Plataforma   Rota
  ------------ --------------------------------
  Paggins      `ALL /api/postback/paggins`
  PerfectPay   `ALL /api/postback/perfectpay`
  Monetizze    `ALL /api/postback/monetizze`

### 3.5 Resolução de pixel por domínio

O mesmo backend atende vários domínios, e cada domínio pode utilizar seu
próprio pixel. A seleção segue esta ordem:

1.  **Gestor:** `backend/src/services/gestor-domains.js` lê
    `app_settings.gestor_domains` no banco. Mapeia
    `host → pixel/token/checkout` por meio de `pixelForRequest(host)`.
    Exemplos citados: `securefamilyhub.com` e `en.zaptrack.online`.
2.  **Pool por BM:** `cloak-pixel-pool.js` seleciona o pixel pelo cookie
    `cloak_px`, em hosts da allowlist.
3.  **Afiliado:** `affiliate-pixel.js` utiliza o pixel legado do idioma
    nos hosts de afiliado.
4.  **Fallback:** variáveis `INSTA_PIXEL_ID_<LANG>` e
    `INSTA_PIXEL_TOKEN_<LANG>` configuradas no Render.

**Pixel principal indicado no documento:** `1821511809067813`,
configurado no gestor para os domínios de Instagram e Zap EN.

### 3.6 Sanitização do `event_source_url`

**Função:** `sanitizeEventSourceUrl()` em `facebook-capi.js`.

Regras descritas:

-   Hosts listados na variável `CAPI_REAL_SOURCE_HOSTS` podem reportar o
    próprio domínio, mas a URL é reduzida a um caminho neutro (somente a
    raiz) e sem query string.

-   Qualquer caminho "black" que contenha termos como `insta`, `report`,
    `stalker`, `spy` ou `gram` é substituído pela URL neutra:

    `https://go.zappdetect.com/ingles/`

Essa função impede que o Meta descubra a URL real da oferta por meio dos
eventos CAPI. Alterações nessa lógica devem ser feitas com cuidado.

### 3.7 Deduplicação e qualidade de correspondência

-   **Deduplicação:** navegador e servidor enviam o mesmo evento com o
    mesmo `event_id`; o Meta contabiliza o evento uma única vez.
-   **Qualidade de correspondência:** combina `fbc` e `fbp` (do clique
    no anúncio), IPv6 real, geolocalização por IP e e-mail/telefone/nome
    hasheados do lead capturado.

------------------------------------------------------------------------

## 4. Mapa de rotas (comunicação)

  --------------------------------------------------------------------------------------------------------------------
  Método / rota                      Arquivo                              Função
  ---------------------------------- ------------------------------------ --------------------------------------------
  `GET /js/widget.js`                `server.js` → `public/js/widget.js`  Script injetado no checkout Paggins (esconde
                                                                          assinatura).

  `GET /api/insta/config`            `routes/insta-stalker.js`            Navegador descobre o pixel/checkout do
                                                                          domínio.

  `GET /api/insta/checkout-config`   `server.js`                          Configuração de checkout por domínio.

  `POST /api/insta/capi`             `routes/insta-stalker.js`            Recebe eventos do navegador (Instagram) e
                                                                          encaminha à CAPI.

  `POST /api/t/e`                    `routes/admin-funnel-analytics.js`   Recebe eventos do navegador (Zap) e
                                                                          encaminha à CAPI.

  `ALL /api/postback/paggins`        `routes/postbacks.js`                Webhook de venda Paggins e envio de
                                                                          `Purchase` via CAPI.

  `ALL /api/postback/perfectpay`     `routes/postbacks.js`                Webhook de venda PerfectPay e envio de
                                                                          `Purchase` via CAPI.

  `ALL /api/postback/monetizze`      `routes/postbacks.js`                Webhook de venda Monetizze e envio de
                                                                          `Purchase` via CAPI.

  ---                                `services/facebook-capi.js`          Saída final para o Meta pela Graph API:
                                                                          `graph.facebook.com/<ver>/<pixel>/events`.
  --------------------------------------------------------------------------------------------------------------------

------------------------------------------------------------------------

## 5. Jornada completa (sequência)

1.  **Lead abre o funil:** `pixel-loader.js` dispara `PageView` (Pixel +
    CAPI, com o mesmo `event_id`).
2.  **Lead navega (`analyzing` etc.):** páginas black enviam eventos
    somente via CAPI, sem `fbq`.
3.  **Lead clica em "Comprar" (`cta`):** `checkout.js` dispara
    `InitiateCheckout` (e `AddToCart`, conforme o trecho descrito)
    usando `sendBeacon` para `/api/insta/capi`; em seguida monta a URL
    Paggins e redireciona.
4.  **Página Paggins carrega:** `widget.js` esconde o texto de
    assinatura e troca o e-mail de suporte.
5.  **Lead paga:** a Paggins processa o pagamento (incluindo etapas como
    3DS).
6.  **Venda aprovada:** a Paggins chama `/api/postback/paggins`.
7.  **Backend:** dispara `Purchase` via CAPI (server-side) para
    `graph.facebook.com`.
8.  **Meta:** deduplica os eventos pelo `event_id` e atribui a conversão
    à campanha.

------------------------------------------------------------------------

## 6. Variáveis de ambiente relevantes (Render)

  -----------------------------------------------------------------------
  Variável                            Finalidade
  ----------------------------------- -----------------------------------
  `INSTA_PIXEL_ID_EN` /               Pixel/token padrão do funil
  `INSTA_PIXEL_TOKEN_EN`              Instagram, usados como fallback na
                                      resolução por domínio.

  `CAPI_REAL_SOURCE_HOSTS`            Hosts autorizados a reportar o
                                      próprio domínio (na raiz) em
                                      `event_source_url`.

  `DIRECT_FUNNEL_DOMAINS`             Mapa domínio → pasta do funil
                                      servida na raiz.

  `FB_API_VERSION`                    Versão da Graph API usada no envio
                                      da CAPI.

  `DATABASE_URL`                      Conexão PostgreSQL; o documento
                                      associa o banco a
                                      `app_settings`/`gestor_domains`,
                                      leads, vendas e logs de CAPI.
  -----------------------------------------------------------------------

A configuração de pixel por domínio (`gestor_domains`) e os tokens ficam
no banco, em `app_settings`, e podem ser editados em runtime. Alterações
em variáveis de ambiente no Render só passam a valer após redeploy, pois
o app lê essas variáveis durante o boot.

------------------------------------------------------------------------

## 7. Funil de WhatsApp (Zap) --- diferenças

O documento destaca as seguintes diferenças em relação ao fluxo de
Instagram:

-   **Script de rastreamento:** `perfectpay/ingles/js/fc.js`, que
    utiliza o objeto `FacebookCAPI`.
-   **Envio dos eventos:** `trackEvent()` executa `fbq(...)` e
    `sendToServer()`.
-   **Rota do backend:** `POST /api/t/e`, em vez de
    `POST /api/insta/capi`.
-   **Cliente CAPI:** utiliza o mesmo `facebook-capi.js`.
-   **Purchase:** utiliza a mesma lógica server-side via postback.

------------------------------------------------------------------------

## 8. Pontos de atenção para desenvolvimento

1.  Alterações em qualquer arquivo `.js` servido ao navegador exigem
    atualização do parâmetro `?v=` nas tags `<script>` para invalidar o
    cache.
2.  `InitiateCheckout` e `AddToCart` devem utilizar
    `navigator.sendBeacon`, devido ao redirecionamento imediato para o
    checkout.
3.  `widget.js` deve continuar leve, sem observers, para não prejudicar
    o 3DS.
4.  `Purchase` deve ser sempre server-side, via postback. Não adicionar
    `fbq('track', 'Purchase')` no checkout.
5.  Não enviar nomes reais de produtos/ofertas em `content_name`.
6.  Não permitir que caminhos "black" vazem em `event_source_url`.
7.  Alterações em variáveis de ambiente no Render exigem redeploy.

------------------------------------------------------------------------

## Observações sobre o conteúdo

Este Markdown organiza o conteúdo textual e as tabelas identificadas no
PDF de origem. Os nomes de arquivos, rotas, variáveis, valores e
comportamentos foram mantidos conforme descritos no documento. Trechos
de código foram formatados para facilitar a leitura; confirme-os no
repositório antes de utilizá-los como implementação.
