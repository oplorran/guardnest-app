# Insta Stalker — Environment Variables Checklist (Railway)

Configurar estas variáveis no painel do Railway para o serviço backend.

## ✅ Já configuradas (compartilhadas com ZapSpy)

| Variável | Descrição | Status |
|---|---|---|
| `RAPIDAPI_KEY_INSTA` | Chave da API Pro Social no RapidAPI | Verificar se existe; se não, copiar de `RAPIDAPI_KEY` |
| `RAPIDAPI_KEY` | Chave da API (fallback) | Provavelmente já existe (usado em outros endpoints) |

## ⚠️ FALTAM CONFIGURAR (críticas para funil funcionar)

### Variant ES (insta-es)
| Variável | Valor exemplo | Onde obter |
|---|---|---|
| `INSTA_PIXEL_ID_ES` | `123456789012345` | Meta Business Manager → Eventos → Pixel ID |
| `INSTA_PIXEL_TOKEN_ES` | `EAAxxxxxxxxxx...` | Meta Business → Configuração de Eventos → Token de Acesso |
| `INSTA_CHECKOUT_URL_ES` | `https://pay.perfectpay.com.br/AAA-BBB-CCC` | PerfectPay → Produto Stalkea ES → Link de Checkout |

### Variant EN (insta-en)
| Variável | Valor exemplo | Onde obter |
|---|---|---|
| `INSTA_PIXEL_ID_EN` | `987654321098765` | Pixel separado em Meta Business para variante EN |
| `INSTA_PIXEL_TOKEN_EN` | `EAAyyyyyyyyy...` | Token CAPI do pixel EN |
| `INSTA_CHECKOUT_URL_EN` | `https://pay.perfectpay.com.br/DDD-EEE-FFF` | PerfectPay → Produto Stalkea EN |

### Configurações gerais
| Variável | Valor | Descrição |
|---|---|---|
| `INSTA_CAPI_ENABLED` | `true` | Liga server-side tracking (CAPI) |

## 🛠️ Passos para configurar

1. **No Meta Business Manager**, criar dois Pixels separados:
   - Stalkea ES (para tráfego em espanhol)
   - Stalkea EN (para tráfego em inglês)
   
   Pixels separados permitem otimização independente de cada audiência.

2. **Para cada pixel**, gerar um **Access Token** em:
   `Configurações de Eventos > Configurações > Gerar Token de Acesso`
   
   Esse token é o `INSTA_PIXEL_TOKEN_*`.

3. **No PerfectPay**, criar dois produtos:
   - Stalkea Lifetime ES (preço $27)
   - Stalkea Lifetime EN (preço $27)
   
   Pegar o link de checkout de cada um.

4. **No Railway** (dashboard):
   - Backend service → Variables → Add Variable
   - Adicionar as 7 variáveis acima
   - Railway redeploy automaticamente

## 🔍 Como validar que está funcionando

Depois de configurar, abrir o console do navegador em `go.zappdetect.com/insta-en/` e digitar:

```js
fetch('/api/insta/config').then(r => r.json()).then(console.log)
```

Resultado esperado **DEPOIS de configurar**:
```json
{
  "pixel_id_es": "123456789012345",
  "pixel_id_en": "987654321098765",
  "checkout_url_es": "https://pay.perfectpay.com.br/AAA-BBB-CCC",
  "checkout_url_en": "https://pay.perfectpay.com.br/DDD-EEE-FFF",
  "capi_enabled": true
}
```

Se aparecer `YOUR_PIXEL_ID_ES`, `YOUR_CHECKOUT_EN`, etc, a variável não está configurada.

## 📊 Validação final

Console do navegador deve **parar** de mostrar:
```
⚠️ Pixel ID not configured. Set INSTA_PIXEL_ID_ES in environment.
❌ Checkout URL not configured! Set INSTA_CHECKOUT_URL_ES in environment.
```

E começar a aparecer:
```
✅ Meta Pixel loaded: 123456789012345
✅ CAPI server-side tracking enabled
```
