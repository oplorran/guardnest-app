# Sistema de Tracking Meta Ads CAPI (Conversions API)

## 1. Visão Geral

O sistema envia eventos server-side para a API de Conversões do Facebook/Meta, funcionando em paralelo com o Pixel do navegador para máxima atribuição. Os principais eventos são:

- **Purchase** - Compra aprovada
- **Refund** - Reembolso solicitado
- **InitiateCheckout** - Início de checkout (enviado pelo frontend)

## 2. Arquitetura

### 2.1 Fluxo Principal

```
Comprador faz compra → Monetizze envia Postback → Backend salva transação
                                                → Backend aguarda 30s para fbc/fbp
                                                → CAPI envia Purchase para Meta
```

### 2.2 Componentes

1. **Postback Webhook** (`/api/webhook/monetizze`)
   - Recebe notificações da Monetizze
   - Salva transação no banco
   - Agenda envio CAPI com delay de 30s

2. **Facebook CAPI Service** (`facebook-capi.js`)
   - Função principal: `sendToFacebookCAPI()`
   - Hash de dados do usuário (SHA256)
   - Normalização de telefone, país, gênero
   - Retry automático em falhas

3. **Enrich Purchase** (`/api/enrich-purchase`)
   - Captura `_fbc` e `_fbp` do browser na página de upsell
   - Atualiza lead/transação com esses dados
   - Dispara catch-up imediato se houver compras pendentes

4. **Catch-up System** (`sendMissingCAPIPurchases()`)
   - Verifica transações aprovadas sem evento CAPI
   - Envia eventos faltantes
   - Protege contra duplicação

---

## 3. Configuração Necessária

### 3.1 Variáveis de Ambiente

```env
# Pixel do Facebook (um por idioma/país)
FB_PIXEL_TOKEN_EN=EAALZCph...  # Token do Pixel inglês
FB_PIXEL_TOKEN_ES=EAALZCph...  # Token do Pixel espanhol

# IDs dos Pixels
FACEBOOK_PIXEL_ID_EN=726299943423075
FACEBOOK_PIXEL_ID_ES=534495082571779

# Conversão BRL -> USD
CONVERSION_BRL_TO_USD=0.18

# Test Event Codes (opcional, para debug)
FB_TEST_CODE_EN=TEST23104
FB_TEST_CODE_ES=TEST96875
```

### 3.2 Tabelas do Banco de Dados

```sql
-- Tabela principal de logs CAPI
CREATE TABLE capi_purchase_logs (
    id SERIAL PRIMARY KEY,
    transaction_id VARCHAR(255) UNIQUE NOT NULL,
    email VARCHAR(255),
    product VARCHAR(500),
    value DECIMAL(10,2),
    currency VARCHAR(10) DEFAULT 'USD',
    funnel_language VARCHAR(10),
    funnel_source VARCHAR(20),
    event_source_url TEXT,
    event_id VARCHAR(255),
    pixel_id VARCHAR(50),
    pixel_name VARCHAR(100),
    
    -- Dados de atribuição (para monitorar qualidade do match)
    has_email BOOLEAN DEFAULT FALSE,
    has_fbc BOOLEAN DEFAULT FALSE,
    has_fbp BOOLEAN DEFAULT FALSE,
    has_ip BOOLEAN DEFAULT FALSE,
    has_user_agent BOOLEAN DEFAULT FALSE,
    has_external_id BOOLEAN DEFAULT FALSE,
    has_country BOOLEAN DEFAULT FALSE,
    has_phone BOOLEAN DEFAULT FALSE,
    lead_found BOOLEAN DEFAULT FALSE,
    match_method VARCHAR(50),
    
    capi_success BOOLEAN DEFAULT FALSE,
    capi_response JSONB,
    fb_events_received INTEGER DEFAULT 0,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

-- Índice único para deduplicação
CREATE UNIQUE INDEX idx_capi_purchase_logs_tx ON capi_purchase_logs(transaction_id);

-- Tabela de transações
CREATE TABLE transactions (
    id SERIAL PRIMARY KEY,
    transaction_id VARCHAR(100) UNIQUE NOT NULL,
    email VARCHAR(255),
    phone VARCHAR(50),
    name VARCHAR(255),
    product VARCHAR(500),
    value DECIMAL(10,2),
    status VARCHAR(50),
    raw_data JSONB,
    funnel_language VARCHAR(10),
    funnel_source VARCHAR(20),
    fbc VARCHAR(500),       -- Facebook Click ID
    fbp VARCHAR(255),       -- Facebook Browser ID
    visitor_id VARCHAR(255), -- ID do visitante para cross-device
    gclid VARCHAR(255),     -- Google Click ID
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Tabela de leads (para enriquecer dados CAPI)
CREATE TABLE leads (
    id SERIAL PRIMARY KEY,
    email VARCHAR(255),
    name VARCHAR(255),
    whatsapp VARCHAR(50),
    ip_address VARCHAR(50),
    user_agent TEXT,
    fbc VARCHAR(500),
    fbp VARCHAR(255),
    visitor_id VARCHAR(255),
    country VARCHAR(50),
    country_code VARCHAR(10),
    city VARCHAR(100),
    state VARCHAR(100),
    target_gender VARCHAR(20),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
```

---

## 4. Código Principal do CAPI

### 4.1 Função de Hash (Obrigatório pelo Facebook)

```javascript
const crypto = require('crypto');

// Remove acentos para melhor matching
function stripDiacritics(str) {
    if (!str) return str;
    return str.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

// Hash SHA256 (requerido pelo Facebook)
function hashData(data) {
    if (!data) return null;
    const normalized = stripDiacritics(String(data)).toLowerCase().trim();
    if (!normalized) return null;
    return crypto.createHash('sha256').update(normalized).digest('hex');
}
```

### 4.2 Normalização de Telefone

```javascript
const COUNTRY_PHONE_PREFIXES = {
    'us': '1', 'br': '55', 'es': '34', 'mx': '52',
    'ar': '54', 'cl': '56', 'co': '57', 'pe': '51'
};

function normalizePhone(phone, countryCode) {
    if (!phone) return null;
    let normalized = String(phone).replace(/\D/g, '');
    if (!normalized) return null;
    
    // Adiciona prefixo do país se necessário
    const prefix = COUNTRY_PHONE_PREFIXES[countryCode?.toLowerCase()];
    if (prefix && normalized.length === 11) { // BR: 11 dígitos
        normalized = prefix + normalized;
    }
    
    return normalized;
}
```

### 4.3 Função Principal de Envio

```javascript
const FB_API_VERSION = 'v21.0';

async function sendToFacebookCAPI(eventName, userData, customData, eventSourceUrl, eventId, options = {}) {
    const timestamp = Math.floor(Date.now() / 1000);
    const finalEventId = eventId || `${eventName}_${timestamp}_${Math.random().toString(36).substr(2, 9)}`;
    
    // Monta user_data com hash
    const user_data = {};
    
    if (userData.email) {
        user_data.em = [hashData(userData.email)];
    }
    if (userData.phone) {
        user_data.ph = [hashData(normalizePhone(userData.phone, userData.country))];
    }
    if (userData.firstName) {
        user_data.fn = [hashData(userData.firstName.split(' ')[0])];
    }
    if (userData.ip) {
        user_data.client_ip_address = userData.ip; // NÃO faz hash
    }
    if (userData.userAgent) {
        user_data.client_user_agent = userData.userAgent; // NÃO faz hash
    }
    if (userData.fbc) {
        user_data.fbc = userData.fbc; // NÃO faz hash
    }
    if (userData.fbp) {
        user_data.fbp = userData.fbp; // NÃO faz hash
    }
    if (userData.country) {
        user_data.country = [hashData(userData.country.toLowerCase())];
    }
    if (userData.externalId) {
        user_data.external_id = [hashData(userData.externalId)];
    }
    
    // Monta payload do evento
    const eventPayload = {
        event_name: eventName,
        event_time: timestamp,
        event_id: finalEventId, // Importante para deduplicação com Pixel
        action_source: 'website',
        event_source_url: eventSourceUrl,
        user_data: user_data
    };
    
    if (Object.keys(customData).length > 0) {
        eventPayload.custom_data = customData;
    }
    
    // Envia para API do Facebook
    const PIXEL_ID = options.pixelId || process.env.FACEBOOK_PIXEL_ID;
    const ACCESS_TOKEN = options.accessToken || process.env.FB_PIXEL_TOKEN;
    
    const url = `https://graph.facebook.com/${FB_API_VERSION}/${PIXEL_ID}/events?access_token=${ACCESS_TOKEN}`;
    
    const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            data: [eventPayload],
            test_event_code: process.env.FB_TEST_CODE // Opcional para debug
        })
    });
    
    return await response.json();
}
```

---

## 5. Webhook do Monetizze

```javascript
router.post('/api/webhook/monetizze', async (req, res) => {
    const body = req.body;
    
    const transactionId = body.venda?.codigo || body['venda.codigo'];
    const email = body.comprador?.email || body['comprador.email'];
    const phone = body.comprador?.telefone || body['comprador.telefone'];
    const name = body.comprador?.nome || body['comprador.nome'];
    const statusCode = body.venda?.status || body['venda.status'];
    const value = parseFloat(body.venda?.valor || 0);
    const productName = body.produto?.nome || 'Unknown';
    
    // Captura fbc/fbp se vier no postback (campos customizados)
    const fbc = body.zs_fbc || body.venda?.zs_fbc || null;
    const fbp = body.zs_fbp || body.venda?.zs_fbp || null;
    
    // Salva transação
    await pool.query(`
        INSERT INTO transactions (transaction_id, email, phone, name, product, value, status, raw_data, fbc, fbp)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
        ON CONFLICT (transaction_id) DO UPDATE SET status = $6, raw_data = $8
    `, [transactionId, email, phone, name, productName, value, 'approved', body, fbc, fbp]);
    
    // Status 2 ou 6 = Aprovado → Envia Purchase
    if (statusCode === '2' || statusCode === '6') {
        // Verifica deduplicação
        const exists = await pool.query(
            'SELECT id FROM capi_purchase_logs WHERE transaction_id = $1',
            [transactionId]
        );
        
        if (exists.rows.length === 0) {
            // Busca dados do lead para enriquecer
            let leadData = null;
            const leadResult = await pool.query(
                'SELECT * FROM leads WHERE LOWER(email) = LOWER($1) ORDER BY created_at DESC LIMIT 1',
                [email]
            );
            if (leadResult.rows.length > 0) {
                leadData = leadResult.rows[0];
            }
            
            // Aguarda 30s para enrichPurchase capturar fbc/fbp
            setTimeout(async () => {
                await sendMissingCAPIPurchases();
            }, 30000);
        }
    }
    
    // Status 4 = Reembolso
    if (statusCode === '4') {
        await sendToFacebookCAPI('Refund', { email }, { value, currency: 'USD' }, 
            'https://seusite.com', `refund_${transactionId}`);
    }
    
    res.json({ success: true });
});
```

---

## 6. Endpoint Enrich Purchase (Frontend → Backend)

```javascript
// Chamado pelo JavaScript do frontend na página de upsell/obrigado
router.post('/api/enrich-purchase', async (req, res) => {
    const { email, fbc, fbp, visitorId, ip, userAgent } = req.body;
    
    if (!email) {
        return res.status(400).json({ success: false, error: 'email required' });
    }
    
    // Atualiza lead com fbc/fbp do browser
    await pool.query(`
        UPDATE leads SET 
            fbc = COALESCE(fbc, $2),
            fbp = COALESCE(fbp, $3),
            visitor_id = COALESCE(visitor_id, $4)
        WHERE LOWER(email) = LOWER($1)
    `, [email, fbc, fbp, visitorId]);
    
    // Atualiza transação também
    await pool.query(`
        UPDATE transactions SET 
            fbc = COALESCE(fbc, $2),
            fbp = COALESCE(fbp, $3),
            visitor_id = COALESCE(visitor_id, $4)
        WHERE LOWER(email) = LOWER($1)
    `, [email, fbc, fbp, visitorId]);
    
    // Se tem fbc/fbp e existe compra pendente, dispara CAPI imediato
    if (fbc || fbp) {
        const pending = await pool.query(`
            SELECT t.transaction_id FROM transactions t
            LEFT JOIN capi_purchase_logs c ON t.transaction_id = c.transaction_id
            WHERE LOWER(t.email) = LOWER($1) AND t.status = 'approved' AND c.id IS NULL
        `, [email]);
        
        if (pending.rows.length > 0) {
            await sendMissingCAPIPurchases();
        }
    }
    
    res.json({ success: true });
});
```

---

## 7. JavaScript do Frontend (Captura fbc/fbp)

```javascript
// Coloque isso na página de obrigado/upsell
function getCookie(name) {
    const value = `; ${document.cookie}`;
    const parts = value.split(`; ${name}=`);
    if (parts.length === 2) return parts.pop().split(';').shift();
    return null;
}

async function enrichPurchase(email) {
    const fbc = getCookie('_fbc');
    const fbp = getCookie('_fbp');
    
    await fetch('/api/enrich-purchase', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            email: email,
            fbc: fbc,
            fbp: fbp,
            visitorId: localStorage.getItem('visitor_id'),
            ip: null, // Capturado pelo backend
            userAgent: navigator.userAgent
        })
    });
}

// Chama quando a página carregar
document.addEventListener('DOMContentLoaded', () => {
    const email = '{{BUYER_EMAIL}}'; // Substitua pelo email do comprador
    if (email) {
        enrichPurchase(email);
    }
});
```

---

## 8. Catch-up (Garante que nenhum Purchase seja perdido)

```javascript
async function sendMissingCAPIPurchases() {
    // Busca transações aprovadas sem log CAPI
    const missing = await pool.query(`
        SELECT t.* FROM transactions t
        LEFT JOIN capi_purchase_logs c ON t.transaction_id = c.transaction_id
        WHERE t.status = 'approved' 
          AND c.id IS NULL
          AND t.created_at >= NOW() - INTERVAL '7 days'
    `);
    
    for (const tx of missing.rows) {
        // Busca lead para enriquecer dados
        const lead = await pool.query(
            'SELECT * FROM leads WHERE LOWER(email) = LOWER($1) LIMIT 1',
            [tx.email]
        );
        
        const userData = {
            email: tx.email,
            phone: tx.phone,
            firstName: tx.name,
            fbc: lead.rows[0]?.fbc || tx.fbc,
            fbp: lead.rows[0]?.fbp || tx.fbp,
            ip: lead.rows[0]?.ip_address,
            userAgent: lead.rows[0]?.user_agent,
            country: lead.rows[0]?.country_code,
            externalId: tx.visitor_id
        };
        
        const customData = {
            value: tx.value * 0.18, // BRL → USD
            currency: 'USD',
            content_ids: [tx.transaction_id],
            content_type: 'product',
            order_id: tx.transaction_id
        };
        
        const result = await sendToFacebookCAPI(
            'Purchase',
            userData,
            customData,
            'https://seusite.com/checkout',
            `monetizze_${tx.transaction_id}_purchase`
        );
        
        // Salva log
        await pool.query(`
            INSERT INTO capi_purchase_logs (transaction_id, email, value, capi_success, ...)
            VALUES ($1, $2, $3, $4, ...)
            ON CONFLICT (transaction_id) DO NOTHING
        `, [tx.transaction_id, tx.email, customData.value, result.events_received > 0]);
    }
}
```

---

## 9. Dicas de Implementação para Monetizze

1. **Campos Customizados no Checkout**: Configure campos `zs_fbc` e `zs_fbp` no checkout da Monetizze para passar esses valores no postback

2. **URL de Postback**: Configure na Monetizze:
   ```
   https://seubackend.com/api/webhook/monetizze
   ```

3. **Deduplicação**: Use `event_id` consistente (`monetizze_{transaction_id}_purchase`) para evitar que Meta conte eventos duplicados do Pixel + CAPI

4. **Teste**: Use o `test_event_code` no Events Manager para validar que eventos estão chegando antes de ir para produção

5. **Conversão de Moeda**: Monetizze envia valores em BRL, mas Facebook espera USD. Use taxa de conversão (~0.18)

---

## 10. Checklist de Implementação

- [ ] Criar tabelas no banco (transactions, leads, capi_purchase_logs)
- [ ] Configurar variáveis de ambiente (PIXEL_ID, TOKEN)
- [ ] Criar endpoint `/api/webhook/monetizze`
- [ ] Criar endpoint `/api/enrich-purchase`
- [ ] Criar serviço `facebook-capi.js` com funções de hash e envio
- [ ] Implementar `sendMissingCAPIPurchases()` para catch-up
- [ ] Adicionar JavaScript de captura fbc/fbp no frontend
- [ ] Configurar URL de postback na Monetizze
- [ ] Testar com `test_event_code` no Events Manager
- [ ] Monitorar logs de atribuição (has_fbc, has_fbp, match_method)

---

## 11. Configuração na Monetizze (Passo a Passo)

### 11.1 Acessar Painel de Postback

1. Faça login em: `https://app.monetizze.com.br/login`
2. Vá em **Ferramentas** → **Postback**

### 11.2 Configurar o Postback

| Campo | Valor |
|-------|-------|
| **Produto** | Selecione seu produto (ou "Todos") |
| **Tipo** | `Postback (server to server)` ⚠️ OBRIGATÓRIO |
| **URL** | `https://seubackend.com/api/webhook/monetizze` |
| **Eventos** | Marque: ✅ Finalizada/Aprovada, ✅ Devolvida (Reembolso), ✅ Completa, ✅ Cancelada |

Clique em **Salvar**.

### 11.3 Tabela de Códigos de Status (tipoEvento.codigo)

| Código | Descrição | Ação no CAPI |
|--------|-----------|--------------|
| **1** | Aguardando pagamento | Não envia |
| **2** | Finalizada / Aprovada | ✅ Envia **Purchase** |
| **3** | Cancelada | Não envia |
| **4** | Devolvida (Reembolso) | ✅ Envia **Refund** |
| **5** | Bloqueada | Não envia |
| **6** | Completa | ✅ Envia **Purchase** |
| **7** | Abandono de Checkout | (Enviado pelo frontend) |
| **8** | Oculto | Não envia |

### 11.4 Estrutura do JSON Recebido (Postback)

```json
{
  "chave_unica": "abc123xyz",
  "produto": {
    "codigo": "12345",
    "nome": "Nome do Produto"
  },
  "tipoEvento": {
    "codigo": 2,
    "descricao": "Finalizada / Aprovada"
  },
  "venda": {
    "codigo": "987654",
    "dataInicio": "2024-01-15 10:30:00",
    "dataFinalizada": "2024-01-15 10:35:00",
    "status": "Finalizada",
    "valor": "97.00",
    "moeda": "BRL",
    "formaPagamento": "Cartão de crédito"
  },
  "comprador": {
    "nome": "João Silva",
    "email": "joao@email.com",
    "telefone": "(11) 99999-9999",
    "cnpj_cpf": "123.456.789-00",
    "cidade": "São Paulo",
    "estado": "SP",
    "pais": "Brasil"
  }
}
```

### 11.5 Mapeamento de Campos (Monetizze → CAPI)

| Monetizze | Seu Backend | Facebook CAPI |
|-----------|-------------|---------------|
| `chave_unica` | `transaction_id` | `event_id`, `order_id` |
| `comprador.email` | `email` | `em` (hash SHA256) |
| `comprador.telefone` | `phone` | `ph` (hash SHA256) |
| `comprador.nome` | `name` | `fn`, `ln` (hash SHA256) |
| `venda.valor` | `value` | `value` (converter BRL→USD) |
| `tipoEvento.codigo` | `status` | Decide evento (Purchase/Refund) |
| `comprador.cidade` | `city` | `ct` (hash SHA256) |
| `comprador.estado` | `state` | `st` (hash SHA256) |
| `comprador.pais` | `country` | `country` (ISO-2, hash) |

### 11.6 Passando fbc/fbp pelo Checkout (Campos Customizados)

Para melhorar atribuição, capture os cookies `_fbc` e `_fbp` no checkout e passe via query string:

```
https://app.monetizze.com.br/checkout/ABC123?zs_fbc=fb.1.123456.abcdef&zs_fbp=fb.1.123456.xyz
```

Esses valores chegarão no postback como:
```json
{
  "venda": {
    "zs_fbc": "fb.1.123456.abcdef",
    "zs_fbp": "fb.1.123456.xyz"
  }
}
```

### 11.7 Código para Extrair Dados do Postback

```javascript
// No seu webhook handler
const body = req.body;

// IDs da transação
const transactionId = body.chave_unica || body.venda?.codigo;

// Status (código numérico)
const statusCode = body.tipoEvento?.codigo || body['tipoEvento.codigo'];

// Dados do comprador
const email = body.comprador?.email || body['comprador.email'];
const phone = body.comprador?.telefone || body['comprador.telefone'];
const name = body.comprador?.nome || body['comprador.nome'];
const city = body.comprador?.cidade || body['comprador.cidade'];
const state = body.comprador?.estado || body['comprador.estado'];
const country = body.comprador?.pais || body['comprador.pais'];

// Valor (em BRL)
const valueBRL = parseFloat(body.venda?.valor || body['venda.valor'] || 0);
const valueUSD = valueBRL * 0.18; // Conversão aproximada

// Produto
const productCode = body.produto?.codigo || body['produto.codigo'];
const productName = body.produto?.nome || body['produto.nome'];

// fbc/fbp (se configurados como parâmetros customizados)
const fbc = body.zs_fbc || body.venda?.zs_fbc || null;
const fbp = body.zs_fbp || body.venda?.zs_fbp || null;

// Lógica de envio CAPI
if (statusCode === 2 || statusCode === 6 || statusCode === '2' || statusCode === '6') {
    // Venda aprovada → Enviar Purchase
    await sendToFacebookCAPI('Purchase', { email, phone, name, fbc, fbp }, { value: valueUSD, currency: 'USD' }, ...);
}

if (statusCode === 4 || statusCode === '4') {
    // Reembolso → Enviar Refund
    await sendToFacebookCAPI('Refund', { email }, { value: valueUSD, currency: 'USD' }, ...);
}
```

### 11.8 Links Úteis - Documentação Monetizze

- **Central de Ajuda**: https://help.monetizze.com.br/books/integracoes/page/postback
- **Documentação API Postback**: https://apidoc.monetizze.com.br/postback/index.html
- **Configurar API Key**: https://app.monetizze.com.br → Ferramentas → API

---

## 12. Tracking para Funil Direto (Sem Quiz)

Para landing pages de venda direta (sem quiz ou etapas), o tracking precisa ser adaptado.

### 12.1 Diferença de Fluxo

```
FUNIL COM QUIZ:
Landing → Quiz → Captura Email → Checkout → Compra
         ↑
    Captura fbc/fbp aqui

FUNIL DIRETO:
Landing → Checkout Direto → Compra
   ↑              ↑
 Captura      Email só aqui
 fbc/fbp
```

### 12.2 Script de Captura na Landing Page

Coloque este script no `<head>` da landing page, **antes de qualquer CTA**:

```html
<script>
(function() {
    // 1. Gera visitor_id único
    let vid = localStorage.getItem('site_vid');
    if (!vid) {
        vid = 'vid_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9);
        localStorage.setItem('site_vid', vid);
    }
    
    // 2. Função para ler cookies
    function getCookie(name) {
        const value = `; ${document.cookie}`;
        const parts = value.split(`; ${name}=`);
        if (parts.length === 2) return parts.pop().split(';').shift();
        return null;
    }
    
    // 3. Captura cookies do Facebook
    const fbc = getCookie('_fbc');
    const fbp = getCookie('_fbp');
    const params = new URLSearchParams(window.location.search);
    const fbclid = params.get('fbclid');
    
    // 4. Se não tem fbc mas tem fbclid, constrói o fbc
    let finalFbc = fbc;
    if (!fbc && fbclid) {
        finalFbc = `fb.1.${Date.now()}.${fbclid}`;
    }
    
    // 5. Salva tudo no sessionStorage
    const trackingData = {
        fbc: finalFbc,
        fbp: fbp,
        vid: vid,
        fbclid: fbclid,
        landing_url: window.location.href,
        referrer: document.referrer,
        utm_source: params.get('utm_source'),
        utm_medium: params.get('utm_medium'),
        utm_campaign: params.get('utm_campaign'),
        utm_content: params.get('utm_content'),
        timestamp: Date.now()
    };
    
    sessionStorage.setItem('tracking_data', JSON.stringify(trackingData));
    
    // 6. Debug (remover em produção)
    console.log('📊 Tracking capturado:', trackingData);
})();
</script>
```

### 12.3 Interceptar Cliques nos CTAs

Adicione parâmetros de tracking na URL do checkout:

```html
<script>
document.addEventListener('DOMContentLoaded', function() {
    // Seleciona todos os links de checkout
    const checkoutLinks = document.querySelectorAll('a[href*="checkout"], a[href*="monetizze"], button[data-checkout]');
    
    checkoutLinks.forEach(link => {
        link.addEventListener('click', function(e) {
            const tracking = JSON.parse(sessionStorage.getItem('tracking_data') || '{}');
            
            // Se é um link <a>
            if (this.href) {
                e.preventDefault();
                const url = new URL(this.href);
                
                // Adiciona parâmetros de tracking
                if (tracking.fbc) url.searchParams.set('zs_fbc', tracking.fbc);
                if (tracking.fbp) url.searchParams.set('zs_fbp', tracking.fbp);
                if (tracking.vid) url.searchParams.set('vid', tracking.vid);
                if (tracking.fbclid) url.searchParams.set('fbclid', tracking.fbclid);
                
                window.location.href = url.toString();
            }
        });
    });
});
</script>
```

### 12.4 Campos Ocultos no Checkout (Se Controlar a Página)

```html
<!-- No formulário de checkout -->
<input type="hidden" name="zs_fbc" id="zs_fbc">
<input type="hidden" name="zs_fbp" id="zs_fbp">
<input type="hidden" name="vid" id="vid">

<script>
// Preenche campos com dados da URL ou sessionStorage
(function() {
    const params = new URLSearchParams(window.location.search);
    const tracking = JSON.parse(sessionStorage.getItem('tracking_data') || '{}');
    
    const fbc = params.get('zs_fbc') || tracking.fbc || '';
    const fbp = params.get('zs_fbp') || tracking.fbp || '';
    const vid = params.get('vid') || tracking.vid || '';
    
    if (document.getElementById('zs_fbc')) document.getElementById('zs_fbc').value = fbc;
    if (document.getElementById('zs_fbp')) document.getElementById('zs_fbp').value = fbp;
    if (document.getElementById('vid')) document.getElementById('vid').value = vid;
})();
</script>
```

### 12.5 Página de Obrigado (Thank You Page)

Script para enriquecer dados após a compra:

```html
<script>
async function enrichPurchaseData() {
    // Email do comprador - Monetizze geralmente injeta via variável
    const buyerEmail = '{{comprador.email}}'; // Ou captura de outra forma
    
    if (!buyerEmail || buyerEmail.includes('{{')) {
        console.log('❌ Email do comprador não disponível');
        return;
    }
    
    // Recupera tracking data
    const tracking = JSON.parse(sessionStorage.getItem('tracking_data') || '{}');
    const params = new URLSearchParams(window.location.search);
    
    // Tenta capturar fbc/fbp frescos também
    function getCookie(name) {
        const value = `; ${document.cookie}`;
        const parts = value.split(`; ${name}=`);
        if (parts.length === 2) return parts.pop().split(';').shift();
        return null;
    }
    
    const data = {
        email: buyerEmail,
        fbc: getCookie('_fbc') || params.get('zs_fbc') || tracking.fbc || null,
        fbp: getCookie('_fbp') || params.get('zs_fbp') || tracking.fbp || null,
        visitor_id: params.get('vid') || tracking.vid || null,
        user_agent: navigator.userAgent,
        source: 'thank_you_page'
    };
    
    console.log('📤 Enviando enrich-purchase:', data);
    
    try {
        const response = await fetch('https://SEU-BACKEND.com/api/enrich-purchase', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(data)
        });
        
        const result = await response.json();
        console.log('✅ Enrich-purchase result:', result);
    } catch (error) {
        console.error('❌ Enrich-purchase error:', error);
    }
}

// Executa quando a página carregar
document.addEventListener('DOMContentLoaded', enrichPurchaseData);
</script>
```

### 12.6 Eventos CAPI Recomendados para Funil Direto

| Evento | Quando Enviar | Gatilho |
|--------|---------------|---------|
| **PageView** | Ao carregar landing page | Script na página |
| **ViewContent** | Ao ver seção de planos/preços | Scroll ou click |
| **InitiateCheckout** | Ao clicar em "Comprar/Subscribe" | Click no CTA |
| **Purchase** | Compra aprovada | Postback Monetizze (status 2/6) |
| **Refund** | Reembolso solicitado | Postback Monetizze (status 4) |

### 12.7 Enviar PageView/ViewContent via CAPI (Opcional)

Para tracking ainda mais completo, envie eventos da landing page:

```javascript
// Na landing page - enviar PageView
async function sendPageView() {
    const tracking = JSON.parse(sessionStorage.getItem('tracking_data') || '{}');
    
    await fetch('https://SEU-BACKEND.com/api/track-event', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            event_name: 'PageView',
            fbc: tracking.fbc,
            fbp: tracking.fbp,
            visitor_id: tracking.vid,
            user_agent: navigator.userAgent,
            event_source_url: window.location.href
        })
    });
}

// Enviar ViewContent quando scrollar até os planos
function trackViewContent() {
    const plansSection = document.querySelector('#plans, .plans-section, [data-section="plans"]');
    if (!plansSection) return;
    
    const observer = new IntersectionObserver((entries) => {
        entries.forEach(entry => {
            if (entry.isIntersecting) {
                const tracking = JSON.parse(sessionStorage.getItem('tracking_data') || '{}');
                
                fetch('https://SEU-BACKEND.com/api/track-event', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        event_name: 'ViewContent',
                        content_name: 'Pricing Plans',
                        fbc: tracking.fbc,
                        fbp: tracking.fbp,
                        visitor_id: tracking.vid,
                        user_agent: navigator.userAgent
                    })
                });
                
                observer.unobserve(entry.target);
            }
        });
    }, { threshold: 0.5 });
    
    observer.observe(plansSection);
}

document.addEventListener('DOMContentLoaded', () => {
    sendPageView();
    trackViewContent();
});
```

### 12.8 Resumo: Pontos de Captura em Funil Direto

| Momento | O que Capturar | Método |
|---------|---------------|--------|
| **Landing Page (head)** | fbc, fbp, fbclid, visitor_id, UTMs | Script automático, salva em sessionStorage |
| **Click no CTA** | Passa dados via URL | Intercepta clicks, adiciona query params |
| **Checkout** | Campos ocultos com fbc/fbp | Hidden fields no formulário |
| **Postback Monetizze** | Recebe zs_fbc, zs_fbp, vid | Backend processa e salva |
| **Página Obrigado** | Enriquece com fbc/fbp frescos | Chama /api/enrich-purchase |

---

## 13. Monitoramento

O sistema registra esses dados para monitorar qualidade da atribuição:

| Campo | Descrição |
|-------|-----------|
| `has_fbc` | Se capturou Facebook Click ID |
| `has_fbp` | Se capturou Facebook Browser ID |
| `has_ip` | Se tem IP do comprador |
| `has_user_agent` | Se tem User Agent |
| `match_method` | Como o lead foi encontrado (email, phone, ip, raw_data) |
| `fb_events_received` | Quantos eventos o Facebook confirmou receber |

Quanto mais campos preenchidos, melhor a taxa de match do Facebook para atribuir a compra ao anúncio correto.
