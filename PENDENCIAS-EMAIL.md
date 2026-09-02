# Pendências — e-mail / disparos

> Lista de coisas **em espera**, para retomar em outro dia sem precisar
> reconstruir o contexto. Complementa o `HANDOFF.md` (que carrega o contexto
> geral do projeto); aqui é só a frente de e-mail.
>
> **Como retomar:** rodar `cd backend && node _scripts/checagem-diaria.js`.
> São ~8 segundos, somente leitura, e responde quase toda a lista abaixo.
>
> Última medição: 2026-09-02, 12h40.

---

## Como ler os números (leia antes de decidir qualquer coisa)

Dois erros de medição já me levaram a conclusões erradas nesta frente. Ambos
estão corrigidos no `checagem-diaria.js`, mas registro aqui porque é fácil
repetir:

1. **Abertura contada no mesmo dia do envio subestima os dias recentes.** Boa
   parte da abertura acontece no dia seguinte. Foi isso que produziu o susto de
   "abertura caiu de 20% para 3%" em 1º/set. Medido por coorte (dia do envio,
   abertura em qualquer momento depois), 1º/set fechou em **11,7%**, não 3%.
   Ainda é queda, mas não é emergência.
2. **`email_tracking` não serve de termômetro de abertura.** Cobre 13% dos
   envios e reporta 92% de abertura no blast frio, o que é impossível — é uma
   amostra enviesada. A fonte confiável é `resend_events` (relato do provedor).
   Limitação: só enxerga o que sai pelo Resend; o que sai pelo AC não aparece.

---

## 1. Follow-up ainda passa fome — 2.752 leads quentes parados

**O maior item da lista, e o único que é dinheiro parado agora.**

Existem **2.752 pessoas que abriram o e-mail #1**, já passaram das 24h de
carência e nunca receberam o #2. Hoje saíram **13**.

O conserto do `FOLLOWUP_PCT` (em `backend/src/routes/admin-blast-v4.js`) fez o
piloto automático varrer a sequência de trás pra frente numa fatia das rodadas,
mas a fatia é pequena demais perto do estoque infinito do #1. O corte
`soAbridores` funcionou — o #2 parou de queimar não-abridor —, só que agora
sobra fila e não sobra cota.

- **Checar:** bloco `5b` do `checagem-diaria.js`.
- **Ação provável:** subir `FOLLOWUP_PCT` na Render (usar
  `node _scripts/_env-set.js`). Hoje a sequência quase nunca é escolhida.
- **Tamanho do prêmio:** 2.752 × 0,135% ≈ **4 vendas**. Modesto, mas é audiência
  que já levantou a mão e está parada.

## 2. Abertura caindo conforme o volume sobe — vigiar

Por coorte, no Resend:

| dia (envio) | enviados | abertura |
|---|---|---|
| 28/ago | 288 | 46,5% |
| 29/ago | 318 | 45,3% |
| 30/ago | 395 | 34,2% |
| 31/ago | 1.126 | 18,7% |
| 1º/set | 1.542 | 11,7% |
| 2/set | 1.195 | 9,2% (dia em curso) |

A queda acompanha o crescimento do volume, o que é o esperado ao ir mais fundo
numa lista fria. **Não é sinal de bloqueio**: bounce está em 0% nos dois
domínios. O que precisa de olho é se estabiliza ou continua caindo.

- **Limiar:** abaixo de **5%** com volume alto, recuar o teto
  (`app_settings.blast_daily_max`, hoje em 25.000).
- **Checar:** bloco `3`.

## 3. agenciagram travado no dia 0 do aquecimento

Está segurando em 85 envios/dia. Motivo registrado pelo próprio ramp:
adiamento de 17,6% (a Microsoft pedindo calma), não lista ruim — **bounce está
em 0%**. A lógica nova de "adiar segura, não derruba" está fazendo o que
deveria: ele para de subir mas não volta pro chão.

- **Checar:** bloco `6`.
- **Esperado:** com o adiamento abaixo de 10%, ele volta a subir sozinho.
- **Se continuar em 0 por vários dias:** o piso está conservador demais; dá pra
  forçar um dia de aquecimento na mão.

## 4. Migração para o Resend — não começou

A decisão de mover tudo pro Resend continua de pé, mas **nada foi migrado
ainda**. Hoje o grosso do volume sai pelo ActiveCampaign (36 mil de
`blast_recovery_v4` em 4 dias contra 2 mil de `blast_resend`).

Ordem sugerida quando for começar: as esteiras transacionais primeiro
(`funnel_abandon`, `sale_cancelled`, `checkout_abandon`), que são volume baixo e
público quente, e só depois o blast frio — que é justamente o que mais depende
de reputação de domínio e precisa dos domínios maduros.

## 5. Medir se a cota realocada virou venda

Duas mudanças de 1º/set ainda não têm veredito, porque os envios sob a regra
nova são de hoje:

- follow-up mirando quem abriu (a cota liberada voltou pro topo do funil);
- endereço devolvido indo pro fim da fila.

O bloco `4` já mostra o efeito na fila: os devolvidos caíram de **90% dos
envios do #1** para **8%**. Falta ver se isso aparece em venda.

- **Checar:** blocos `1`, `2`, `4` e `5`.

---

## Coisas que já estão resolvidas (não reabrir)

- **Queima de lead auto-infligida:** era ~9.000 endereços/dia bloqueados pela
  nossa própria faxina do AC. Nas últimas 24h, 25.161 desligamentos nossos
  geraram **99** bloqueios (0,4% de vazamento residual). Bloco `7`.
- **Devolução da base:** 37.516 endereços bloqueados por engano voltaram.
- **Validação:** 156 mil de 163 mil validados, 138 mil confirmados. Bloco `8`.
- **Ramp automático do AC:** religado, teto subiu de 12 mil para 25 mil.
- **Adiamento x bounce definitivo:** separados no aquecimento, para o provedor
  pedindo calma não derrubar o domínio pro dia 0.
