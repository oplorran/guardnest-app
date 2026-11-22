# Envs do funil Cash Club (`/csc`)

O funil roda **como parte do guard**: o build estático fica em `csc/out` e é
servido por `backend/server.js` sob `/csc`. Ele **não** precisa de deploy
próprio, então as envs entram no mesmo `.env`/painel do backend.

Tudo é opcional: sem nenhuma delas o funil e a white page funcionam. O que muda é
só o que fica "degradado" (CAPI sem envio, e-mail sem disparo, TTS usando o
fallback externo).

## Cloaker

| Env | Default | Efeito |
| --- | --- | --- |
| `CLOAK_ENABLED` | `1` | `0` desliga o cloaker inteiro |
| `CLOAK_WHITE_PATH` | `/learn` | Caminho interno da white page |
| `CLOAK_BYPASS_TOKEN` | — | Token de bypass (`?cb=...` grava cookie) |
| `CLOAK_BLOCK_DESKTOP` | `1` | Desktop sem sinal de anúncio cai na white |
| `CLOAK_REQUIRE_SIGNAL` | `1` | Exige `fbclid`/UTM pago/in-app para ver o funil |
| `CLOAK_BLOCKED_COUNTRIES` | — | Países sempre na white, ex.: `BR,PT` |
| `CLOAK_DISABLED_HOSTS` | — | Hosts onde o cloaker fica off (só o funil, sem filtro) |

> **Host novo**: por padrão o cloaker se desliga em `localhost`. Para testar com
> filtro use `-H "Host: seudominio.com"`. Se o domínio for só de acesso interno
> (revisão, painel), coloque em `CLOAK_DISABLED_HOSTS`.

## Tracking (Meta CAPI)

| Env | Efeito |
| --- | --- |
| `FB_PIXEL_ID` + `FB_CAPI_TOKEN` | Pixel principal; segundo par com sufixo `_2` |
| `FB_API_VERSION` | Default `v21.0` |
| `FB_TEST_EVENT_CODE` | Marca os eventos como teste no Events Manager |
| `NEXT_PUBLIC_GTM_ID` | Container do GTM (build-time, exige rebuild) |

## Venda e entrega

| Env | Efeito |
| --- | --- |
| `PAGGINS_WEBHOOK_SECRET` | Assinatura HMAC do webhook (`x-paggins-signature`) |
| `PAGGINS_SDK_KEY` | Checkout/PIX (já usada pelo guard) |
| `RESEND_API_KEY` / `RESEND_FROM` | E-mail de acesso após compra aprovada |
| `MYMONEY_PUBLIC_URL` | Base pública dos links no e-mail (default `PUBLIC_URL`) |

## Voz

| Env | Efeito |
| --- | --- |
| `INWORLD_API_KEY` | TTS do primeiro nome; sem ela cai no TTS público externo |

## Admin

| Env | Efeito |
| --- | --- |
| `MYMONEY_ADMIN_KEY` | Chave de `/csc/painel`, `/paniel`, `/leads`, `/cloaker` |

Fallback: `CLOAK_ADMIN_KEY` → `LEADS_ADMIN_KEY` → `cupula2026`.

## Banco

`DATABASE_URL` (herdada do guard). As tabelas próprias têm prefixo `mymoney_`:
`mymoney_leads`, `mymoney_access_sent`, `mymoney_cloak_daily`,
`mymoney_cloak_lost`, `mymoney_buyer_fp`. Criadas por `ensureSchema()` na
primeira request — nada de migração manual.

## Rebuild

Mudou algo em `csc/app` ou `csc/components`?

```bash
cd csc && npm run build
```

O `out/` é versionado: o Render serve o export direto, sem rodar Next.
