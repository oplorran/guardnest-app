/**
 * Clone Insta upsell (up1–up7) into /credits-{lang}/upsell/cu1–cu7
 * with new slugs, names and offer headlines. Layout/CSS/JS stay the same.
 */
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, "..");
const SRC = path.join(ROOT, "public", "insta-stalker");
const DEST = path.join(ROOT, "public", "credits");
const CONSOLE = "https://stalker.xaimonitor.com/dashboard";

const LANGS = ["en", "es", "pt", "fr", "it", "de"];

/** n = 1..7 */
const OFFERS = {
  en: [
    { name: "Console Boost — Extra Credits", headline: "You just recharged. Double your credits now — one tap.", desc: "Add the next credit pack to your console. Credits apply instantly and never expire." },
    { name: "Console Boost — Full Dossier", headline: "Unlock every layer of the investigation in one go.", desc: "Credits to reveal the full dossier — identity, leaks, timeline and AI layers." },
    { name: "Console Boost — Instant Queue", headline: "Skip the queue. Your report finishes now.", desc: "Accelerate credits: jump the wait and get the analysis the moment it's ready." },
    { name: "Console Boost — Stealth Run", headline: "Run a second pass they will never notice.", desc: "Credits for a discreet extra analysis — no extra noise, same target." },
    { name: "Console Boost — Live Alerts", headline: "Don't wait to check. Get pinged when something moves.", desc: "Credits for live monitoring alerts in the console and by email." },
    { name: "Console Boost — Second Target", headline: "One recharge. Two investigations.", desc: "Credits to start a second full case — another number, another dossier." },
    { name: "Console Boost — LIA Unlimited", headline: "Ask LIA everything. Don't stop mid-conversation.", desc: "A pack of LIA messages and diary reviews so the AI coach stays open." },
  ],
  es: [
    { name: "Impulso Consola — Créditos Extra", headline: "Ya recargaste. Duplica tus créditos ahora — un toque.", desc: "Suma el siguiente paquete de créditos. Se aplican al instante y no vencen." },
    { name: "Impulso Consola — Dossier Completo", headline: "Desbloquea todas las capas de la investigación de una vez.", desc: "Créditos para revelar el dossier entero: identidad, filtraciones, línea de tiempo e IA." },
    { name: "Impulso Consola — Cola Instantánea", headline: "Salta la cola. Tu informe termina ahora.", desc: "Créditos de aceleración: evita la espera y recibe el análisis al instante." },
    { name: "Impulso Consola — Modo Sigilo", headline: "Haz una segunda pasada que nadie note.", desc: "Créditos para un análisis extra discreto — el mismo objetivo, sin ruido." },
    { name: "Impulso Consola — Alertas en Vivo", headline: "Que te avisen cuando algo se mueva.", desc: "Créditos de monitoreo en vivo en la consola y por email." },
    { name: "Impulso Consola — Segundo Objetivo", headline: "Una recarga. Dos investigaciones.", desc: "Créditos para abrir un segundo caso completo." },
    { name: "Impulso Consola — LIA Ilimitada", headline: "Pregúntale todo a LIA. No cortes a medias.", desc: "Paquete de mensajes LIA y reseñas del diario." },
  ],
  pt: [
    { name: "Impulso Console — Créditos Extra", headline: "Você acabou de recarregar. Dobre os créditos agora — um toque.", desc: "Some o próximo pacote de créditos. Entram na hora e não expiram." },
    { name: "Impulso Console — Dossiê Completo", headline: "Desbloqueie todas as camadas da investigação de uma vez.", desc: "Créditos para revelar o dossiê inteiro: identidade, vazamentos, linha do tempo e IA." },
    { name: "Impulso Console — Fila Instantânea", headline: "Pule a fila. Seu relatório termina agora.", desc: "Créditos de aceleração: sem espera, análise na hora." },
    { name: "Impulso Console — Modo Furtivo", headline: "Faça uma segunda passagem que ninguém perceba.", desc: "Créditos para uma análise extra discreta — mesmo alvo, sem ruído." },
    { name: "Impulso Console — Alertas ao Vivo", headline: "Receba o aviso quando algo se mover.", desc: "Créditos de monitoramento ao vivo no console e no e-mail." },
    { name: "Impulso Console — Segundo Alvo", headline: "Uma recarga. Duas investigações.", desc: "Créditos para abrir um segundo caso completo." },
    { name: "Impulso Console — LIA Ilimitada", headline: "Pergunte tudo à LIA. Não pare no meio.", desc: "Pacote de mensagens LIA e reviews do diário." },
  ],
  fr: [
    { name: "Boost Console — Crédits Extra", headline: "Tu viens de recharger. Double tes crédits maintenant — un tap.", desc: "Ajoute le pack de crédits suivant. Crédités tout de suite, sans expiration." },
    { name: "Boost Console — Dossier Complet", headline: "Débloque toutes les couches de l'enquête d'un coup.", desc: "Crédits pour révéler le dossier entier : identité, fuites, frise et IA." },
    { name: "Boost Console — File Instantanée", headline: "Saute la file. Ton rapport se termine maintenant.", desc: "Crédits d'accélération : plus d'attente." },
    { name: "Boost Console — Mode Furtif", headline: "Fais un second passage qu'ils ne verront pas.", desc: "Crédits pour une analyse extra discrète." },
    { name: "Boost Console — Alertes Live", headline: "Sois prévenu dès que quelque chose bouge.", desc: "Crédits de monitoring live dans la console et par e-mail." },
    { name: "Boost Console — Seconde Cible", headline: "Une recharge. Deux enquêtes.", desc: "Crédits pour ouvrir un second dossier complet." },
    { name: "Boost Console — LIA Illimitée", headline: "Pose toutes tes questions à LIA.", desc: "Pack de messages LIA et revues du journal." },
  ],
  it: [
    { name: "Boost Console — Crediti Extra", headline: "Hai appena ricaricato. Raddoppia i crediti ora — un tap.", desc: "Aggiungi il prossimo pacchetto. I crediti arrivano subito e non scadono." },
    { name: "Boost Console — Dossier Completo", headline: "Sblocca tutti i livelli dell'indagine in un colpo.", desc: "Crediti per rivelare il dossier intero." },
    { name: "Boost Console — Coda Istantanea", headline: "Salta la coda. Il report finisce ora.", desc: "Crediti di accelerazione: niente attesa." },
    { name: "Boost Console — Modalità Stealth", headline: "Fai un secondo passaggio che non noteranno.", desc: "Crediti per un'analisi extra discreta." },
    { name: "Boost Console — Avvisi Live", headline: "Fatti avvisare quando qualcosa si muove.", desc: "Crediti di monitoraggio live nella console e via email." },
    { name: "Boost Console — Secondo Bersaglio", headline: "Una ricarica. Due indagini.", desc: "Crediti per aprire un secondo caso completo." },
    { name: "Boost Console — LIA Illimitata", headline: "Chiedi tutto a LIA. Non fermarti a metà.", desc: "Pacchetto di messaggi LIA e review del diario." },
  ],
  de: [
    { name: "Console Boost — Extra-Credits", headline: "Du hast gerade aufgeladen. Verdoppelt die Credits jetzt — ein Tipp.", desc: "Nächstes Credit-Paket. Sofort gutgeschrieben, kein Ablauf." },
    { name: "Console Boost — Komplettes Dossier", headline: "Schalte alle Ebenen der Ermittlung auf einmal frei.", desc: "Credits für das volle Dossier." },
    { name: "Console Boost — Sofort-Warteschlange", headline: "Überspringe die Warteschlange. Dein Report ist jetzt fertig.", desc: "Accelerate-Credits: keine Wartezeit." },
    { name: "Console Boost — Tarnmodus", headline: "Zweiter Durchlauf, den niemand merkt.", desc: "Credits für eine diskrete Extra-Analyse." },
    { name: "Console Boost — Live-Alerts", headline: "Werde benachrichtigt, sobald sich etwas bewegt.", desc: "Credits für Live-Monitoring in der Console und per E-Mail." },
    { name: "Console Boost — Zweites Ziel", headline: "Eine Aufladung. Zwei Ermittlungen.", desc: "Credits für einen zweiten vollständigen Fall." },
    { name: "Console Boost — LIA Unlimited", headline: "Frag LIA alles. Hör nicht mittendrin auf.", desc: "Paket aus LIA-Nachrichten und Tagebuch-Reviews." },
  ],
};

const TY = {
  en: { title: "Console Boost — Credits are ready", h2: "Your extra credits are in the console" },
  es: { title: "Impulso Consola — Tus créditos están listos", h2: "Tus créditos extra ya están en la consola" },
  pt: { title: "Impulso Console — Seus créditos estão prontos", h2: "Seus créditos extra já estão no console" },
  fr: { title: "Boost Console — Tes crédits sont prêts", h2: "Tes crédits extra sont dans la console" },
  it: { title: "Boost Console — I crediti sono pronti", h2: "I crediti extra sono già nella console" },
  de: { title: "Console Boost — Credits sind bereit", h2: "Deine Extra-Credits sind in der Console" },
};

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

function rewritePaths(s) {
  let t = s;
  for (let n = 7; n >= 1; n--) {
    t = t.replaceAll(`/up${n}/`, `/cu${n}/`);
    t = t.replaceAll(`../up${n}/`, `../cu${n}/`);
    t = t.replaceAll(`'/up${n}/'`, `'/cu${n}/'`);
    t = t.replaceAll(`"/up${n}/"`, `"/cu${n}/"`);
  }
  t = t.replace(
    /if \(path\.includes\('\/up(\d)\/'\)\) return \1;/g,
    "if (path.includes('/cu$1/') || path.includes('/up$1/')) return $1;",
  );
  return t;
}

function patchIndex(html, lang, n) {
  const o = OFFERS[lang][n - 1];
  const capi = `Console Boost ${n} - ${o.name.split("—")[1].trim()}`;
  let h = html;
  h = h.replace(/<title>[^<]*<\/title>/, `<title>${o.name}</title>`);
  h = h.replace(/<meta name="description" content="[^"]*"/, `<meta name="description" content="${o.desc.replace(/"/g, "&quot;")}"`);
  h = h.replace(/FacebookCAPI\.init\('[^']*'\)/, `FacebookCAPI.init('${capi}')`);
  h = h.replace(/<h1 class="headline">[^<]*<\/h1>/, `<h1 class="headline">${o.headline}</h1>`);
  h = h.replace(/<h2 class="product-name">[^<]*<\/h2>/, `<h2 class="product-name">${o.name}</h2>`);
  return h;
}

function patchThankyou(html, lang) {
  const t = TY[lang];
  let h = html;
  h = h.replace(/<title>[^<]*<\/title>/, `<title>${t.title}</title>`);
  h = h.replace(/Gram Detect/g, "Console Boost");
  h = h.replace(/Gram Esp[ií]a/gi, "Impulso Consola");
  h = h.replace(/Gram Espion/gi, "Boost Console");
  h = h.replace(/Gram Espião/gi, "Impulso Console");
  h = h.replace(/Gram Spia/gi, "Boost Console");
  h = h.replace(/Gram Späher/gi, "Console Boost");
  if (!h.includes(CONSOLE)) {
    h = h.replace(
      /<div class="support-section">/,
      `<p style="text-align:center;margin:24px 0"><a href="${CONSOLE}" style="display:inline-block;padding:14px 22px;border-radius:10px;background:#7c3aed;color:#fff;font-weight:700;text-decoration:none">Open console</a></p>\n        <div class="support-section">`,
    );
  }
  return h;
}

if (fs.existsSync(DEST)) fs.rmSync(DEST, { recursive: true });

for (const lang of LANGS) {
  const from = path.join(SRC, lang, "upsell");
  const to = path.join(DEST, lang, "upsell");
  fs.cpSync(from, to, { recursive: true });
  for (let n = 1; n <= 7; n++) {
    const oldD = path.join(to, `up${n}`);
    const newD = path.join(to, `cu${n}`);
    if (fs.existsSync(oldD)) fs.renameSync(oldD, newD);
  }
  for (const file of walk(to)) {
    const ext = path.extname(file);
    if (![".html", ".js", ".css"].includes(ext)) continue;
    let s = fs.readFileSync(file, "utf8");
    s = rewritePaths(s);
    const base = path.basename(file);
    const parent = path.basename(path.dirname(file));
    if (base === "index.html" && /^cu[1-7]$/.test(parent)) {
      s = patchIndex(s, lang, Number(parent.slice(2)));
    }
    if (base === "index.html" && parent === "thankyou") {
      s = patchThankyou(s, lang);
    }
    fs.writeFileSync(file, s);
  }
}

const lines = ["# Cadeia pós-crédito (cu1–cu7)", "", "Base: `https://go.zappdetect.com`", ""];
for (const lang of LANGS) {
  lines.push(`## ${lang.toUpperCase()}`);
  OFFERS[lang].forEach((o, i) => {
    const n = i + 1;
    lines.push(`- **cu${n}** — ${o.name}`);
    lines.push(`  https://go.zappdetect.com/credits-${lang}/upsell/cu${n}/`);
  });
  lines.push(`- **thankyou**`);
  lines.push(`  https://go.zappdetect.com/credits-${lang}/upsell/thankyou/`);
  lines.push("");
}
fs.writeFileSync(path.join(DEST, "URLS.md"), lines.join("\n"));
console.log("generated", DEST);
console.log(lines.join("\n"));
