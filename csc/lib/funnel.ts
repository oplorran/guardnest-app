import { affAtual, comAff } from "./aff";
import { parametro } from "./params";
import { getVisitorId } from "./visitor";

export type Answers = Record<string, string | number>;

export type FunnelState = {
  firstName: string;
  target: number;
  answers: Answers;
  score: number;
  tier: PriceTier;
  balance: number;
  plan: string | null;
  multiplier: string | null;
  startedAt: number;
};

export type PriceTier = "17" | "27" | "47" | "67" | "97";

/**
 * Checkout único de front-end (Paggins). O preço é resolvido no checkout, então
 * as cinco faixas do quiz apontam para o mesmo link, cheio ou reduzido.
 */
export const FRONT_CHECKOUT = "https://go.centerpag.com/PPU38CQIEA9?upsell=true";

export const CHECKOUTS: Record<PriceTier, { full: string; down: string }> = {
  "17": { full: FRONT_CHECKOUT, down: FRONT_CHECKOUT },
  "27": { full: FRONT_CHECKOUT, down: FRONT_CHECKOUT },
  "47": { full: FRONT_CHECKOUT, down: FRONT_CHECKOUT },
  "67": { full: FRONT_CHECKOUT, down: FRONT_CHECKOUT },
  "97": { full: FRONT_CHECKOUT, down: FRONT_CHECKOUT },
};

/** Upgrade VIP vendido dentro da área de membros (card do perfil). */
export const VIP_CHECKOUT = "https://go.centerpag.com/PPU38CQIFIM?upsell=true";

export const TIER_PRICE: Record<PriceTier, number> = { "17": 17, "27": 27, "47": 47, "67": 67, "97": 97 };
export const TIER_DOWN: Record<PriceTier, number> = { "17": 9.9, "27": 14.9, "47": 24.9, "67": 34.9, "97": 49.9 };

/**
 * Upsells 1-CLIQUE (Paggins offers API). Aceite cobra o cartão já salvo na compra
 * do front — sem reinserir dados. O Paggins injeta `acceptUrl`/`declineUrl`
 * (ligados à sessão do pedido) na URL da página de upsell; usamos esses quando
 * presentes e o link fixo abaixo como fallback.
 */
export const UP1_ACCEPT = "https://go.centerpag.com/PPU38CQIEAL?upsell=true"; // $37
export const UP1_DECLINE = "/csc/pay/up2";
export const UP2_ACCEPT = "https://go.centerpag.com/PPU38CQIEAP?upsell=true"; // $24.90
export const UP2_DECLINE = "/csc/pay/up3";
export const UP3_ACCEPT = "https://go.centerpag.com/PPU38CQIEAS?upsell=true"; // $27
export const UP3_DECLINE = "/csc/app/login";

/** Aceite 1-clique: usa o acceptUrl injetado pelo Paggins na URL (sessão do pedido); senão o fixo. */
export function oneClickAccept(fallbackAccept: string): string {
  if (typeof window === "undefined") return fallbackAccept;
  try { return new URLSearchParams(window.location.search).get("acceptUrl") || fallbackAccept; }
  catch { return fallbackAccept; }
}
/** Recusa: usa o declineUrl injetado pelo Paggins; senão o /decline fixo (Paggins avança a cadeia). */
export function oneClickDecline(fallbackDecline: string): string {
  if (typeof window === "undefined") return fallbackDecline;
  try { return new URLSearchParams(window.location.search).get("declineUrl") || fallbackDecline; }
  catch { return fallbackDecline; }
}

/**
 * Plataforma dona do HOST do link. É ela que decide o parâmetro do afiliado:
 * Paggins lê `aff`, PerfectPay lê `ref`/`src`. '' = link interno.
 */
function plataformaDoLink(url: string): "paggins" | "perfectpay" | "" {
  try {
    const h = new URL(url, window.location.origin).hostname.replace(/^www\./, "");
    if (/(^|\.)(paggins\.com|api\.paggins\.com)$/i.test(h)) return "paggins";
    if (/(^|\.)(centerpag\.com|perfectpay\.com\.br)$/i.test(h)) return "perfectpay";
  } catch {
    /* link inválido */
  }
  return "";
}

/** Plataforma dona do formato do código. '' = não identifica plataforma. */
function plataformaDoCodigo(codigo: string): "paggins" | "perfectpay" | "" {
  const c = String(codigo || "").trim().toUpperCase();
  if (/^PPA[0-9A-Z]{3,}$/.test(c)) return "perfectpay";
  if (/^[A-Z]{3,}(?=[A-Z0-9]*[0-9])[A-Z0-9]{2,}$/.test(c)) return "paggins";
  return "";
}

/**
 * Código do afiliado traduzido para a plataforma do destino. Devolve o próprio
 * código quando já é da plataforma do link (sem rede) e o código cru quando a
 * tradução falha — atribuição não pode travar o clique.
 */
export async function codigoParaDestino(url: string): Promise<string> {
  const dono = plataformaDoLink(url);
  const codigo = affAtual() || "";
  if (!dono || !codigo || plataformaDoCodigo(codigo) === dono) return codigo;
  try {
    const base = (process.env.NEXT_PUBLIC_BASE_PATH || "/csc").replace(/\/$/, "");
    const r = await fetch(`${base}/api/checkout/codigo?destino=${dono}&aff=${encodeURIComponent(codigo)}`);
    const d = (await r.json()) as { codigo?: string };
    return (d && d.codigo) || codigo;
  } catch {
    return codigo;
  }
}

/** Saída da chamada: o preço anunciado na VSL é fixo (US$ 29,90), como no original. */
export const BACK_CHECKOUT_FULL = FRONT_CHECKOUT;
export const BACK_CHECKOUT_DOWN = FRONT_CHECKOUT;

/** Produto PerfectPay do front do Cash Club (usado quando o painel força PerfectPay). */
export const FRONT_CHECKOUT_PP = "PPU38CQIEA9";
export const VSL_PRICE = 29.9;

/** Tripwire do artigo `/wt` (US$ 1) — usa o mesmo front-end. */
export const WT_CHECKOUT = FRONT_CHECKOUT;

/** Área de membros de destino depois dos upsells. */
export const MEMBERS_URL = "/csc/app/login";

const KEY = "mc_funnel_v1";

const EMPTY: FunnelState = {
  firstName: "",
  target: 0,
  answers: {},
  score: 0,
  tier: "47",
  balance: 50,
  plan: null,
  multiplier: null,
  startedAt: 0,
};

export function readState(): FunnelState {
  if (typeof window === "undefined") return EMPTY;
  try {
    const raw = sessionStorage.getItem(KEY);
    if (!raw) return EMPTY;
    return { ...EMPTY, ...(JSON.parse(raw) as Partial<FunnelState>) };
  } catch {
    return EMPTY;
  }
}

export function writeState(patch: Partial<FunnelState>) {
  if (typeof window === "undefined") return;
  try {
    const next = { ...readState(), ...patch };
    if (!next.startedAt) next.startedAt = Date.now();
    sessionStorage.setItem(KEY, JSON.stringify(next));
  } catch {}
}

export function resetState() {
  if (typeof window === "undefined") return;
  try {
    sessionStorage.removeItem(KEY);
  } catch {}
}

export function tierFor(score: number): PriceTier {
  if (score >= 9) return "97";
  if (score >= 7) return "67";
  if (score >= 4) return "47";
  if (score >= 2) return "27";
  return "17";
}

/** Pontos da meta mensal digitada (p1) — o número em si não entra na soma. */
export function targetScore(target: number) {
  if (target > 15000) return 3;
  if (target > 5000) return 2;
  if (target >= 2000) return 1;
  return 0;
}

/** Score final: p1 vem da meta digitada, o resto das opções escolhidas. */
export function scoreOf(answers: Answers, target: number) {
  const rest = Object.entries(answers)
    .filter(([k]) => k !== "p1")
    .reduce((sum, [, v]) => sum + Number(v || 0), 0);
  return rest + targetScore(target);
}

/**
 * Gateway de checkout escolhido no painel admin para o funil, por idioma.
 * `/api/checkout/gateway` fica no backend, então a página usada num domínio
 * próprio de afiliado continua acertando o host da API.
 *
 * Devolve `{ gateway, url, aff }`; `gateway` vazio = funil segue o default do
 * build, que hoje é sempre Paggins neste funil. `aff` é o código já traduzido
 * para a plataforma do gateway: o código do afiliado Paggins não existe na
 * PerfectPay, e vice-versa.
 */
export async function gatewayDoFunil(
  idioma = "en"
): Promise<{ gateway: string; gatewayUrl: string; aff: string }> {
  try {
    const base = (process.env.NEXT_PUBLIC_BASE_PATH || "/csc").replace(/\/$/, "");
    const q = new URLSearchParams({ funil: "cashclub", idioma });
    const aff = affAtual();
    if (aff) q.set("aff", aff);
    const r = await fetch(`${base}/api/checkout/gateway?${q.toString()}`);
    const d = (await r.json()) as { ok?: boolean; gateway?: string; url?: string; aff?: string };
    if (!d || !d.ok) return { gateway: "", gatewayUrl: "", aff: "" };
    return { gateway: String(d.gateway || ""), gatewayUrl: String(d.url || ""), aff: String(d.aff || "") };
  } catch {
    return { gateway: "", gatewayUrl: "", aff: "" };
  }
}

/**
 * Monta a URL de checkout. Aceita tanto o id legado do CenterPag quanto uma URL
 * absoluta (Paggins); a query de rastreio é anexada ao destino final.
 *
 * O código do afiliado entra aqui porque este é o único ponto por onde TODA saída
 * de checkout passa: `ref` para CenterPag, `aff` para Paggins.
 *
 * O checkout não é mais escolhido no painel: o alvo é o link do código. O
 * código do afiliado entra aqui porque este é o único ponto por onde TODA saída
 * de checkout passa, e vai no parâmetro do HOST: `aff` para Paggins, `ref`+`src`
 * para CenterPag.
 *
 * `aff` é o código já traduzido pela API para a plataforma do link de destino.
 * Com ele, o código da sessão é substituído: mandar um código Paggins como
 * `ref` para a CenterPag não credita ninguém, porque são contas separadas.
 */
export function checkoutUrl(
  target: string,
  opts: {
    email?: string;
    upsell?: boolean;
    aff?: string;
  } = {}
) {
  const alvo = target;
  const isAbsolute = /^https?:\/\//i.test(alvo);
  const base = isAbsolute ? alvo : `https://go.centerpag.com/${alvo}`;
  const url = new URL(base);
  if (opts.upsell) url.searchParams.set("upsell", "true");
  if (opts.email) url.searchParams.set("email", opts.email);
  // O fbc/fbp acompanham o visitante até o checkout: sem eles a venda volta pelo
  // webhook só com e-mail e o Purchase chega ao Meta sem match (o clique do
  // anúncio se perde). `sck` leva o visitor_id, que reencontra o lead local.
  const sinais = sinaisDeMeta();
  for (const [k, v] of Object.entries(sinais)) url.searchParams.set(k, v);
  // Host onde o checkout está sendo aberto: é o que decide o pixel do afiliado
  // no webhook. Sem isso, o mesmo afiliado com dois domínios (e dois pixels)
  // fica indistinguível quando a venda chega sem `sck`.
  if (typeof window !== "undefined" && window.location.hostname) {
    url.searchParams.set("aff_host", window.location.hostname);
  }
  return comAff(url.toString(), opts.aff);
}

/** Cookies/sinais de Meta, UTMs da sessão e o visitor_id, quando existem. */
function sinaisDeMeta(): Record<string, string> {
  if (typeof window === "undefined") return {};
  const url = new URLSearchParams(window.location.search);
  const cookie = (nome: string) => {
    const m = document.cookie.match(new RegExp(`(?:^|; )${nome}=([^;]*)`));
    return m ? decodeURIComponent(m[1]) : "";
  };
  let local = "";
  try { local = localStorage.getItem("_fbc") || ""; } catch { /* modo privado */ }
  const out: Record<string, string> = {};
  const fbc = cookie("_fbc") || local;
  const fbp = cookie("_fbp");
  const fbclid = url.get("fbclid") || parametro("fbclid");
  const sck = url.get("sck") || url.get("vid") || parametro("sck") || getVisitorId();
  if (fbc) out.fbc = fbc;
  else if (fbclid) out.fbc = `fb.1.${Date.now()}.${fbclid}`;
  if (fbp) out.fbp = fbp;
  if (fbclid) out.fbclid = fbclid;
  if (sck) out.sck = sck;

  // UTMs: capturados pelo aff-capture.js na entrada e guardados em sessionStorage.
  // A URL atual tem prioridade (deep-link com UTMs diferentes).
  const UTMS = ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term", "atk"] as const;
  try {
    for (const k of UTMS) {
      const v = url.get(k) || parametro(k) || "";
      if (v) out[k] = v;
    }
  } catch { /* modo privado */ }

  return out;
}

/**
 * Navega para fora do app sem mutar `window.location.href` (regra do React
 * Compiler).
 *
 * O código do afiliado é traduzido para a plataforma do DESTINO antes de sair:
 * mandar um código Paggins como `ref` para a CenterPag não credita ninguém.
 * Se a tradução demorar, sai com o código da sessão — atribuição nunca trava.
 */
export async function goExternal(url: string) {
  if (typeof window === "undefined") return;
  const dono = plataformaDoLink(url);
  if (!dono) { window.location.assign(url); return; }
  const codigo = await codigoParaDestino(url);
  window.location.assign(comAff(url, codigo));
}

export function money(v: number, currency = "USD") {
  return new Intl.NumberFormat("en-US", { style: "currency", currency, minimumFractionDigits: 2 }).format(v);
}
