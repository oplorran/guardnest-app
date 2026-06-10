# Kit Mentoria — Material de Tracking

> **Use:** lançamento da sua mentoria. Esse kit cobre todos os formatos
> necessários para divulgar, captar leads e entregar valor após a venda.

---

## O que tem aqui

```
mentoria/
├── README.md                          ← este arquivo
├── tracking-architecture.html         ← PDF/HTML COMPLETO (entrega aos alunos)
├── tracking-lite-lead-magnet.html     ← PDF/HTML LITE (lead magnet gratuito)
├── stories-instagram-roteiro.md       ← Roteiro dos 10 stories
└── reel-instagram-roteiro.md          ← Roteiro do Reel de 90 segundos
```

---

## Estratégia em 3 camadas (como usar cada arquivo)

### CAMADA 1 — Atração (Stories e Reel)

**Objetivo:** gerar curiosidade e capturar leads.

- **`reel-instagram-roteiro.md`** — Reel de 90 segundos para postar como conteúdo principal.
- **`stories-instagram-roteiro.md`** — Sequência de 10 stories para complementar o Reel e manter a presença diária.

**Onde postar:**
- Instagram (Reel + Stories)
- TikTok (Reel adaptado)
- YouTube Shorts (Reel adaptado)
- LinkedIn (versão mais corporativa do Reel)

**O que captura:** comentários "MENTORIA" no post + respostas ao sticker de pergunta nos stories. Cada um vira lead no seu DM.

---

### CAMADA 2 — Lead Magnet (PDF Lite)

**Objetivo:** entregar valor inicial em troca do contato.

- **`tracking-lite-lead-magnet.html`** — Documento de 4-5 páginas com:
  - Os 4 buracos do tracking padrão
  - Conceito da arquitetura em 3 camadas (sem detalhes operacionais)
  - Lista das 7 vantagens financeiras
  - Cálculo prático de impacto (+R$ 74k/mês em operação de R$ 30k)
  - Comparativo de mercado (R$ 4-8k freelancer vs R$ 8-25k agência)
  - CTA para a mentoria

**Como usar:**
1. Quando alguém comenta "MENTORIA" no post, você responde no DM.
2. Manda o link/anexo do PDF Lite.
3. **Não revela detalhes operacionais** — apenas conceitos.
4. Pessoa lê, fica fascinada, pergunta "quando abre a turma?"
5. Você direciona para a página de captura/checkout da mentoria.

**Como gerar o PDF do HTML:**
```bash
# Opção A: Chrome > Cmd+P > Salvar como PDF
# Opção B: Linha de comando (Chrome headless)
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
  --headless --disable-gpu \
  --print-to-pdf=tracking-lite-lead-magnet.pdf \
  tracking-lite-lead-magnet.html
```

**Onde hospedar:**
- Notion público (link compartilhável)
- Google Drive público
- Servidor próprio (basta upar o HTML)
- Beacons.ai / Linktree (anexar o PDF)

---

### CAMADA 3 — Entrega (PDF Full / Mentoria)

**Objetivo:** entregar conteúdo profundo após a venda.

- **`tracking-architecture.html`** — Documento de ~16 páginas com TUDO:
  - Os 7 diferenciais técnicos detalhados
  - Tabela com os 10 campos hasheados do `user_data`
  - Diagrama de fluxo do delayed Purchase + enriquecimento
  - Comparativo "comum vs profissional" expandido
  - As 8 vantagens financeiras com exemplos
  - Cálculo de ROI com cenários
  - Comparativo de mercado (preços de agência, freelancer, plug-in)
  - Pitch de slide único
  - Checklist de 12 passos para replicar

**Como usar:**
- Bônus de entrada da mentoria.
- Material de apoio para as aulas.
- Referência consultiva durante implementação dos alunos.
- Pode ser entregue em PDF, HTML, ou impresso (gráfica).

---

## Fluxo completo do aluno (jornada)

```
1. Vê seu Reel ou Stories
        ↓
2. Comenta "MENTORIA" ou responde sticker
        ↓
3. Recebe PDF LITE no DM
        ↓
4. Lê o PDF, fica encantado, pergunta sobre a mentoria
        ↓
5. Você manda página de captura/checkout
        ↓
6. Aluno compra
        ↓
7. Recebe PDF FULL como bônus de entrada
        ↓
8. Acessa as aulas da mentoria
```

---

## Calendário de lançamento sugerido (4 semanas)

### Semana 1 — Aquecimento
- **Dia 1:** Reel completo (90s) no horário de pico.
- **Dia 2:** Sequência de 10 stories pela manhã.
- **Dia 3-7:** Cortes de 15s do Reel + stories aleatórios da sequência.

### Semana 2 — Educação
- **Dia 8:** Reel curto de 60s focado nos buracos do tracking.
- **Dia 10:** Reel curto focado no comparativo de preços (R$ 4-8k freelancer).
- **Dia 12:** Reel curto focado no cálculo do dinheiro.

### Semana 3 — Abertura iminente
- **Dia 15:** Anuncio "abre essa semana" + countdown sticker no story.
- **Dia 17:** Reel longo (3 min) versão educativa para YouTube Shorts.
- **Dia 19:** Story em primeira pessoa contando seu próprio "antes/depois".

### Semana 4 — Conversão
- **Dia 22:** Abertura oficial da turma. Página de checkout no ar.
- **Dia 24:** Stories de "vagas restantes" + depoimentos de quem já comprou.
- **Dia 27:** Último dia, urgência real ("encerra hoje 23h59").
- **Dia 28:** Encerramento. Próxima turma só daqui a X meses.

---

## Customização recomendada

Antes de publicar, customize esses pontos nos arquivos:

### No PDF Lite (`tracking-lite-lead-magnet.html`)

- **Bloco CTA (linha ~430):** atualize o link `<a href="#" class="btn">` para apontar para sua página de captura/checkout.
- **Footer:** adicione seu @ do Instagram ou link da mentoria.
- **Cores:** se quiser mudar do violeta para outra cor, altere as variáveis CSS no topo (`--accent`, `--accent-light`).

### No PDF Full (`tracking-architecture.html`)

- **Capa:** pode adicionar seu nome/logo no topo, antes do badge "Material de Mentoria".
- **Footer:** atualize com seus dados e copyright.

### Nos roteiros de Stories e Reel

- **Cálculo do dinheiro:** ajuste os números do cenário base se preferir um caso mais alinhado ao seu nicho.
- **Comparativo de preços:** os valores R$ 4-8k e R$ 8-25k são realistas para o mercado em 2026 — pode citar nomes específicos se quiser comparar diretamente.

---

## O que NÃO fazer

- **Não disponibilize o PDF FULL gratuitamente.** Ele é o seu diferencial pago.
- **Não revele código exato nos stories ou reels.** Apenas conceitos. O código vai na mentoria paga.
- **Não fale o nome do seu produto/operação real.** Os materiais estão anonimizados de propósito — mantenha assim.
- **Não copie e cole os textos sem ler.** Ajuste a sua voz, suas referências e seu mercado.

---

## Métricas de sucesso esperadas

Após 30 dias de execução do calendário:

| Métrica | Alvo conservador | Alvo agressivo |
|---|---|---|
| Visualizações totais (Reels) | 50k | 200k |
| Comentários "MENTORIA" | 100 | 500 |
| Downloads do PDF Lite | 80 | 400 |
| Conversas qualificadas no DM | 30 | 150 |
| Vendas da mentoria | 5-10 | 30-50 |

Se a mentoria custar R$ 1.997 (faixa média), 5 vendas conservadoras = R$ 9.985.
30 vendas agressivas = R$ 59.910.

---

## Próximos passos

1. **Customize** os arquivos (cor, link CTA, footer).
2. **Gere os PDFs** dos dois HTMLs (Lite e Full).
3. **Hospede** o PDF Lite em algum lugar acessível por link.
4. **Configure** resposta automática do DM para enviar o link.
5. **Grave** o Reel seguindo o roteiro.
6. **Crie** os stories no Canva/Figma seguindo as descrições visuais.
7. **Publique** no horário de pico.
8. **Acompanhe** métricas de retenção e ajuste a versão B/C se necessário.

---

## Suporte

Se precisar de:

- **Variação de cor/tema** dos PDFs → trocar 3 variáveis CSS no topo dos HTMLs
- **Versão em inglês** dos materiais → tradução direta
- **Mais formatos** (carrossel de Instagram em vez de stories, post estático, etc.)
- **Página de captura/checkout** → posso preparar se quiser

Boa sorte com o lançamento.
