# Presells (páginas-ponte para afiliados)

Duas páginas **autocontidas** (um único arquivo HTML cada, sem dependências) para o
afiliado rodar no **domínio próprio e limpo dele**, com anúncio no Meta. A presell
aquece/qualifica o tráfego e entrega no link de afiliado com momentum — o objetivo é
**passar na revisão do Meta** (conteúdo honesto que bate com o criativo) e **perder o
mínimo de tráfego** (micro-compromisso de 1 toque que espelha o 1º passo do funil).

| Arquivo | Canal | Entrega no funil |
|---|---|---|
| `whatsapp.html` | WhatsApp | abre pedindo o **número** |
| `instagram.html` | Instagram | abre pedindo o **@usuário** |

## Como usar (2 minutos)

1. Abra o arquivo e, **logo no topo**, troque o link de afiliado:
   ```js
   var AFFILIATE_LINK = "https://go.zappdetect.com/ingles/light?ref=SEU_REF";
   ```
   Use o **seu** ref. Sempre que houver um **domínio de funil limpo**, aponte para ele
   (o `go.zappdetect.com` está marcado e não deve ser o destino final a longo prazo).

2. Hospede o arquivo no domínio dele. Qualquer host estático serve:
   Cloudflare Pages, Netlify, Vercel, GitHub Pages, ou uma hospedagem comum.
   É só subir o `.html` (pode renomear para `index.html`).

3. No anúncio, o destino é o **domínio da presell** (não o nosso).

## O que já vem pronto

- **Repasse automático** de `utm_*`, `fbclid`, `gclid`, `ttclid` do anúncio para o link
  de afiliado (rastreamento não se perde).
- **CTA funciona mesmo sem tocar no quiz** (link já montado no load).
- **CTA fixo** que aparece ao rolar/interagir.
- A resposta do quiz vai como `?rel=...&presell=wa|ig` no link (útil pra métrica; o funil
  ignora se não usar).

## Regras pra NÃO queimar o domínio no Meta

- A copy é **honesta e de segurança digital** de propósito. Não trocar por termos
  proibidos: ~~spy, hack, espionar, catch a cheater, ver mensagens sem ele saber~~.
- **Não transformar em cloaker** (mostrar uma coisa pro bot e outra pro usuário) — isso
  banível. A presell tem que ser o que o usuário realmente vê.
- Traduzir a copy para o idioma do público (os exemplos estão em inglês, que é o maior
  volume). Manter o mesmo tom.
- Domínio da presell tem que ser **novo e limpo** (sem histórico de spam).

## Aviso importante

Isto é um paliativo bom, mas o problema de raiz é a **reputação do nosso domínio de
destino**. Enquanto o destino final for um domínio marcado, a presell segura por um
tempo e degrada. Solução definitiva: destino em **domínio de funil limpo**.
