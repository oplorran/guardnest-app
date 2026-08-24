/**
 * Writes the wallet-slip upsell pages (cu1–cu7 + thankyou).
 * Visual is independent from the Insta dark/neon chain.
 * EN is the live PerfectPay chain; other langs get the same layout.
 */
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, "..", "public", "credits");
const CONSOLE = "https://stalker.xaimonitor.com/dashboard";

const BUY = [
  "https://go.centerpag.com/PPU38CQEC2K?upsell=true",
  "https://go.centerpag.com/PPU38CQEC2M?upsell=true",
  "https://go.centerpag.com/PPU38CQEC2O?upsell=true",
  "https://go.centerpag.com/PPU38CQEC2Q?upsell=true",
  "https://go.centerpag.com/PPU38CQEC2S?upsell=true",
  "https://go.centerpag.com/PPU38CQEC2U?upsell=true",
  "https://go.centerpag.com/PPU38CQEC31?upsell=true",
];

// Price per offer (USD), cu1..cu7. Displayed price + CAPI ViewContent value.
const PRICE = [49, 65, 79, 97, 109, 127, 147];

const STEPS = {
  en: ["Credits", "Dossier", "Queue", "Stealth", "Alerts", "2nd case", "LIA"],
  es: ["Créditos", "Dossier", "Cola", "Sigilo", "Alertas", "2.º caso", "LIA"],
  pt: ["Créditos", "Dossiê", "Fila", "Furtivo", "Alertas", "2º caso", "LIA"],
  fr: ["Crédits", "Dossier", "File", "Furtif", "Alertes", "2e cas", "LIA"],
  it: ["Crediti", "Dossier", "Coda", "Stealth", "Avvisi", "2° caso", "LIA"],
  de: ["Credits", "Dossier", "Queue", "Tarn", "Alerts", "2. Fall", "LIA"],
};

const COPY = {
  en: {
    brand: "XAI MONITOR",
    brandSub: "Console wallet",
    session: "Session live",
    ticketPaid: "Credit recharge",
    ticketPaidStatus: "Applied",
    priceTag: "Add-on",
    priceFine: "One tap · same card",
    gateCap: "Securing your one-tap slot…",
    trust: ["Same card · one tap", "No form", "Credits never expire"],
    legal: "© {y} XAI Monitor. Wallet add-on · one-click checkout.",
    offers: [
      {
        name: "Console Boost — Extra Credits",
        capi: "Console Boost 1 - Extra Credits",
        stamp: "Match\npack",
        kicker: "Wallet · just credited",
        h1: "Your recharge landed. Double it before this slip closes.",
        lead: "The card you just used is still authorized. One tap adds a matching credit pack to the same wallet — no form, credits apply instantly and never expire.",
        item: "Matching credit pack",
        meta: "2× balance · instant · never expires",
        yes: "Yes — double my credits now",
        no: "No thanks, keep only this recharge",
        bullets: ["Same pack you just bought — doubled", "Lands in your wallet instantly", "Credits never expire"],
        loss: "Skip it and the next pack is full price on a separate checkout.",
        social: "412 buyers doubled their credits here today.",
      },
      {
        name: "Console Boost — Full Dossier",
        capi: "Console Boost 2 - Full Dossier",
        stamp: "Full\ndossier",
        kicker: "Dossier · partial",
        h1: "Half a case is worse than none. Unlock the rest.",
        lead: "The credits you just bought can open identity, leaks, timeline and AI layers in one pass — instead of dripping them one by one.",
        item: "Full dossier unlock",
        meta: "Every layer · one charge · same wallet",
        yes: "Yes — unlock the full dossier",
        no: "I'll stay on a partial report",
        bullets: ["Identity, leaks, timeline & AI — all opened", "One charge instead of paying layer by layer", "Ready to read in the console in minutes"],
        loss: "Leave it locked and you only ever see a fragment of the case.",
        social: "9 out of 10 unlock the full dossier here.",
      },
      {
        name: "Console Boost — Instant Queue",
        capi: "Console Boost 3 - Instant Queue",
        stamp: "Jump\nqueue",
        kicker: "Queue · holding",
        h1: "Your report is in line. Jump it. Finish now.",
        lead: "Accelerate credits move you to the front. The analysis drops the moment it's ready — no refresh, no waiting around.",
        item: "Instant queue jump",
        meta: "Front of line · same card · one tap",
        yes: "Yes — finish my report now",
        no: "I'll wait in the regular queue",
        bullets: ["Jump ahead of everyone in line", "Report drops the moment it's ready", "No refresh, no waiting around"],
        loss: "Stay in line and it can take hours to land.",
        social: "287 reports jumped the queue in the last hour.",
      },
      {
        name: "Console Boost — Stealth Run",
        capi: "Console Boost 4 - Stealth Run",
        stamp: "Stealth\nrun",
        kicker: "Stealth · available",
        h1: "Run a second pass they will never notice.",
        lead: "Same target. Extra credits. Zero extra noise. A discreet sweep while the first report is still warm.",
        item: "Stealth extra run",
        meta: "Silent pass · same target · no extra noise",
        yes: "Yes — run a stealth pass",
        no: "One pass is enough",
        bullets: ["A second silent sweep on the same target", "Nothing extra shows up on their side", "Runs while the first report is still warm"],
        loss: "Miss it and you get one snapshot — not the full picture.",
        social: "1 in 3 buyers add a stealth run.",
      },
      {
        name: "Console Boost — Live Alerts",
        capi: "Console Boost 5 - Live Alerts",
        stamp: "Live\nalerts",
        kicker: "Monitor · offline",
        h1: "Don't wait to check. Get pinged when something moves.",
        lead: "Live-alert credits watch the console for you. Email and in-app ping the second activity hits.",
        item: "Live alerts",
        meta: "Console + email · instant ping",
        yes: "Yes — turn on live alerts",
        no: "I'll check the console myself",
        bullets: ["Pinged the second activity moves", "Email + in-app, day and night", "Nothing slips past while you're away"],
        loss: "Without it you only find out when you happen to check.",
        social: "Most buyers turn alerts on right here.",
      },
      {
        name: "Console Boost — Second Target",
        capi: "Console Boost 6 - Second Target",
        stamp: "Second\ncase",
        kicker: "Case · slot open",
        h1: "One recharge. Two investigations.",
        lead: "Open a second full case — another number, another dossier — billed to the card that's already authorized.",
        item: "Second target",
        meta: "New case · full run · same wallet",
        yes: "Yes — open a second case",
        no: "One target is enough",
        bullets: ["A whole second case — new number, new dossier", "Billed to the card already on file", "Run both investigations side by side"],
        loss: "Start it later and it's full price on a new checkout.",
        social: "218 second cases opened this week.",
      },
      {
        name: "Console Boost — LIA Unlimited",
        capi: "Console Boost 7 - LIA Unlimited",
        stamp: "LIA\nopen",
        kicker: "LIA · limited",
        h1: "Ask LIA everything. Don't stop mid-conversation.",
        lead: "A pack of LIA messages and diary reviews so the AI coach stays open after the credits you just bought run down.",
        item: "LIA message pack",
        meta: "Keep asking · diary reviews included",
        yes: "Yes — keep LIA talking",
        no: "I'll stop when messages run out",
        bullets: ["Keep asking LIA with no cutoff", "Diary reviews included", "The AI coach stays open"],
        loss: "Run out mid-answer and the thread is gone.",
        social: "Top askers keep LIA unlimited.",
      },
    ],
    ty: {
      title: "Credits are in your wallet",
      stamp: "Paid\nin",
      kicker: "Wallet · updated",
      h1: "Done. Your extra credits are sitting in the console.",
      lead: "Open the dashboard and spend them. Nothing else to confirm on this slip.",
      cta: "Open the console",
      legal: "© {y} XAI Monitor.",
    },
  },
  pt: {
    brand: "XAI MONITOR",
    brandSub: "Carteira do console",
    session: "Sessão ao vivo",
    ticketPaid: "Recarga de créditos",
    ticketPaidStatus: "Aplicada",
    priceTag: "Add-on",
    priceFine: "Um toque · mesmo cartão",
    gateCap: "Preparando seu checkout de um toque…",
    trust: ["Mesmo cartão · um toque", "Sem formulário", "Créditos não expiram"],
    legal: "© {y} XAI Monitor. Add-on da carteira · checkout em um clique.",
    offers: [
      {
        name: "Impulso Console — Créditos Extra",
        capi: "Console Boost 1 - Extra Credits",
        stamp: "Pacote\nigual",
        kicker: "Carteira · recém creditada",
        h1: "Sua recarga caiu. Dobre agora antes deste recibo fechar.",
        lead: "O cartão que você acabou de usar ainda está autorizado. Um toque soma um pacote igual na mesma carteira — sem formulário, créditos na hora e sem validade.",
        item: "Pacote de créditos igual",
        meta: "2× saldo · instantâneo · não expira",
        yes: "Sim — dobrar meus créditos agora",
        no: "Não, ficar só com esta recarga",
        bullets: ["O mesmo pacote que você comprou — dobrado", "Cai na carteira na hora", "Créditos não expiram"],
        loss: "Se pular, o próximo pacote sai no preço cheio, em outro checkout.",
        social: "412 compradores dobraram os créditos aqui hoje.",
      },
      {
        name: "Impulso Console — Dossiê Completo",
        capi: "Console Boost 2 - Full Dossier",
        stamp: "Dossiê\ncompleto",
        kicker: "Dossiê · parcial",
        h1: "Meio caso é pior que nenhum. Desbloqueie o resto.",
        lead: "Os créditos que você acabou de comprar abrem identidade, vazamentos, linha do tempo e camadas de IA de uma vez.",
        item: "Desbloqueio do dossiê",
        meta: "Todas as camadas · uma cobrança",
        yes: "Sim — desbloquear o dossiê completo",
        no: "Vou ficar no relatório parcial",
        bullets: ["Identidade, vazamentos, linha do tempo e IA — tudo aberto", "Uma cobrança em vez de pagar camada por camada", "Pronto para ler no console em minutos"],
        loss: "Se deixar travado, você só vê um fragmento do caso.",
        social: "9 em cada 10 desbloqueiam o dossiê completo aqui.",
      },
      {
        name: "Impulso Console — Fila Instantânea",
        capi: "Console Boost 3 - Instant Queue",
        stamp: "Pular\nfila",
        kicker: "Fila · aguardando",
        h1: "Seu relatório está na fila. Pule. Termine agora.",
        lead: "Créditos de aceleração te colocam na frente. A análise cai no momento em que fica pronta.",
        item: "Pulo de fila",
        meta: "Frente da fila · um toque",
        yes: "Sim — terminar meu relatório agora",
        no: "Vou esperar na fila normal",
        bullets: ["Passe na frente de todo mundo", "O relatório cai assim que fica pronto", "Sem atualizar, sem esperar"],
        loss: "Na fila normal pode levar horas pra sair.",
        social: "287 relatórios furaram a fila na última hora.",
      },
      {
        name: "Impulso Console — Modo Furtivo",
        capi: "Console Boost 4 - Stealth Run",
        stamp: "Modo\nfurtivo",
        kicker: "Furtivo · disponível",
        h1: "Faça uma segunda passagem que ninguém perceba.",
        lead: "Mesmo alvo. Créditos extra. Zero ruído. Uma varredura discreta enquanto o primeiro relatório ainda está quente.",
        item: "Passagem furtiva extra",
        meta: "Silencioso · mesmo alvo",
        yes: "Sim — rodar uma passagem furtiva",
        no: "Uma passagem basta",
        bullets: ["Uma segunda varredura silenciosa no mesmo alvo", "Nada extra aparece do lado dele", "Roda enquanto o primeiro relatório ainda está quente"],
        loss: "Se perder, você fica com uma foto só — não o quadro inteiro.",
        social: "1 em cada 3 adiciona uma passagem furtiva.",
      },
      {
        name: "Impulso Console — Alertas ao Vivo",
        capi: "Console Boost 5 - Live Alerts",
        stamp: "Alertas\nao vivo",
        kicker: "Monitor · offline",
        h1: "Não fique atualizando. Receba o aviso quando algo se mover.",
        lead: "Créditos de alerta vigiam o console por você. E-mail e ping no app no segundo em que houver atividade.",
        item: "Alertas ao vivo",
        meta: "Console + e-mail · ping instantâneo",
        yes: "Sim — ligar alertas ao vivo",
        no: "Eu mesmo olho o console",
        bullets: ["Avisado no segundo em que algo se move", "E-mail + app, dia e noite", "Nada passa enquanto você está fora"],
        loss: "Sem isso, você só descobre quando por acaso olha.",
        social: "A maioria dos compradores liga os alertas aqui.",
      },
      {
        name: "Impulso Console — Segundo Alvo",
        capi: "Console Boost 6 - Second Target",
        stamp: "Segundo\ncaso",
        kicker: "Caso · vaga aberta",
        h1: "Uma recarga. Duas investigações.",
        lead: "Abra um segundo caso completo — outro número, outro dossiê — no cartão que já está autorizado.",
        item: "Segundo alvo",
        meta: "Novo caso · mesma carteira",
        yes: "Sim — abrir um segundo caso",
        no: "Um alvo basta",
        bullets: ["Um segundo caso inteiro — outro número, outro dossiê", "Cobrado no cartão que já está no arquivo", "Rode as duas investigações lado a lado"],
        loss: "Se abrir depois, é preço cheio em um novo checkout.",
        social: "218 segundos casos abertos nesta semana.",
      },
      {
        name: "Impulso Console — LIA Ilimitada",
        capi: "Console Boost 7 - LIA Unlimited",
        stamp: "LIA\naberta",
        kicker: "LIA · limitada",
        h1: "Pergunte tudo à LIA. Não pare no meio.",
        lead: "Um pacote de mensagens LIA e reviews do diário para a IA continuar aberta depois que os créditos acabarem.",
        item: "Pacote de mensagens LIA",
        meta: "Continue perguntando · diário incluso",
        yes: "Sim — manter a LIA falando",
        no: "Paro quando as mensagens acabarem",
        bullets: ["Continue perguntando à LIA sem corte", "Reviews do diário inclusos", "A IA continua aberta"],
        loss: "Se acabar no meio da resposta, o fio se perde.",
        social: "Quem mais pergunta mantém a LIA ilimitada.",
      },
    ],
    ty: {
      title: "Créditos na sua carteira",
      stamp: "Pago",
      kicker: "Carteira · atualizada",
      h1: "Pronto. Seus créditos extra já estão no console.",
      lead: "Abra o dashboard e use. Nada mais para confirmar neste recibo.",
      cta: "Abrir o console",
      legal: "© {y} XAI Monitor.",
    },
  },
};

COPY.es = COPY.en;
COPY.fr = COPY.en;
COPY.it = COPY.en;
COPY.de = COPY.en;

function esc(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// Layout chrome labels per doc. EN is the money chain; PT localized; the rest
// fall back to EN.
const LDEF = {
  closesIn: "Closes in",
  folderTab: "Case file · open",
  layerHead: "Report layers",
  layers: [
    { name: "Username &amp; identity", st: "open", open: true },
    { name: "Leaked data &amp; breaches", st: "locked", open: false },
    { name: "Activity timeline", st: "locked", open: false },
    { name: "AI behavior layer", st: "locked", open: false },
  ],
  queueNow: "Now serving",
  queueYou: "Your ticket",
  queueAhead: "ahead of you",
  classified: "Classified",
  barcodeCap: "Extra run · unlogged · same target",
  liveHead: "Live monitor · offline",
  feed: [
    { t: "now", txt: "Monitoring is <strong>off</strong> — nothing is being watched." },
    { t: "—", muted: true },
    { t: "—", muted: true },
  ],
  caseA: "Case A",
  caseAstatus: "Running",
  caseOpen: "Open slot",
  caseAdd: "Start case B",
  chatYou: "So what did you find?",
  chatLia: "I can see the pattern forming, but I'm out of message credits to finish —",
  chatLock: "LIA paused · out of credits",
};

const LABELS = {
  en: LDEF,
  pt: {
    closesIn: "Fecha em",
    folderTab: "Dossiê · aberto",
    layerHead: "Camadas do relatório",
    layers: [
      { name: "Usuário &amp; identidade", st: "aberto", open: true },
      { name: "Vazamentos &amp; brechas", st: "travado", open: false },
      { name: "Linha do tempo", st: "travado", open: false },
      { name: "Camada de IA", st: "travado", open: false },
    ],
    queueNow: "Atendendo",
    queueYou: "Sua senha",
    queueAhead: "na sua frente",
    classified: "Confidencial",
    barcodeCap: "Passagem extra · sem registro · mesmo alvo",
    liveHead: "Monitor ao vivo · offline",
    feed: [
      { t: "agora", txt: "O monitoramento está <strong>desligado</strong> — nada sendo observado." },
      { t: "—", muted: true },
      { t: "—", muted: true },
    ],
    caseA: "Caso A",
    caseAstatus: "Em andamento",
    caseOpen: "Vaga aberta",
    caseAdd: "Abrir caso B",
    chatYou: "E aí, o que você achou?",
    chatLia: "Dá pra ver o padrão se formando, mas acabaram meus créditos de mensagem pra terminar —",
    chatLock: "LIA pausada · sem créditos",
  },
};

// Shared offer + price + CTA block used by every document variant.
function offerBlock(o, locale, buy, price) {
  const bullets = (o.bullets || [])
    .map((b) => `        <li>${esc(b)}</li>`)
    .join("\n");
  const valueList = bullets
    ? `      <ul class="value">\n${bullets}\n      </ul>`
    : "";
  const loss = o.loss ? `      <p class="loss">${esc(o.loss)}</p>` : "";
  const socialText = o.social
    ? esc(o.social).replace(/(\d[\d,]*)/, (m) => `<b class="scount" data-base="${m.replace(/,/g, "")}">${m}</b>`)
    : "";
  const social = o.social
    ? `      <div class="social"><span class="faces"><i></i><i></i><i></i></span>${socialText}</div>`
    : "";
  const assure = (locale.trust || []).length
    ? `      <div class="assure">${locale.trust.map((t) => `<span>${esc(t)}</span>`).join("")}</div>`
    : "";
  return `${valueList}
      <div class="offer-row">
        <div>
          <span class="item-name">${esc(o.item)}</span>
          <span class="item-meta">${esc(o.meta)}</span>
        </div>
        <div id="qbx" style="display:none">
          <span class="tag">${esc(locale.priceTag)}</span>
          <span class="amt">$${price}</span>
          <span class="fine">${esc(locale.priceFine)}</span>
        </div>
      </div>
${loss}
${social}
${assure}
      <div class="actions is-locked" id="acts">
        <div class="cta-gate">
          <div class="gate-cap" id="gateCap">${esc(locale.gateCap)}</div>
          <div class="gate-track"><div class="gate-fill" id="gateFill"></div></div>
        </div>
        <a href="${buy}" class="btn btn-primary btn-mega" role="button" aria-label="${esc(o.yes)}">${esc(o.yes)}</a>
        <a href="${buy}" class="decline-link">${esc(o.no)}</a>
      </div>`;
}

// Per-document center. Each returns the full <article>.
function docArticle(lang, n, o, locale, L) {
  const mark = `      <div class="mark"><span><b>${esc(locale.brand)}</b> · ${esc(locale.brandSub)}</span><span class="countdown"><i></i>${esc(L.closesIn)} <b id="cdown"></b></span></div>`;
  const head = (label) =>
    mark + `\n      <div class="doc-head"><span>${label}</span><span id="when"></span></div>`;
  const intro = `      <p class="kicker">${esc(o.kicker)}</p>
      <h1>${esc(o.h1)}</h1>
      <p class="lead">${esc(o.lead)}</p>`;
  const introNoKicker = `      <h1>${esc(o.h1)}</h1>
      <p class="lead">${esc(o.lead)}</p>`;
  const legal = `      <p class="legal">${locale.legal.replace("{y}", '<span id="year"></span>')}</p>`;
  const offer = offerBlock(o, locale, BUY[n - 1], PRICE[n - 1]);

  if (n === 1) {
    // Receipt slip.
    return `    <article class="doc doc-receipt">
${head(`Slip · CU-01`)}
${intro}
      <table class="ledger">
        <tr class="paid"><td><strong>${esc(locale.ticketPaid)}</strong></td><td>${esc(locale.ticketPaidStatus)}</td></tr>
      </table>
${offer}
${legal}
    </article>`;
  }

  if (n === 2) {
    // Dossier folder with locked layers.
    const layers = L.layers
      .map(
        (l) =>
          `        <li class="${l.open ? "open" : "locked"}"><span class="${l.open ? "tick" : ""}">${l.open ? "✓" : "▤"}</span> <span class="name">${l.name}</span> <span class="lk">${esc(l.st)}</span></li>`,
      )
      .join("\n");
    return `    <article class="doc doc-folder" data-tab="${esc(L.folderTab)}">
${head(`File · CU-02`)}
${intro}
      <ul class="layers">
${layers}
      </ul>
${offer}
${legal}
    </article>`;
  }

  if (n === 3) {
    // Queue ticket.
    return `    <article class="doc doc-ticket">
${head(`Ticket · CU-03`)}
${intro}
      <div class="perf"></div>
      <div class="queue-box">
        <div>
          <div class="queue-now">${esc(L.queueNow)}</div>
          <div class="queue-num">#0189</div>
        </div>
        <div style="text-align:right">
          <div class="queue-now">${esc(L.queueYou)}</div>
          <div class="queue-num" style="color:var(--ink)">#0247</div>
          <div class="queue-tag">58 ${esc(L.queueAhead)}</div>
        </div>
      </div>
      <div class="perf"></div>
${offer}
${legal}
    </article>`;
  }

  if (n === 4) {
    // Classified file.
    return `    <article class="doc doc-classified">
      <div class="classified-stamp">${esc(L.classified)}</div>
${head(`Doc · CU-04`)}
${intro}
      <div class="barcode"></div>
      <p class="queue-tag" style="letter-spacing:.1em">${esc(L.barcodeCap)}</p>
${offer}
${legal}
    </article>`;
  }

  if (n === 5) {
    // Live alert feed.
    const feed = L.feed
      .map(
        (f) =>
          `        <li class="${f.muted ? "muted" : ""}"><time>${esc(f.t)}</time><span>${f.muted ? '<span class="bar"></span>' : f.txt}</span></li>`,
      )
      .join("\n");
    return `    <article class="doc doc-alert">
${mark}
      <div class="alert-top"><span class="blip"></span>${esc(L.liveHead)}</div>
${introNoKicker}
      <ul class="feed">
${feed}
      </ul>
${offer}
${legal}
    </article>`;
  }

  if (n === 6) {
    // Two case cards.
    return `    <article class="doc doc-case">
${head(`Cases · CU-06`)}
${intro}
      <div class="cases">
        <div class="case filled">
          <span class="tag">${esc(L.caseA)}</span>
          <div class="who">Target #1</div>
          <div class="st">${esc(L.caseAstatus)}</div>
        </div>
        <div class="case empty">
          <span class="plus">+</span>
          <span class="lbl">${esc(L.caseOpen)}</span>
        </div>
      </div>
${offer}
${legal}
    </article>`;
  }

  // n === 7: LIA chat cut off.
  return `    <article class="doc doc-chat">
${head(`Chat · CU-07`)}
${intro}
      <div class="chat">
        <div class="bubble you">${esc(L.chatYou)}</div>
        <div class="bubble lia"><span class="who">LIA</span>${esc(L.chatLia)}</div>
        <div class="typing"><i></i><i></i><i></i></div>
      </div>
      <div class="chat-lock">${esc(L.chatLock)}</div>
${offer}
${legal}
    </article>`;
}

function pageHtml(lang, n, locale) {
  const o = locale.offers[n - 1];
  const next = n < 7 ? `../cu${n + 1}/` : "../thankyou/";
  const L = LABELS[lang] || LABELS.en;

  return `<!doctype html>
<html lang="${lang}">
<head>
  <script src="https://cdn.utmify.com.br/scripts/utms/latest.js" data-utmify-prevent-xcod-sck data-utmify-prevent-subids async defer></script>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <meta name="robots" content="noindex, nofollow">
  <title>${esc(o.name)}</title>
  <meta name="description" content="${esc(o.lead)}">
  <link rel="icon" type="image/svg+xml" href="data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><text y='.9em' font-size='90'>▣</text></svg>">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link rel="preload" as="style" href="https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,560;9..144,600&family=IBM+Plex+Mono:wght@400;600&family=IBM+Plex+Sans:wght@400;600&display=swap" onload="this.onload=null;this.rel='stylesheet'">
  <noscript><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,560;9..144,600&family=IBM+Plex+Mono:wght@400;600&family=IBM+Plex+Sans:wght@400;600&display=swap"></noscript>
  <link rel="stylesheet" href="../ledger.css?v=5">
  <script src="/${lang === "pt" ? "pt" : lang}/js/fc.js" defer></script>
  <script>
    document.addEventListener("DOMContentLoaded", function () {
      if (typeof FacebookCAPI !== "undefined") {
        FacebookCAPI.init("${o.capi.replace(/"/g, "")}");
        FacebookCAPI.trackViewContent("Upsell Page", "Funnel - Credits Upsell", ${PRICE[n - 1]});
      }
    });
  </script>
</head>
<body class="theme-cu${n}" data-next="${next}">
  <div class="desk">
${docArticle(lang, n, o, locale, L)}
  </div>
  <script>
    document.getElementById("year").textContent = new Date().getFullYear();
    var w = document.getElementById("when"); if (w) w.textContent = new Date().toLocaleString();
  </script>
  <script src="../polyfills.js?v=8.0"></script>
  <script src="../ledger-mode.js?v=4"></script>
  <script src="../upsell-tracking.js?v=3.0"></script>
</body>
</html>
`;
}

function thankyouHtml(lang, locale) {
  const t = locale.ty;
  return `<!doctype html>
<html lang="${lang}">
<head>
  <script src="https://cdn.utmify.com.br/scripts/utms/latest.js" data-utmify-prevent-xcod-sck data-utmify-prevent-subids async defer></script>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <meta name="robots" content="noindex, nofollow">
  <title>${esc(t.title)}</title>
  <meta name="description" content="${esc(t.lead)}">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link rel="preload" as="style" href="https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,560;9..144,600&family=IBM+Plex+Mono:wght@400;600&family=IBM+Plex+Sans:wght@400;600&display=swap" onload="this.onload=null;this.rel='stylesheet'">
  <noscript><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,560;9..144,600&family=IBM+Plex+Mono:wght@400;600&family=IBM+Plex+Sans:wght@400;600&display=swap"></noscript>
  <link rel="stylesheet" href="../ledger.css?v=5">
  <script src="/${lang === "pt" ? "pt" : lang}/js/fc.js" defer></script>
  <script>
    document.addEventListener("DOMContentLoaded", function () {
      if (typeof FacebookCAPI !== "undefined") {
        FacebookCAPI.init("Thank You Page");
        FacebookCAPI.trackViewContent("Thank You Page", "Funnel - Thank You", 47);
      }
    });
  </script>
</head>
<body class="theme-ty">
  <div class="desk">
    <article class="doc doc-receipt">
      <div class="mark"><span><b>${esc(locale.brand)}</b> · ${esc(locale.brandSub)}</span></div>
      <div class="doc-head"><span>Slip · closed</span><span id="when"></span></div>
      <p class="kicker">${esc(t.kicker)}</p>
      <h1>${esc(t.h1)}</h1>
      <p class="lead">${esc(t.lead)}</p>
      <div class="actions" style="margin-top:28px">
        <a href="${CONSOLE}" class="btn btn-primary btn-mega" role="button">${esc(t.cta)}</a>
      </div>
      <p class="legal">${t.legal.replace("{y}", '<span id="year"></span>')}</p>
    </article>
  </div>
  <script>
    document.getElementById("year").textContent = new Date().getFullYear();
    document.getElementById("when").textContent = new Date().toLocaleString();
  </script>
  <script src="../upsell-tracking.js?v=3.0"></script>
  <script src="/shared/js/console-access.js?v=3"></script>
</body>
</html>
`;
}

const LANGS = ["en", "es", "pt", "fr", "it", "de"];

for (const lang of LANGS) {
  const locale = COPY[lang] || COPY.en;
  const cssSrc = path.join(ROOT, "en", "upsell", "ledger.css");
  const modeSrc = path.join(ROOT, "en", "upsell", "ledger-mode.js");
  const destDir = path.join(ROOT, lang, "upsell");
  fs.mkdirSync(destDir, { recursive: true });
  if (lang !== "en") {
    fs.copyFileSync(cssSrc, path.join(destDir, "ledger.css"));
    fs.copyFileSync(modeSrc, path.join(destDir, "ledger-mode.js"));
  }
  for (let n = 1; n <= 7; n++) {
    const dir = path.join(destDir, `cu${n}`);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "index.html"), pageHtml(lang, n, locale));
  }
  const tyDir = path.join(destDir, "thankyou");
  fs.mkdirSync(tyDir, { recursive: true });
  fs.writeFileSync(path.join(tyDir, "index.html"), thankyouHtml(lang, locale));
}

const lines = ["# Cadeia pós-crédito (cu1–cu7)", "", "Base: `https://go.zappdetect.com`", ""];
for (const lang of LANGS) {
  const locale = COPY[lang] || COPY.en;
  lines.push(`## ${lang.toUpperCase()}`);
  locale.offers.forEach((o, i) => {
    lines.push(`- **cu${i + 1}** — ${o.name}`);
    lines.push(`  https://go.zappdetect.com/credits-${lang}/upsell/cu${i + 1}/`);
  });
  lines.push(`- **thankyou**`);
  lines.push(`  https://go.zappdetect.com/credits-${lang}/upsell/thankyou/`);
  lines.push("");
}
fs.writeFileSync(path.join(ROOT, "URLS.md"), lines.join("\n"));
console.log("ledger pages written for", LANGS.join(", "));
