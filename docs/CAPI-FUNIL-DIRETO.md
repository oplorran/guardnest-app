# Meta Ads CAPI - Funil Direto (Sem Quiz)

Documentação para implementar tracking CAPI em landing pages de venda direta, sem quiz ou etapas intermediárias.

**Exemplo de uso:** Sites como myperfil.com (venda de seguidores Instagram via Monetizze)

---

## 1. Visão Geral do Fluxo

```
FUNIL DIRETO:
Visitante chega (via Facebook Ads)
       ↓
Landing Page (captura fbc/fbp/visitor_id)
       ↓
Click em "Comprar" (passa dados via URL)
       ↓
Checkout Monetizze (campos ocultos com tracking)
       ↓
Compra aprovada → Postback para seu backend
       ↓
Backend envia Purchase para Facebook CAPI
```

---

## 2. Script de Captura na Landing Page

Coloque este script no `<head>` da landing page, **antes de qualquer outro script**:

```html
<script>
(function() {
    // 1. Gera visitor_id único (persiste entre sessões)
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
    
    // 6. Expõe globalmente para outros scripts
    window.trackingData = trackingData;
    
    console.log('📊 Tracking capturado:', trackingData);
})();
</script>
```

---

## 3. Interceptar Cliques nos CTAs

Adicione este script antes do `</body>`:

```html
<script>
document.addEventListener('DOMContentLoaded', function() {
    // Seleciona todos os links de checkout/compra
    const checkoutLinks = document.querySelectorAll(
        'a[href*="checkout"], a[href*="monetizze"], a[href*="pay"], ' +
        'button[data-checkout], .btn-checkout, .btn-comprar, .subscribe-btn'
    );
    
    checkoutLinks.forEach(link => {
        link.addEventListener('click', function(e) {
            const tracking = JSON.parse(sessionStorage.getItem('tracking_data') || '{}');
            
            // Se é um link <a> com href
            if (this.href) {
                e.preventDefault();
                
                try {
                    const url = new URL(this.href);
                    
                    // Adiciona parâmetros de tracking
                    if (tracking.fbc) url.searchParams.set('zs_fbc', tracking.fbc);
                    if (tracking.fbp) url.searchParams.set('zs_fbp', tracking.fbp);
                    if (tracking.vid) url.searchParams.set('vid', tracking.vid);
                    if (tracking.fbclid) url.searchParams.set('fbclid', tracking.fbclid);
                    
                    console.log('🔗 Redirecionando para checkout com tracking:', url.toString());
                    window.location.href = url.toString();
                } catch (err) {
                    // Se falhar, continua normalmente
                    window.location.href = this.href;
                }
            }
        });
    });
});
</script>
```

---

## 4. Página de Obrigado (Thank You Page)

Script para enriquecer dados após a compra:

```html
<script>
async function enrichPurchaseData() {
    // Email do comprador - Monetizze injeta via variável
    // Tente diferentes formas de capturar o email
    let buyerEmail = null;
    
    // Opção 1: Variável injetada pela Monetizze
    if (typeof compradorEmail !== 'undefined') buyerEmail = compradorEmail;
    
    // Opção 2: Na URL
    const params = new URLSearchParams(window.location.search);
    if (!buyerEmail) buyerEmail = params.get('email') || params.get('comprador_email');
    
    // Opção 3: Elemento na página
    if (!buyerEmail) {
        const emailEl = document.querySelector('[data-buyer-email], .buyer-email, #buyer-email');
        if (emailEl) buyerEmail = emailEl.textContent || emailEl.value;
    }
    
    if (!buyerEmail) {
        console.log('⚠️ Email do comprador não encontrado - tracking via postback apenas');
        return;
    }
    
    // Recupera tracking data
    const tracking = JSON.parse(sessionStorage.getItem('tracking_data') || '{}');
    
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
        console.log('✅ Enrich-purchase:', result);
    } catch (error) {
        console.error('❌ Enrich-purchase error:', error);
    }
}

document.addEventListener('DOMContentLoaded', enrichPurchaseData);
</script>
```

---

## 5. Backend: Endpoint /api/enrich-purchase

```javascript
const express = require('express');
const router = express.Router();
const pool = require('../database'); // Seu pool PostgreSQL

router.post('/api/enrich-purchase', async (req, res) => {
    try {
        const { email, fbc, fbp, visitor_id, user_agent, source } = req.body;
        
        if (!email) {
            return res.status(400).json({ success: false, error: 'email required' });
        }
        
        console.log(`📥 Enrich-purchase: ${email} | fbc=${fbc ? 'Yes' : 'No'} | fbp=${fbp ? 'Yes' : 'No'}`);
        
        // Atualiza lead com fbc/fbp
        await pool.query(`
            UPDATE leads SET 
                fbc = COALESCE(fbc, $2),
                fbp = COALESCE(fbp, $3),
                visitor_id = COALESCE(visitor_id, $4),
                user_agent = COALESCE(user_agent, $5),
                updated_at = NOW()
            WHERE LOWER(email) = LOWER($1)
        `, [email, fbc, fbp, visitor_id, user_agent]);
        
        // Atualiza transação também
        await pool.query(`
            UPDATE transactions SET 
                fbc = COALESCE(fbc, $2),
                fbp = COALESCE(fbp, $3),
                visitor_id = COALESCE(visitor_id, $4),
                updated_at = NOW()
            WHERE LOWER(email) = LOWER($1)
        `, [email, fbc, fbp, visitor_id]);
        
        // Se tem fbc/fbp e existe compra pendente, dispara CAPI imediato
        if (fbc || fbp) {
            const pending = await pool.query(`
                SELECT t.transaction_id FROM transactions t
                LEFT JOIN capi_purchase_logs c ON t.transaction_id = c.transaction_id
                WHERE LOWER(t.email) = LOWER($1) AND t.status = 'approved' AND c.id IS NULL
                  AND t.created_at >= NOW() - INTERVAL '7 days'
            `, [email]);
            
            if (pending.rows.length > 0) {
                console.log(`🔥 Encontradas ${pending.rows.length} compras pendentes - disparando CAPI...`);
                // Chama sua função de catch-up
                sendMissingCAPIPurchases().catch(err => console.error('CAPI error:', err));
            }
        }
        
        res.json({ success: true, message: 'Purchase enriched' });
    } catch (error) {
        console.error('Enrich-purchase error:', error);
        res.status(500).json({ success: false, error: error.message });
    }
});

module.exports = router;
```

---

## 6. Backend: Webhook Monetizze

```javascript
router.post('/api/webhook/monetizze', async (req, res) => {
    try {
        const body = req.body;
        
        // Extrai dados do postback
        const transactionId = body.chave_unica || body.venda?.codigo || body['venda.codigo'];
        const email = body.comprador?.email || body['comprador.email'];
        const phone = body.comprador?.telefone || body['comprador.telefone'];
        const name = body.comprador?.nome || body['comprador.nome'];
        const statusCode = String(body.tipoEvento?.codigo || body['tipoEvento.codigo'] || '');
        const valueBRL = parseFloat(body.venda?.valor || body['venda.valor'] || 0);
        const productName = body.produto?.nome || body['produto.nome'] || 'Unknown';
        
        // Captura fbc/fbp se vier no postback
        const fbc = body.zs_fbc || body.venda?.zs_fbc || null;
        const fbp = body.zs_fbp || body.venda?.zs_fbp || null;
        const visitorId = body.vid || body.venda?.vid || null;
        
        console.log(`📥 Postback Monetizze: tx=${transactionId} | status=${statusCode} | email=${email}`);
        
        // Mapeia status
        let mappedStatus = 'pending';
        if (statusCode === '2' || statusCode === '6') mappedStatus = 'approved';
        if (statusCode === '3') mappedStatus = 'cancelled';
        if (statusCode === '4') mappedStatus = 'refunded';
        
        // Salva transação
        await pool.query(`
            INSERT INTO transactions (transaction_id, email, phone, name, product, value, status, raw_data, fbc, fbp, visitor_id)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
            ON CONFLICT (transaction_id) DO UPDATE SET 
                status = $7, 
                raw_data = $8,
                fbc = COALESCE(transactions.fbc, $9),
                fbp = COALESCE(transactions.fbp, $10),
                visitor_id = COALESCE(transactions.visitor_id, $11),
                updated_at = NOW()
        `, [transactionId, email, phone, name, productName, valueBRL, mappedStatus, body, fbc, fbp, visitorId]);
        
        // Status 2 ou 6 = Aprovado → Agenda CAPI Purchase
        if (statusCode === '2' || statusCode === '6') {
            console.log(`✅ Compra aprovada: ${transactionId} - Agendando CAPI em 30s...`);
            
            setTimeout(() => {
                sendMissingCAPIPurchases().catch(err => console.error('CAPI error:', err));
            }, 30000); // Aguarda 30s para enrich-purchase chegar
        }
        
        // Status 4 = Reembolso → CAPI Refund
        if (statusCode === '4') {
            console.log(`💸 Reembolso: ${transactionId} - Enviando CAPI Refund...`);
            await sendToFacebookCAPI('Refund', { email }, { value: valueBRL * 0.18, currency: 'USD' }, 
                'https://seusite.com', `refund_${transactionId}`);
        }
        
        res.json({ success: true });
    } catch (error) {
        console.error('Webhook error:', error);
        res.status(500).json({ success: false, error: error.message });
    }
});
```

---

## 7. Tabela de Status Monetizze

| Código | Descrição | Ação CAPI |
|--------|-----------|-----------|
| **1** | Aguardando pagamento | - |
| **2** | Finalizada / Aprovada | ✅ Purchase |
| **3** | Cancelada | - |
| **4** | Devolvida (Reembolso) | ✅ Refund |
| **5** | Bloqueada | - |
| **6** | Completa | ✅ Purchase |
| **7** | Abandono de Checkout | (Frontend) |

---

## 8. Configuração na Monetizze

1. Acesse: `https://app.monetizze.com.br` → **Ferramentas** → **Postback**

2. Configure:
   - **Produto**: Selecione seu produto
   - **Tipo**: `Postback (server to server)`
   - **URL**: `https://seubackend.com/api/webhook/monetizze`
   - **Eventos**: ✅ Finalizada/Aprovada, ✅ Devolvida, ✅ Completa

3. Clique em **Salvar**

---

## 9. Variáveis de Ambiente

```env
# Facebook Pixel
FACEBOOK_PIXEL_ID=123456789012345
FB_PIXEL_TOKEN=EAAxxxxxxxx...

# API do Facebook
FB_API_VERSION=v21.0

# Conversão BRL → USD
CONVERSION_BRL_TO_USD=0.18

# Test Event Code (opcional, para debug)
FB_TEST_CODE=TEST12345
```

---

## 10. Tabelas do Banco de Dados

```sql
-- Transações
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
    fbc VARCHAR(500),
    fbp VARCHAR(255),
    visitor_id VARCHAR(255),
    created_at TIMESTAMP DEFAULT NOW(),
    updated_at TIMESTAMP DEFAULT NOW()
);

-- Leads (opcional, para enriquecer dados)
CREATE TABLE leads (
    id SERIAL PRIMARY KEY,
    email VARCHAR(255),
    phone VARCHAR(50),
    name VARCHAR(255),
    fbc VARCHAR(500),
    fbp VARCHAR(255),
    visitor_id VARCHAR(255),
    ip_address VARCHAR(50),
    user_agent TEXT,
    country_code VARCHAR(10),
    created_at TIMESTAMP DEFAULT NOW(),
    updated_at TIMESTAMP DEFAULT NOW()
);

-- Logs de CAPI (para deduplicação)
CREATE TABLE capi_purchase_logs (
    id SERIAL PRIMARY KEY,
    transaction_id VARCHAR(255) UNIQUE NOT NULL,
    email VARCHAR(255),
    value DECIMAL(10,2),
    capi_success BOOLEAN DEFAULT FALSE,
    has_fbc BOOLEAN DEFAULT FALSE,
    has_fbp BOOLEAN DEFAULT FALSE,
    created_at TIMESTAMP DEFAULT NOW()
);
```

---

## 11. Checklist de Implementação

- [ ] Adicionar script de captura no `<head>` da landing page
- [ ] Adicionar script de interceptação de CTAs antes do `</body>`
- [ ] Configurar página de obrigado com enrich-purchase
- [ ] Criar endpoint `/api/enrich-purchase` no backend
- [ ] Criar endpoint `/api/webhook/monetizze` no backend
- [ ] Implementar função `sendToFacebookCAPI()` (ver doc principal)
- [ ] Implementar função `sendMissingCAPIPurchases()` (catch-up)
- [ ] Criar tabelas no banco de dados
- [ ] Configurar variáveis de ambiente
- [ ] Configurar postback na Monetizze
- [ ] Testar com `FB_TEST_CODE` no Events Manager

---

## 12. Dicas Importantes

1. **Capture cedo**: O script de tracking deve rodar ANTES de qualquer interação

2. **Múltiplos pontos**: Capture fbc/fbp em vários lugares (landing, checkout, thank you)

3. **Delay de 30s**: Aguarde antes de enviar CAPI para dar tempo do enrich-purchase chegar

4. **Deduplicação**: Use `event_id` consistente (`monetizze_{transaction_id}_purchase`)

5. **Teste sempre**: Use o Test Events no Facebook Events Manager antes de ir para produção
