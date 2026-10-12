# ZapSpy Entry Worker — Setup

## O que é
Um "porteiro" que fica na frente dos seus anúncios. O Meta só vê o domínio-isca (barato, descartável). A oferta real (pixel, checkout, otimização) fica escondida num domínio separado.

## Arquitetura

```
Anúncio Facebook
  URL: https://isca.com/spy_en/?cid=SEGREDO&utm_source=facebook
         │
         ▼
   Cloudflare Worker (domínio-isca)
    ├── Sem CID / Bot → redirect → lottousanews.com (safe page)
    └── Humano + CID  → redirect → ingles.zappdetect.com (oferta)
```

## Passo a passo

### 1. Instalar o Wrangler (CLI do Cloudflare)
```bash
npm install -g wrangler
wrangler login
```

### 2. Registrar domínio-isca
- Registre um domínio barato (~$1-2) no Cloudflare Registrar ou Namecheap
- Exemplos: `videoanalysis.live`, `phonecheck.click`, `detectnow.info`
- **Dica**: nomes genéricos que não remetam ao produto

### 3. Adicionar domínio ao Cloudflare
- No Cloudflare Dashboard → Add Site → selecione Free plan
- Mude os nameservers no registrador para os do Cloudflare
- Espere propagar (5-30 min)

### 4. Configurar o Worker
Edite o `wrangler.toml`:

```toml
# Descomente e coloque seu domínio
[[routes]]
pattern = "seu-dominio-isca.com/*"
zone_name = "seu-dominio-isca.com"

[vars]
CID_SECRET = "gere_um_segredo_aqui"
```

Gere o segredo:
```bash
node -e "console.log(require('crypto').randomBytes(6).toString('hex'))"
```

### 5. Deploy
```bash
cd cloudflare-entry-worker
wrangler deploy
```

### 6. Criar o anúncio
URL do anúncio no Facebook:
```
https://seu-dominio-isca.com/spy_en/?cid=SEU_SEGREDO&utm_source=facebook&utm_medium=cpc&utm_campaign={{campaign.name}}&utm_content={{ad.name}}
```

O `spy_en` é o hash que decide qual funil (configurado em ROUTES no wrangler.toml).

## Quando o Meta queimar o domínio

1. Registre outro domínio barato (~$1, 5 min)
2. Adicione ao Cloudflare (5 min)
3. Adicione a route no `wrangler.toml`
4. `wrangler deploy` (30 seg)
5. Troque a URL na campanha do Meta
6. **O funil, pixel e otimização da campanha continuam intactos** ✅

## Múltiplos domínios-isca
Pode ter 5, 10, 50 domínios-isca apontando pro mesmo Worker.
Cada campanha usa um domínio diferente = isolamento total.
Um queima, os outros não são afetados.

## Rotas disponíveis (ROUTES)
| Hash | Funil | Idioma |
|------|-------|--------|
| spy_en | Instagram EN | Inglês |
| spy_es | Instagram ES | Espanhol |
| zap_en | WhatsApp EN | Inglês |
| zap_es | WhatsApp ES | Espanhol |

Para adicionar mais rotas (FR, IT, PT, etc.), edite ROUTES no `wrangler.toml`.

## Segurança
- O `CID_SECRET` nunca aparece pro Meta (vai como parâmetro, não como path)
- Sem CID = safe page (mesmo um humano)
- Bot + CID = safe page (Meta reviewer com o link do anúncio)
- Só humano + CID = oferta
