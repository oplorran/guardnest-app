# Levantamento de pixels por funil

Levantado do código em 22/11/2026. Cobre browser (fbq), CAPI (servidor) e o
override por domínio próprio de afiliado.

## Resumo

- **Nenhum funil tem pixel selado por campanha.** Todo pixel é fixo por
  funil/idioma no código ou em env — ou seja, qualquer BM que anuncie o mesmo
  funil cai no mesmo pixel.
- O override por **domínio próprio do afiliado** (`afiliado_dominio.pixel_id`)
  vence o padrão onde está ligado. Cobertura hoje: WhatsApp, Instagram
  (`/api/insta/config`), Vireon (`/dfc`) e Cash Club (`/csc`). Tinder e os
  funis estáticos de `perfectpay/` só trocam via `gestorCheckout`.
- **O CAPI do Cash Club (`/csc`) está desligado**: sem `FB_PIXEL_ID` e sem
  `FB_CAPI_TOKEN`, o Purchase das compras Paggins nunca chega ao Meta.

## Pixel de browser (fbq)

| Funil | Rota | Pixel | Origem |
|---|---|---|---|
| WhatsApp EN | `/ingles`, `/whatsapp/en`, `/us` | `726299943423075` | hardcoded no HTML |
| WhatsApp ES | `/espanhol`, `/whatsapp/es`, `/ue` | `534495082571779` | hardcoded no HTML |
| WhatsApp PT | `/portugues`, `/whatsapp/pt`, `/phone.html` | `820651673268238` | hardcoded no HTML |
| WhatsApp PT (phone.html) | `perfectpay/portugues/phone.html` | `1814732729676697` **divergente** | hardcoded |
| WhatsApp FR | `/frances` | `1152754042657342` | hardcoded no HTML |
| WhatsApp IT | `/italiano` | `2428826447595834` | hardcoded no HTML |
| WhatsApp DE | `/alemao` | `1042189908225707` | hardcoded no HTML |
| Instagram EN | `/us`, `/instagram/en` | `1821511809067813` (quiz) | `pixel-loader.js` BROWSER_PIXELS |
| Instagram EN (upsell) | `.../upsell/up*` | `1419946402834818` **divergente do quiz** | hardcoded |
| Instagram ES/PT/FR/IT/DE | demais idiomas | `1419946402834818` | `pixel-loader.js` |
| Instagram PT (quiz) | `insta-stalker/pt/js/pixel-loader.js` | `1814732729676697` **divergente** | BROWSER_PIXELS.pt |
| Instagram PT (upsell) | `.../pt/upsell/up*` | `1814732729676697` | hardcoded |
| Instagram `aff/*` | `/aff/insta-stalker/*` | espelha o de `insta-stalker/*` (mesma divergência) | cópia |
| Tinder EN | `/tinder-en` | `1073494625412903` | `config.js` TINDER_PIXELS |
| Cash Club `/csc` | `/csc/*` | **nenhum no build** | injetado por `pixel-do-dominio` (só com pixel no domínio) |
| Vireon `/dfc` | `/dfc/*` | `1409241008943823` | `dfc/lib/pixel.ts` (env `NEXT_PUBLIC_FB_PIXEL_ID`) |
| Snap Stalker | `/snap-en` | sem pixel | — |

## Pixel de CAPI (servidor)

| Funil | Pixel / token | Origem |
|---|---|---|
| WhatsApp | `FB_PIXEL_ID_<LANG>` (`config.js`) | env + default hardcoded |
| Instagram | `INSTA_PIXEL_ID_<LANG>` / `TOKEN_<LANG>` | env (todas as 6 = `1419946402834818`) |
| Instagram BRL | `CAPI_BRL_PIXELS` → `1814732729676697` (fallback hardcoded) | env |
| Tinder | `TINDER_PIXEL_ID_EN` / `TOKEN_EN` | `config.js` |
| Cash Club `/csc` | `FB_PIXEL_ID` + `FB_CAPI_TOKEN` | **ausente** |
| Vireon `/dfc` | `1409241008943823` via `dfc/lib/pixel.ts` | só browser |

## Camadas de override (ordem de precedência)

1. `cloak_pixel_pool` (`?px=` no anúncio) — hosts em `CLOAKING_PX_HOSTS`
2. Pixel do gestor (`gestor-domains`, por host + rota)
3. Pixel do domínio próprio do afiliado (`afiliado_dominio`)
4. Padrão do funil (tabelas acima)

Em `/csc` e `/dfc` a camada 1 e 2 não passam (mounts próprios). Nos funis
`perfectpay/` o override 3 é aplicado trocando o `fbq('init', ...)` no HTML.

## Inconsistências a decidir

- `perfectpay/portugues/phone.html` em `1814732729676697` e o resto do PT em
  `820651673268238`.
- Instagram EN: quiz em `1821511809067813`, upsells em `1419946402834818`.
- Instagram PT: quiz e upsells em `1814732729676697`, resto em
  `1419946402834818`.
- CAPI do `/csc` sem pixel/token.
- Snap Stalker sem pixel de browser.
