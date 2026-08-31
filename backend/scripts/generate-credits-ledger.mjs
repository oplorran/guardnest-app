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
  "https://go.centerpag.com/PPU38CQFJNL?upsell=true",
  "https://go.centerpag.com/PPU38CQFJNN?upsell=true",
  "https://go.centerpag.com/PPU38CQFJNP?upsell=true",
  "https://go.centerpag.com/PPU38CQFJNR?upsell=true",
  "https://go.centerpag.com/PPU38CQFJNT?upsell=true",
  "https://go.centerpag.com/PPU38CQFJO0?upsell=true",
  "https://go.centerpag.com/PPU38CQFJO2?upsell=true",
];

// Price per offer (USD), cu1..cu7. Displayed to reviewers only (price cloaking).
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
    loading: { title: "Securing your bonus", s1: "Recharge confirmed", s2: "Authorizing one-tap", s3: "Reserving your pack", ready: "Ready — tap to double" },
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
    loading: { title: "Preparando seu bônus", s1: "Recarga confirmada", s2: "Autorizando seu 1-toque", s3: "Reservando seu pacote", ready: "Pronto — toque para dobrar" },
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

COPY.es = {
  brand: "XAI MONITOR",
  brandSub: "Billetera de la consola",
  session: "Sesión en vivo",
  ticketPaid: "Recarga de créditos",
  ticketPaidStatus: "Aplicada",
  priceTag: "Extra",
  priceFine: "Un toque · misma tarjeta",
  gateCap: "Asegurando tu pago de un toque…",
    loading: { title: "Preparando tu bono", s1: "Recarga confirmada", s2: "Autorizando tu 1-toque", s3: "Reservando tu paquete", ready: "Listo — toca para duplicar" },
  trust: ["Misma tarjeta · un toque", "Sin formulario", "Los créditos no caducan"],
  legal: "© {y} XAI Monitor. Extra de billetera · pago en un clic.",
  offers: [
    {
      name: "Impulso Consola — Créditos Extra",
      capi: "Console Boost 1 - Extra Credits",
      stamp: "Paquete\nigual",
      kicker: "Billetera · recién acreditada",
      h1: "Tu recarga entró. Duplícala antes de que este recibo se cierre.",
      lead: "La tarjeta que acabas de usar sigue autorizada. Un toque suma un paquete igual a la misma billetera — sin formulario, los créditos entran al instante y no caducan.",
      item: "Paquete de créditos igual",
      meta: "2× saldo · instantáneo · no caduca",
      yes: "Sí — duplicar mis créditos ahora",
      no: "No, quedarme solo con esta recarga",
      bullets: ["El mismo paquete que compraste — duplicado", "Entra en tu billetera al instante", "Los créditos no caducan"],
      loss: "Si lo saltas, el próximo paquete sale a precio completo en otro pago.",
      social: "412 compradores duplicaron sus créditos aquí hoy.",
    },
    {
      name: "Impulso Consola — Dossier Completo",
      capi: "Console Boost 2 - Full Dossier",
      stamp: "Dossier\ncompleto",
      kicker: "Dossier · parcial",
      h1: "Medio caso es peor que ninguno. Desbloquea el resto.",
      lead: "Los créditos que acabas de comprar pueden abrir identidad, filtraciones, cronología y capas de IA de una sola vez — en vez de soltarlas una por una.",
      item: "Desbloqueo del dossier",
      meta: "Todas las capas · un cargo · misma billetera",
      yes: "Sí — desbloquear el dossier completo",
      no: "Me quedo con el informe parcial",
      bullets: ["Identidad, filtraciones, cronología e IA — todo abierto", "Un cargo en vez de pagar capa por capa", "Listo para leer en la consola en minutos"],
      loss: "Si lo dejas bloqueado, solo verás un fragmento del caso.",
      social: "9 de cada 10 desbloquean el dossier completo aquí.",
    },
    {
      name: "Impulso Consola — Cola Instantánea",
      capi: "Console Boost 3 - Instant Queue",
      stamp: "Saltar\ncola",
      kicker: "Cola · en espera",
      h1: "Tu informe está en la cola. Sáltala. Termina ahora.",
      lead: "Los créditos de aceleración te ponen al frente. El análisis cae en cuanto está listo — sin recargar, sin esperar.",
      item: "Salto de cola instantáneo",
      meta: "Al frente · misma tarjeta · un toque",
      yes: "Sí — terminar mi informe ahora",
      no: "Espero en la cola normal",
      bullets: ["Pasa por delante de todos en la cola", "El informe cae en cuanto está listo", "Sin recargar, sin esperas"],
      loss: "En la cola normal puede tardar horas en salir.",
      social: "287 informes saltaron la cola en la última hora.",
    },
    {
      name: "Impulso Consola — Pase Sigiloso",
      capi: "Console Boost 4 - Stealth Run",
      stamp: "Pase\nsigiloso",
      kicker: "Sigilo · disponible",
      h1: "Haz una segunda pasada que nunca notarán.",
      lead: "Mismo objetivo. Créditos extra. Cero ruido extra. Un barrido discreto mientras el primer informe sigue caliente.",
      item: "Pase sigiloso extra",
      meta: "Silencioso · mismo objetivo · sin ruido",
      yes: "Sí — hacer un pase sigiloso",
      no: "Con una pasada basta",
      bullets: ["Un segundo barrido silencioso sobre el mismo objetivo", "Nada extra aparece de su lado", "Corre mientras el primer informe sigue caliente"],
      loss: "Si lo pierdes, tienes una sola foto — no el cuadro completo.",
      social: "1 de cada 3 compradores añade un pase sigiloso.",
    },
    {
      name: "Impulso Consola — Alertas en Vivo",
      capi: "Console Boost 5 - Live Alerts",
      stamp: "Alertas\nen vivo",
      kicker: "Monitor · desactivado",
      h1: "No esperes a revisar. Recibe aviso cuando algo se mueva.",
      lead: "Los créditos de alerta vigilan la consola por ti. Correo y aviso en la app en el segundo en que haya actividad.",
      item: "Alertas en vivo",
      meta: "Consola + correo · aviso instantáneo",
      yes: "Sí — activar alertas en vivo",
      no: "Reviso la consola yo mismo",
      bullets: ["Avisado en el segundo en que algo se mueve", "Correo + app, día y noche", "Nada se escapa mientras no estás"],
      loss: "Sin esto, solo te enteras cuando por casualidad revisas.",
      social: "La mayoría activa las alertas aquí mismo.",
    },
    {
      name: "Impulso Consola — Segundo Objetivo",
      capi: "Console Boost 6 - Second Target",
      stamp: "Segundo\ncaso",
      kicker: "Caso · lugar libre",
      h1: "Una recarga. Dos investigaciones.",
      lead: "Abre un segundo caso completo — otro número, otro dossier — cobrado a la tarjeta que ya está autorizada.",
      item: "Segundo objetivo",
      meta: "Nuevo caso · run completo · misma billetera",
      yes: "Sí — abrir un segundo caso",
      no: "Con un objetivo basta",
      bullets: ["Un segundo caso entero — nuevo número, nuevo dossier", "Cobrado a la tarjeta que ya está en archivo", "Corre las dos investigaciones en paralelo"],
      loss: "Si lo abres después, es precio completo en un nuevo pago.",
      social: "218 segundos casos abiertos esta semana.",
    },
    {
      name: "Impulso Consola — LIA Ilimitada",
      capi: "Console Boost 7 - LIA Unlimited",
      stamp: "LIA\nabierta",
      kicker: "LIA · limitada",
      h1: "Pregúntale todo a LIA. No pares a mitad de la conversación.",
      lead: "Un paquete de mensajes LIA y revisiones de diario para que la IA siga abierta cuando se acaben los créditos que compraste.",
      item: "Paquete de mensajes LIA",
      meta: "Sigue preguntando · revisiones de diario incluidas",
      yes: "Sí — mantener a LIA hablando",
      no: "Paro cuando se acaben los mensajes",
      bullets: ["Sigue preguntándole a LIA sin corte", "Revisiones de diario incluidas", "El coach de IA sigue abierto"],
      loss: "Si se acaba a mitad de respuesta, el hilo se pierde.",
      social: "Quienes más preguntan mantienen LIA ilimitada.",
    },
  ],
  ty: {
    title: "Los créditos están en tu billetera",
    stamp: "Pagado",
    kicker: "Billetera · actualizada",
    h1: "Listo. Tus créditos extra están en la consola.",
    lead: "Abre el panel y úsalos. Nada más que confirmar en este recibo.",
    cta: "Abrir la consola",
    legal: "© {y} XAI Monitor.",
  },
};

COPY.fr = {
  brand: "XAI MONITOR",
  brandSub: "Portefeuille console",
  session: "Session en direct",
  ticketPaid: "Recharge de crédits",
  ticketPaidStatus: "Appliquée",
  priceTag: "Extra",
  priceFine: "Un tap · même carte",
    gateCap: "Réservation de votre paiement en un tap…",
    loading: { title: "Préparation de votre bonus", s1: "Recharge confirmée", s2: "Autorisation du 1-tap", s3: "Réservation de votre pack", ready: "Prêt — touchez pour doubler" },
  trust: ["Même carte · un tap", "Sans formulaire", "Les crédits n'expirent pas"],
  legal: "© {y} XAI Monitor. Extra portefeuille · paiement en un clic.",
  offers: [
    {
      name: "Boost Console — Crédits Bonus",
      capi: "Console Boost 1 - Extra Credits",
      stamp: "Pack\nidentique",
      kicker: "Portefeuille · à l'instant crédité",
      h1: "Votre recharge est arrivée. Doublez-la avant que ce reçu se ferme.",
      lead: "La carte que vous venez d'utiliser est encore autorisée. Un tap ajoute un pack identique au même portefeuille — sans formulaire, crédits immédiats et sans expiration.",
      item: "Pack de crédits identique",
      meta: "2× solde · instantané · sans expiration",
      yes: "Oui — doubler mes crédits maintenant",
      no: "Non, garder seulement cette recharge",
      bullets: ["Le même pack que vous venez d'acheter — doublé", "Arrive dans votre portefeuille à l'instant", "Les crédits n'expirent pas"],
      loss: "Si vous passez, le prochain pack est au prix fort sur un paiement séparé.",
      social: "412 acheteurs ont doublé leurs crédits ici aujourd'hui.",
    },
    {
      name: "Boost Console — Dossier Complet",
      capi: "Console Boost 2 - Full Dossier",
      stamp: "Dossier\ncomplet",
      kicker: "Dossier · partiel",
      h1: "Un demi-dossier est pire que rien. Débloquez le reste.",
      lead: "Les crédits que vous venez d'acheter peuvent ouvrir identité, fuites, chronologie et couches IA d'un seul coup — au lieu de les distiller une à une.",
      item: "Déblocage du dossier complet",
      meta: "Toutes les couches · un débit · même portefeuille",
      yes: "Oui — débloquer le dossier complet",
      no: "Je reste sur un rapport partiel",
      bullets: ["Identité, fuites, chronologie et IA — tout ouvert", "Un seul débit au lieu de payer couche par couche", "Prêt à lire dans la console en quelques minutes"],
      loss: "Laissez-le verrouillé et vous ne verrez qu'un fragment du dossier.",
      social: "9 sur 10 débloquent le dossier complet ici.",
    },
    {
      name: "Boost Console — File Prioritaire",
      capi: "Console Boost 3 - Instant Queue",
      stamp: "Passer\ndevant",
      kicker: "File · en attente",
      h1: "Votre rapport fait la queue. Doublez-la. Terminez maintenant.",
      lead: "Les crédits d'accélération vous placent en tête. L'analyse tombe dès qu'elle est prête — sans actualiser, sans attendre.",
      item: "Passage prioritaire instantané",
      meta: "En tête · même carte · un tap",
      yes: "Oui — terminer mon rapport maintenant",
      no: "J'attends dans la file normale",
      bullets: ["Passez devant tout le monde", "Le rapport tombe dès qu'il est prêt", "Sans actualiser, sans attendre"],
      loss: "Dans la file normale, ça peut prendre des heures.",
      social: "287 rapports ont doublé la file dans la dernière heure.",
    },
    {
      name: "Boost Console — Passage Furtif",
      capi: "Console Boost 4 - Stealth Run",
      stamp: "Passage\nfurtif",
      kicker: "Furtif · disponible",
      h1: "Lancez un second passage qu'ils ne remarqueront jamais.",
      lead: "Même cible. Crédits en plus. Zéro bruit en plus. Un balayage discret pendant que le premier rapport est encore chaud.",
      item: "Passage furtif supplémentaire",
      meta: "Silencieux · même cible · sans bruit",
      yes: "Oui — lancer un passage furtif",
      no: "Un passage suffit",
      bullets: ["Un second balayage silencieux sur la même cible", "Rien de plus n'apparaît de son côté", "S'exécute pendant que le premier rapport est encore chaud"],
      loss: "Si vous le manquez, vous n'avez qu'un instantané — pas le tableau complet.",
      social: "1 acheteur sur 3 ajoute un passage furtif.",
    },
    {
      name: "Boost Console — Alertes en Direct",
      capi: "Console Boost 5 - Live Alerts",
      stamp: "Alertes\ndirect",
      kicker: "Moniteur · hors ligne",
      h1: "N'attendez pas de vérifier. Soyez notifié dès que ça bouge.",
      lead: "Les crédits d'alerte surveillent la console pour vous. E-mail et notification dans l'app à la seconde où l'activité arrive.",
      item: "Alertes en direct",
      meta: "Console + e-mail · notification instantanée",
      yes: "Oui — activer les alertes en direct",
      no: "Je vérifie la console moi-même",
      bullets: ["Notifié à la seconde où ça bouge", "E-mail + app, jour et nuit", "Rien ne passe pendant votre absence"],
      loss: "Sans ça, vous ne l'apprenez qu'en vérifiant par hasard.",
      social: "La plupart activent les alertes ici même.",
    },
    {
      name: "Boost Console — Seconde Cible",
      capi: "Console Boost 6 - Second Target",
      stamp: "Second\ndossier",
      kicker: "Dossier · place libre",
      h1: "Une recharge. Deux enquêtes.",
      lead: "Ouvrez un second dossier complet — un autre numéro, un autre dossier — débité sur la carte déjà autorisée.",
      item: "Seconde cible",
      meta: "Nouveau dossier · analyse complète · même portefeuille",
      yes: "Oui — ouvrir un second dossier",
      no: "Une cible suffit",
      bullets: ["Un second dossier entier — nouveau numéro, nouveau dossier", "Débité sur la carte déjà enregistrée", "Menez les deux enquêtes en parallèle"],
      loss: "Ouvrez-le plus tard et c'est plein tarif sur un nouveau paiement.",
      social: "218 seconds dossiers ouverts cette semaine.",
    },
    {
      name: "Boost Console — LIA Illimitée",
      capi: "Console Boost 7 - LIA Unlimited",
      stamp: "LIA\nouverte",
      kicker: "LIA · limitée",
      h1: "Demandez tout à LIA. Ne coupez pas en pleine conversation.",
      lead: "Un pack de messages LIA et de revues de journal pour que l'IA reste ouverte une fois les crédits que vous venez d'acheter épuisés.",
      item: "Pack de messages LIA",
      meta: "Continuez à demander · revues de journal incluses",
      yes: "Oui — garder LIA active",
      no: "J'arrête quand les messages sont épuisés",
      bullets: ["Continuez à demander à LIA sans coupure", "Revues de journal incluses", "Le coach IA reste ouvert"],
      loss: "À court en pleine réponse et le fil est perdu.",
      social: "Les plus curieux gardent LIA illimitée.",
    },
  ],
  ty: {
    title: "Les crédits sont dans votre portefeuille",
    stamp: "Payé",
    kicker: "Portefeuille · mis à jour",
    h1: "Terminé. Vos crédits bonus sont dans la console.",
    lead: "Ouvrez le tableau de bord et utilisez-les. Rien d'autre à confirmer sur ce reçu.",
    cta: "Ouvrir la console",
    legal: "© {y} XAI Monitor.",
  },
};

COPY.it = {
  brand: "XAI MONITOR",
  brandSub: "Portafoglio console",
  session: "Sessione live",
  ticketPaid: "Ricarica crediti",
  ticketPaidStatus: "Applicata",
  priceTag: "Extra",
  priceFine: "Un tocco · stessa carta",
    gateCap: "Preparazione del tuo pagamento in un tocco…",
    loading: { title: "Preparazione del tuo bonus", s1: "Ricarica confermata", s2: "Autorizzazione 1-tocco", s3: "Riservo il tuo pacchetto", ready: "Pronto — tocca per raddoppiare" },
  trust: ["Stessa carta · un tocco", "Senza modulo", "I crediti non scadono"],
  legal: "© {y} XAI Monitor. Extra portafoglio · pagamento in un clic.",
  offers: [
    {
      name: "Boost Console — Crediti Extra",
      capi: "Console Boost 1 - Extra Credits",
      stamp: "Pacchetto\nuguale",
      kicker: "Portafoglio · appena accreditato",
      h1: "La tua ricarica è arrivata. Raddoppiala prima che questa ricevuta si chiuda.",
      lead: "La carta che hai appena usato è ancora autorizzata. Un tocco aggiunge un pacchetto uguale allo stesso portafoglio — senza modulo, crediti subito e senza scadenza.",
      item: "Pacchetto di crediti uguale",
      meta: "2× saldo · istantaneo · non scade",
      yes: "Sì — raddoppia i miei crediti ora",
      no: "No, tengo solo questa ricarica",
      bullets: ["Lo stesso pacchetto appena comprato — raddoppiato", "Arriva nel portafoglio all'istante", "I crediti non scadono"],
      loss: "Se salti, il prossimo pacchetto è a prezzo pieno su un pagamento separato.",
      social: "412 acquirenti hanno raddoppiato i crediti qui oggi.",
    },
    {
      name: "Boost Console — Dossier Completo",
      capi: "Console Boost 2 - Full Dossier",
      stamp: "Dossier\ncompleto",
      kicker: "Dossier · parziale",
      h1: "Mezzo caso è peggio di nessuno. Sblocca il resto.",
      lead: "I crediti che hai appena comprato possono aprire identità, fughe di dati, cronologia e livelli IA in una volta sola — invece di rilasciarli uno a uno.",
      item: "Sblocco del dossier completo",
      meta: "Ogni livello · un addebito · stesso portafoglio",
      yes: "Sì — sblocca il dossier completo",
      no: "Resto sul report parziale",
      bullets: ["Identità, fughe, cronologia e IA — tutto aperto", "Un addebito invece di pagare livello per livello", "Pronto da leggere nella console in pochi minuti"],
      loss: "Lascialo bloccato e vedrai solo un frammento del caso.",
      social: "9 su 10 sbloccano il dossier completo qui.",
    },
    {
      name: "Boost Console — Coda Immediata",
      capi: "Console Boost 3 - Instant Queue",
      stamp: "Salta\ncoda",
      kicker: "Coda · in attesa",
      h1: "Il tuo report è in fila. Saltala. Finisci ora.",
      lead: "I crediti di accelerazione ti portano in testa. L'analisi arriva appena è pronta — senza aggiornare, senza aspettare.",
      item: "Salto coda immediato",
      meta: "In testa · stessa carta · un tocco",
      yes: "Sì — finisci il mio report ora",
      no: "Aspetto nella coda normale",
      bullets: ["Passa davanti a tutti in fila", "Il report arriva appena è pronto", "Senza aggiornare, senza attese"],
      loss: "Nella coda normale può volerci ore.",
      social: "287 report hanno saltato la coda nell'ultima ora.",
    },
    {
      name: "Boost Console — Passata Furtiva",
      capi: "Console Boost 4 - Stealth Run",
      stamp: "Passata\nfurtiva",
      kicker: "Furtivo · disponibile",
      h1: "Fai una seconda passata che non noteranno mai.",
      lead: "Stesso bersaglio. Crediti extra. Zero rumore in più. Una scansione discreta mentre il primo report è ancora caldo.",
      item: "Passata furtiva extra",
      meta: "Silenziosa · stesso bersaglio · senza rumore",
      yes: "Sì — esegui una passata furtiva",
      no: "Una passata basta",
      bullets: ["Una seconda scansione silenziosa sullo stesso bersaglio", "Dal suo lato non compare nulla in più", "Gira mentre il primo report è ancora caldo"],
      loss: "Se la perdi, hai una sola istantanea — non il quadro completo.",
      social: "1 acquirente su 3 aggiunge una passata furtiva.",
    },
    {
      name: "Boost Console — Avvisi Live",
      capi: "Console Boost 5 - Live Alerts",
      stamp: "Avvisi\nlive",
      kicker: "Monitor · offline",
      h1: "Non aspettare di controllare. Ricevi un avviso quando qualcosa si muove.",
      lead: "I crediti di avviso sorvegliano la console per te. E-mail e notifica in-app nel secondo in cui arriva attività.",
      item: "Avvisi live",
      meta: "Console + e-mail · notifica istantanea",
      yes: "Sì — attiva gli avvisi live",
      no: "Controllo la console da solo",
      bullets: ["Avvisato nel secondo in cui qualcosa si muove", "E-mail + app, giorno e notte", "Nulla sfugge mentre sei via"],
      loss: "Senza, lo scopri solo quando capita di controllare.",
      social: "La maggior parte attiva gli avvisi proprio qui.",
    },
    {
      name: "Boost Console — Secondo Bersaglio",
      capi: "Console Boost 6 - Second Target",
      stamp: "Secondo\ncaso",
      kicker: "Caso · posto libero",
      h1: "Una ricarica. Due indagini.",
      lead: "Apri un secondo caso completo — un altro numero, un altro dossier — addebitato sulla carta già autorizzata.",
      item: "Secondo bersaglio",
      meta: "Nuovo caso · analisi completa · stesso portafoglio",
      yes: "Sì — apri un secondo caso",
      no: "Un bersaglio basta",
      bullets: ["Un secondo caso intero — nuovo numero, nuovo dossier", "Addebitato sulla carta già in archivio", "Porta avanti le due indagini in parallelo"],
      loss: "Se lo apri dopo, è prezzo pieno su un nuovo pagamento.",
      social: "218 secondi casi aperti questa settimana.",
    },
    {
      name: "Boost Console — LIA Illimitata",
      capi: "Console Boost 7 - LIA Unlimited",
      stamp: "LIA\naperta",
      kicker: "LIA · limitata",
      h1: "Chiedi tutto a LIA. Non fermarti a metà conversazione.",
      lead: "Un pacchetto di messaggi LIA e revisioni del diario perché l'IA resti aperta quando finiscono i crediti che hai appena comprato.",
      item: "Pacchetto messaggi LIA",
      meta: "Continua a chiedere · revisioni del diario incluse",
      yes: "Sì — tieni LIA attiva",
      no: "Mi fermo quando finiscono i messaggi",
      bullets: ["Continua a chiedere a LIA senza stop", "Revisioni del diario incluse", "Il coach IA resta aperto"],
      loss: "Se finisci a metà risposta, il filo si perde.",
      social: "Chi chiede di più tiene LIA illimitata.",
    },
  ],
  ty: {
    title: "I crediti sono nel tuo portafoglio",
    stamp: "Pagato",
    kicker: "Portafoglio · aggiornato",
    h1: "Fatto. I tuoi crediti extra sono nella console.",
    lead: "Apri la dashboard e usali. Niente altro da confermare su questa ricevuta.",
    cta: "Apri la console",
    legal: "© {y} XAI Monitor.",
  },
};

COPY.de = {
  brand: "XAI MONITOR",
  brandSub: "Konsolen-Wallet",
  session: "Sitzung live",
  ticketPaid: "Guthaben-Aufladung",
  ticketPaidStatus: "Angewendet",
  priceTag: "Extra",
  priceFine: "Ein Tipp · gleiche Karte",
  gateCap: "Ihr Ein-Tipp-Checkout wird vorbereitet…",
    loading: { title: "Bonus wird vorbereitet", s1: "Aufladung bestätigt", s2: "Ein-Tipp wird autorisiert", s3: "Paket wird reserviert", ready: "Bereit — tippen zum Verdoppeln" },
  trust: ["Gleiche Karte · ein Tipp", "Ohne Formular", "Guthaben verfällt nie"],
  legal: "© {y} XAI Monitor. Wallet-Extra · Ein-Klick-Checkout.",
  offers: [
    {
      name: "Konsolen-Boost — Extra-Guthaben",
      capi: "Console Boost 1 - Extra Credits",
      stamp: "Gleiches\nPaket",
      kicker: "Wallet · gerade gutgeschrieben",
      h1: "Ihre Aufladung ist da. Verdoppeln Sie sie, bevor dieser Beleg schließt.",
      lead: "Die Karte, die Sie gerade genutzt haben, ist noch autorisiert. Ein Tipp fügt ein gleiches Paket zur selben Wallet hinzu — ohne Formular, Guthaben sofort und ohne Ablauf.",
      item: "Gleiches Guthaben-Paket",
      meta: "2× Guthaben · sofort · verfällt nie",
      yes: "Ja — mein Guthaben jetzt verdoppeln",
      no: "Nein, nur diese Aufladung behalten",
      bullets: ["Das gleiche Paket, das Sie gerade gekauft haben — verdoppelt", "Landet sofort in Ihrer Wallet", "Guthaben verfällt nie"],
      loss: "Überspringen Sie es, kostet das nächste Paket den vollen Preis in einem separaten Checkout.",
      social: "412 Käufer haben ihr Guthaben heute hier verdoppelt.",
    },
    {
      name: "Konsolen-Boost — Komplettes Dossier",
      capi: "Console Boost 2 - Full Dossier",
      stamp: "Komplettes\nDossier",
      kicker: "Dossier · teilweise",
      h1: "Ein halber Fall ist schlimmer als keiner. Schalten Sie den Rest frei.",
      lead: "Das Guthaben, das Sie gerade gekauft haben, kann Identität, Leaks, Timeline und KI-Ebenen in einem Zug öffnen — statt sie einzeln zu liefern.",
      item: "Freischaltung des kompletten Dossiers",
      meta: "Jede Ebene · eine Abbuchung · gleiche Wallet",
      yes: "Ja — komplettes Dossier freischalten",
      no: "Ich bleibe beim Teilbericht",
      bullets: ["Identität, Leaks, Timeline & KI — alles geöffnet", "Eine Abbuchung statt Ebene für Ebene zu zahlen", "In Minuten in der Konsole lesbar"],
      loss: "Bleibt es gesperrt, sehen Sie nur einen Ausschnitt des Falls.",
      social: "9 von 10 schalten hier das komplette Dossier frei.",
    },
    {
      name: "Konsolen-Boost — Sofort-Warteschlange",
      capi: "Console Boost 3 - Instant Queue",
      stamp: "Schlange\nüberholen",
      kicker: "Warteschlange · wartend",
      h1: "Ihr Bericht steht an. Überholen Sie. Jetzt fertigstellen.",
      lead: "Beschleunigungs-Guthaben bringt Sie nach vorn. Die Analyse kommt, sobald sie fertig ist — kein Neuladen, kein Warten.",
      item: "Sofortiges Überholen der Schlange",
      meta: "Ganz vorn · gleiche Karte · ein Tipp",
      yes: "Ja — meinen Bericht jetzt fertigstellen",
      no: "Ich warte in der normalen Schlange",
      bullets: ["Ziehen Sie an allen in der Schlange vorbei", "Der Bericht kommt, sobald er fertig ist", "Kein Neuladen, kein Warten"],
      loss: "In der normalen Schlange kann es Stunden dauern.",
      social: "287 Berichte haben in der letzten Stunde die Schlange überholt.",
    },
    {
      name: "Konsolen-Boost — Stealth-Lauf",
      capi: "Console Boost 4 - Stealth Run",
      stamp: "Stealth\nLauf",
      kicker: "Stealth · verfügbar",
      h1: "Starten Sie einen zweiten Lauf, den niemand bemerkt.",
      lead: "Gleiches Ziel. Extra-Guthaben. Null zusätzlicher Lärm. Ein diskreter Durchlauf, solange der erste Bericht noch warm ist.",
      item: "Extra Stealth-Lauf",
      meta: "Lautlos · gleiches Ziel · kein Lärm",
      yes: "Ja — einen Stealth-Lauf starten",
      no: "Ein Lauf reicht",
      bullets: ["Ein zweiter lautloser Durchlauf am gleichen Ziel", "Auf seiner Seite taucht nichts Zusätzliches auf", "Läuft, solange der erste Bericht noch warm ist"],
      loss: "Verpassen Sie ihn, haben Sie nur eine Momentaufnahme — nicht das ganze Bild.",
      social: "1 von 3 Käufern fügt einen Stealth-Lauf hinzu.",
    },
    {
      name: "Konsolen-Boost — Live-Warnungen",
      capi: "Console Boost 5 - Live Alerts",
      stamp: "Live\nWarnungen",
      kicker: "Monitor · offline",
      h1: "Warten Sie nicht mit dem Nachsehen. Werden Sie benachrichtigt, wenn sich etwas bewegt.",
      lead: "Warn-Guthaben überwacht die Konsole für Sie. E-Mail und In-App-Hinweis in der Sekunde, in der Aktivität auftritt.",
      item: "Live-Warnungen",
      meta: "Konsole + E-Mail · sofortiger Hinweis",
      yes: "Ja — Live-Warnungen aktivieren",
      no: "Ich sehe selbst in der Konsole nach",
      bullets: ["Benachrichtigt in der Sekunde, in der sich etwas bewegt", "E-Mail + App, Tag und Nacht", "Nichts entgeht Ihnen, während Sie weg sind"],
      loss: "Ohne das erfahren Sie es nur, wenn Sie zufällig nachsehen.",
      social: "Die meisten aktivieren die Warnungen genau hier.",
    },
    {
      name: "Konsolen-Boost — Zweites Ziel",
      capi: "Console Boost 6 - Second Target",
      stamp: "Zweiter\nFall",
      kicker: "Fall · Platz frei",
      h1: "Eine Aufladung. Zwei Ermittlungen.",
      lead: "Öffnen Sie einen zweiten kompletten Fall — eine andere Nummer, ein anderes Dossier — abgebucht von der bereits autorisierten Karte.",
      item: "Zweites Ziel",
      meta: "Neuer Fall · kompletter Lauf · gleiche Wallet",
      yes: "Ja — einen zweiten Fall öffnen",
      no: "Ein Ziel reicht",
      bullets: ["Ein ganzer zweiter Fall — neue Nummer, neues Dossier", "Abgebucht von der bereits hinterlegten Karte", "Führen Sie beide Ermittlungen parallel"],
      loss: "Später gestartet, kostet er den vollen Preis in einem neuen Checkout.",
      social: "218 zweite Fälle diese Woche eröffnet.",
    },
    {
      name: "Konsolen-Boost — LIA Unbegrenzt",
      capi: "Console Boost 7 - LIA Unlimited",
      stamp: "LIA\noffen",
      kicker: "LIA · begrenzt",
      h1: "Fragen Sie LIA alles. Brechen Sie nicht mitten im Gespräch ab.",
      lead: "Ein Paket LIA-Nachrichten und Tagebuch-Auswertungen, damit die KI offen bleibt, wenn das gerade gekaufte Guthaben zur Neige geht.",
      item: "LIA-Nachrichtenpaket",
      meta: "Weiter fragen · Tagebuch-Auswertungen inklusive",
      yes: "Ja — LIA am Reden halten",
      no: "Ich höre auf, wenn die Nachrichten alle sind",
      bullets: ["Fragen Sie LIA ohne Abbruch weiter", "Tagebuch-Auswertungen inklusive", "Der KI-Coach bleibt offen"],
      loss: "Geht es mitten in der Antwort aus, ist der Verlauf weg.",
      social: "Die Vielfrager halten LIA unbegrenzt.",
    },
  ],
  ty: {
    title: "Das Guthaben ist in Ihrer Wallet",
    stamp: "Bezahlt",
    kicker: "Wallet · aktualisiert",
    h1: "Fertig. Ihr Extra-Guthaben liegt in der Konsole.",
    lead: "Öffnen Sie das Dashboard und nutzen Sie es. Auf diesem Beleg gibt es nichts weiter zu bestätigen.",
    cta: "Konsole öffnen",
    legal: "© {y} XAI Monitor.",
  },
};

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
  es: {
    closesIn: "Cierra en",
    folderTab: "Expediente · abierto",
    layerHead: "Capas del informe",
    layers: [
      { name: "Usuario e identidad", st: "abierto", open: true },
      { name: "Datos filtrados y brechas", st: "bloqueado", open: false },
      { name: "Cronología de actividad", st: "bloqueado", open: false },
      { name: "Capa de comportamiento IA", st: "bloqueado", open: false },
    ],
    queueNow: "Atendiendo",
    queueYou: "Tu turno",
    queueAhead: "delante de ti",
    classified: "Confidencial",
    barcodeCap: "Pase extra · sin registro · mismo objetivo",
    liveHead: "Monitor en vivo · desactivado",
    feed: [
      { t: "ahora", txt: "El monitoreo está <strong>apagado</strong> — nada se está vigilando." },
      { t: "—", muted: true },
      { t: "—", muted: true },
    ],
    caseA: "Caso A",
    caseAstatus: "En curso",
    caseOpen: "Lugar libre",
    caseAdd: "Abrir caso B",
    chatYou: "¿Y qué encontraste?",
    chatLia: "Veo el patrón formándose, pero me quedé sin créditos de mensaje para terminar —",
    chatLock: "LIA en pausa · sin créditos",
  },
  fr: {
    closesIn: "Ferme dans",
    folderTab: "Dossier · ouvert",
    layerHead: "Couches du rapport",
    layers: [
      { name: "Identifiant et identité", st: "ouvert", open: true },
      { name: "Données fuitées et brèches", st: "verrouillé", open: false },
      { name: "Chronologie d'activité", st: "verrouillé", open: false },
      { name: "Couche de comportement IA", st: "verrouillé", open: false },
    ],
    queueNow: "En cours",
    queueYou: "Votre ticket",
    queueAhead: "devant vous",
    classified: "Confidentiel",
    barcodeCap: "Passage extra · non journalisé · même cible",
    liveHead: "Moniteur en direct · hors ligne",
    feed: [
      { t: "maintenant", txt: "La surveillance est <strong>désactivée</strong> — rien n'est surveillé." },
      { t: "—", muted: true },
      { t: "—", muted: true },
    ],
    caseA: "Dossier A",
    caseAstatus: "En cours",
    caseOpen: "Place libre",
    caseAdd: "Ouvrir le dossier B",
    chatYou: "Alors, qu'as-tu trouvé ?",
    chatLia: "Je vois le schéma se former, mais je n'ai plus de crédits de message pour finir —",
    chatLock: "LIA en pause · plus de crédits",
  },
  it: {
    closesIn: "Chiude tra",
    folderTab: "Fascicolo · aperto",
    layerHead: "Livelli del report",
    layers: [
      { name: "Utente e identità", st: "aperto", open: true },
      { name: "Dati trapelati e violazioni", st: "bloccato", open: false },
      { name: "Cronologia attività", st: "bloccato", open: false },
      { name: "Livello comportamento IA", st: "bloccato", open: false },
    ],
    queueNow: "In servizio",
    queueYou: "Il tuo numero",
    queueAhead: "davanti a te",
    classified: "Riservato",
    barcodeCap: "Passata extra · non registrata · stesso bersaglio",
    liveHead: "Monitor live · offline",
    feed: [
      { t: "ora", txt: "Il monitoraggio è <strong>spento</strong> — nulla è sotto osservazione." },
      { t: "—", muted: true },
      { t: "—", muted: true },
    ],
    caseA: "Caso A",
    caseAstatus: "In corso",
    caseOpen: "Posto libero",
    caseAdd: "Apri caso B",
    chatYou: "Allora, cosa hai trovato?",
    chatLia: "Vedo lo schema formarsi, ma ho finito i crediti messaggio per completare —",
    chatLock: "LIA in pausa · crediti esauriti",
  },
  de: {
    closesIn: "Schließt in",
    folderTab: "Fallakte · offen",
    layerHead: "Bericht-Ebenen",
    layers: [
      { name: "Benutzername und Identität", st: "offen", open: true },
      { name: "Geleakte Daten und Lecks", st: "gesperrt", open: false },
      { name: "Aktivitäts-Timeline", st: "gesperrt", open: false },
      { name: "KI-Verhaltensebene", st: "gesperrt", open: false },
    ],
    queueNow: "Jetzt dran",
    queueYou: "Ihre Nummer",
    queueAhead: "vor Ihnen",
    classified: "Vertraulich",
    barcodeCap: "Extra-Lauf · nicht protokolliert · gleiches Ziel",
    liveHead: "Live-Monitor · offline",
    feed: [
      { t: "jetzt", txt: "Die Überwachung ist <strong>aus</strong> — nichts wird beobachtet." },
      { t: "—", muted: true },
      { t: "—", muted: true },
    ],
    caseA: "Fall A",
    caseAstatus: "Läuft",
    caseOpen: "Freier Platz",
    caseAdd: "Fall B öffnen",
    chatYou: "Und, was hast du gefunden?",
    chatLia: "Ich sehe das Muster entstehen, aber meine Nachrichten-Credits sind alle, um fertig zu werden —",
    chatLock: "LIA pausiert · keine Credits",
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
  <link rel="stylesheet" href="../ledger.css?v=8">
</head>
<body class="theme-cu${n}" data-next="${next}">
  <div class="cu-load" id="cuLoad">
    <div class="cu-load-card">
      <div class="cu-load-brand">${esc(locale.brand)} · ${esc(locale.brandSub)}</div>
      <div class="cu-load-title" id="cuLoadTitle" data-ready="${esc(locale.loading.ready)}">${esc(locale.loading.title)}</div>
      <ul class="cu-load-steps">
        <li data-step="1"><i></i><span>${esc(locale.loading.s1)}</span></li>
        <li data-step="2"><i></i><span>${esc(locale.loading.s2)}</span></li>
        <li data-step="3"><i></i><span>${esc(locale.loading.s3)}</span></li>
      </ul>
      <div class="cu-load-bar"><div class="cu-load-fill"></div></div>
    </div>
  </div>
  <div class="desk">
${docArticle(lang, n, o, locale, L)}
  </div>
  <script>
    document.getElementById("year").textContent = new Date().getFullYear();
    var w = document.getElementById("when"); if (w) w.textContent = new Date().toLocaleString();
    // Failsafe: se o controlador (ledger-mode.js) não carregar, nunca prender o
    // comprador na tela de loading — revela a oferta após 14s no pior caso.
    setTimeout(function () { var o = document.getElementById("cuLoad"); if (o && !o.classList.contains("is-done")) o.classList.add("is-done"); }, 14000);
  </script>
  <script src="../polyfills.js?v=8.0"></script>
  <script src="../ledger-mode.js?v=9"></script>
  <script src="../upsell-tracking.js?v=3.1"></script>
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
  <link rel="stylesheet" href="../ledger.css?v=8">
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
  <script src="../upsell-tracking.js?v=3.1"></script>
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

const lines = [
  "# Cadeia pós-crédito (cu1–cu7)",
  "",
  "Base: `https://go.zappdetect.com`",
  "",
  "## URL ÚNICA (autodetecta o idioma) — usar estas no PerfectPay",
  "",
  "Uma URL por passo serve os 6 idiomas. O idioma é resolvido no servidor por:",
  "`?lang=` → email (locale escolhido no console) → cookie → geo-IP → navegador → EN.",
  "O idioma resolvido fica num cookie, então cu1→cu7 herdam sem repetir.",
  "",
];
for (let n = 1; n <= 7; n++) {
  lines.push(`- **cu${n}**  https://go.zappdetect.com/credits/upsell/cu${n}/`);
}
lines.push(`- **thankyou**  https://go.zappdetect.com/credits/upsell/thankyou/`);
lines.push("");
lines.push("No produto de RECARGA (que é por idioma) você pode semear o idioma com");
lines.push("`?lang=pt` — mas normalmente não precisa: o email do comprador já resolve.");
lines.push("");
lines.push("---");
lines.push("");
lines.push("## URLs diretas por idioma (legado / compatibilidade)");
lines.push("");
for (const lang of LANGS) {
  const locale = COPY[lang] || COPY.en;
  lines.push(`### ${lang.toUpperCase()}`);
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
