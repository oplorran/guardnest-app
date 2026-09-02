# Pendências

> Lista viva do que está **em espera**, pra retomar noutro dia sem reconstruir o
> contexto. Complementa o `HANDOFF.md` (arquitetura e decisões estruturais).
>
> **Como retomar:** `cd backend && node _scripts/checagem-diaria.js` (~8s, só
> leitura) responde quase toda a parte de e-mail sozinho.
>
> Última revisão: 2026-09-02.

---

## Como ler os números (leia antes de decidir)

Três medições já me levaram a conclusões erradas nesta frente. Registro porque é
fácil repetir o erro:

1. **Abertura contada no mesmo dia do envio subestima os dias recentes.** Boa
   parte da abertura acontece no dia seguinte. Foi o que produziu o falso alarme
   de "abertura caiu de 20% pra 3%". Medido por coorte, 1º/set fechou em
   **11,7%**.
2. **`email_tracking` não serve de termômetro de abertura.** Cobre 13% dos envios
   e reporta 92% de abertura no blast frio — impossível. A fonte confiável é
   `resend_events` (relato do provedor), que só enxerga o que sai pelo Resend.
3. **Backlog pendente não é dinheiro parado.** A linha de recarga fica `pending`
   pra sempre, mesmo se a pessoa comprar depois por outro caminho. Somar
   `status='pending'` sem excluir quem aprovou em seguida inflou o backlog de
   carrinho em ~40%.

---

## Só você pode fazer

### Rotacionar a chave da Render

A API da Render não expõe rotação de key — é pelo painel:
`dashboard.render.com` → avatar → **Account Settings** → **API Keys** → cria a
nova, revoga a atual (`rnd_ir5S…`), e me passa a nova.

Subiu de prioridade: a varredura de 2/set encontrou **490 ocorrências dessa
chave** nos transcripts gravados em `~/.cursor/`. No repositório ela está
redigida (ver `historico/`), mas nos arquivos originais em disco está viva.

---

## Dinheiro parado, com número em cima

### Follow-up de e-mail passando fome

**2.752 pessoas abriram o e-mail #1**, passaram das 24h de carência e nunca
receberam o #2. No dia 2/set saíram **13**.

O corte `soAbridores` funcionou (o #2 parou de queimar quem nunca abriu), mas o
piloto automático quase nunca escolhe a sequência: o estoque do #1 é
praticamente infinito e ganha a disputa. Sobra fila quente e não sobra cota.

- **Ação:** subir `FOLLOWUP_PCT` na Render (`node _scripts/_env-set.js`).
- **Onde:** `backend/src/routes/admin-blast-v4.js`.
- **Checar:** bloco `5b` do `checagem-diaria.js`.
- **Prêmio:** 2.752 × 0,135% ≈ **4 vendas**. Modesto, mas é audiência que já
  levantou a mão e está parada.

### Recusa de cartão no front/upsell não tem recuperação nenhuma

**US$ 52.080 recusados em 30 dias, 877 pessoas, e nenhuma recebe um e-mail.**

O serviço `credit-refusal-recovery.js` já existe, funciona e manda o e-mail de
"tente outro cartão" em segundos. Só que a chamada dele em `postbacks.js` está
**dentro do bloco `if (creditRecharge)`** — ou seja, cobre apenas os produtos de
crédito, que são o pedaço menor (US$ 11.061 / 201 pessoas). O front e os upsells,
4,7x maiores, passam batido.

- **Alcançável:** 871 dos 877 (99,3%, US$ 51.865) resolvem pro e-mail real via
  `checkout_email_pairs`. Isso importa porque o endereço que a PerfectPay tem é
  de propósito um look-alike que o comprador não monitora (estratégia
  anti-reembolso) — mandar pro endereço do webhook seria falar com caixa vazia.
  O `resolveRealEmail` já roda antes da chamada, então a base está pronta.
- **Só 11,6% voltam sozinhos** em 14 dias. Os outros ~775 somem.
- **Onde estão:** ZapSpy.ai (355 recusas, US$ 17.823), X Ai Message Vault (180,
  US$ 8.820), Gram Detect (157, US$ 7.140).
- **Gap menor no mesmo lugar:** o gatilho é `statusEnum === '5'`, mas o enum `6`
  traz exatamente a mesma recusa de cartão ("Blocked card...") — 28 casos em 30
  dias ficam de fora.

**O que trava:** o link do botão. Pro crédito existe o mapa `UPSELL_CHECKOUT`
(PPP→PPU); pro front/upsell seria preciso um mapa produto→checkout por idioma e
funil, e errar isso manda a pessoa pro produto ou preço errado. Alternativa mais
segura: apontar pra página de oferta do próprio funil, que regenera o checkout
correto sozinha.

Diagnóstico em `backend/_scripts/_recusa-fora-credito.js` e `_recusa-alcancavel.js`.

### Abandono no checkout de recarga — dimensionado

De quem clica em "recarregar" e não paga (45d): **156 pessoas (US$ 5.514) nunca
chegaram na PerfectPay** (desistiram antes do cartão), **112 (US$ 4.139)
tentaram e o cartão recusou**, e 67 acabaram pagando. Os dois grupos já têm
cobertura (e-mail de carrinho e e-mail de recusa), então não há buraco aberto —
o que falta é o caminho estrutural de checkout in-app / 1-clique / cartão salvo,
que mora no repo do console (`zapspy-app`).

Taxa de recusa: **38,9% na recarga, 46,9% no resto do negócio.**
Diagnóstico em `backend/_scripts/_checkout-recarga.js`.

---

## Em observação — não exigem ação hoje

### Abertura caindo conforme o volume sobe

Por coorte, no Resend: 46,5% em 28/ago com 288 envios/dia → **11,7% em 1º/set
com 1.542/dia**. A queda acompanha o volume, que é o esperado ao ir mais fundo
numa lista fria. **Não é bloqueio**: bounce em 0% nos dois domínios.

- **Limiar:** abaixo de **5%** com volume alto, recuar `app_settings.blast_daily_max`
  (hoje 25.000).
- **Checar:** bloco `3`.

### agenciagram travado no dia 0 do aquecimento

Segurando em 85 envios/dia. O motivo registrado pelo ramp é adiamento de 17,6%
(Microsoft pedindo calma), **não lista ruim** — bounce em 0%. A lógica de
"adiar segura, não derruba" está fazendo o que deveria.

- **Esperado:** com o adiamento abaixo de 10%, volta a subir sozinho.
- **Se ficar em 0 por vários dias:** forçar um dia de aquecimento na mão.
- **Checar:** bloco `6`.

### Medir se a cota realocada virou venda

Duas mudanças de 1º/set ainda sem veredito: o follow-up mirando quem abriu, e o
endereço devolvido indo pro fim da fila. O efeito na fila já apareceu (devolvidos
caíram de 90% pros 8% dos envios do #1); falta ver em venda.

- **Checar:** blocos `1`, `2`, `4` e `5`.

---

## Não começadas

- **Migração pro Resend.** A decisão está de pé, nada foi migrado. Hoje o grosso
  sai pelo ActiveCampaign (36 mil de `blast_recovery_v4` em 4 dias contra 2 mil
  de `blast_resend`). Ordem sugerida: esteiras transacionais primeiro
  (`funnel_abandon`, `sale_cancelled`, `checkout_abandon`), volume baixo e
  público quente; blast frio por último, que é o que mais depende de reputação.
- **Reembolso do ZeroBounce.** Serviço descontinuado em 23/ago com créditos nunca
  liberados. Falta pedir o estorno no painel/suporte deles.

---

## Manutenção

- **Commitar o `historico/` de vez em quando.** O hook em `.cursor/hooks.json`
  mantém o arquivo atualizado em disco a cada resposta, mas só o push leva pro
  GitHub — que é o que sobrevive a uma troca de máquina.

---

## Verificado e fechado (não reabrir)

- **Recuperação de carrinho de recarga** — investigado em 2/set: **não há
  backlog sem contato**. Das linhas pendentes sem toque, 58 são de quem já
  comprou depois (US$ 1.744, corretamente excluídas) e 4 têm menos de 1h. O
  backlog real é de 474 linhas / 251 e-mails / US$ 15.692, com **470 das 474 já
  tocadas**. A curva por toque: 1º e-mail converte **17%**, 2º converte 3%, e o
  3º mal começou (a sequência arrancou em 29/ago). Não existe backlog fora da
  janela de 45 dias, então esticar a janela não renderia nada.
  Diagnóstico em `backend/_scripts/_carrinho-diag.js`.
- **Queima de lead auto-infligida** — era ~9.000 endereços/dia bloqueados pela
  nossa própria faxina do AC. As supressões por `ac_unsubscribe` caíram de
  1.475/dia (30/ago) pra **46** em 2/set. Bloco `7`.
- **Devolução da base** — 37.516 endereços bloqueados por engano voltaram.
- **Validação** — 156 mil de 163 mil validados, 138 mil confirmados. Bloco `8`.
- **Ramp automático do AC** — religado, teto de 12 mil pra 25 mil.
- **Adiamento x bounce definitivo** — separados no aquecimento, pra provedor
  pedindo calma não derrubar o domínio pro dia 0.
- **Banner de saldo baixo no console** — o `RechargeUrgencyBanner` ficou
  consciente do saldo (deploy `f670aec`).
- **`.gitattributes`** — nos 4 repos, acabou com o falso "40 arquivos
  modificados" no Windows.
