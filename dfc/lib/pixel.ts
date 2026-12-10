/**
 * Meta Pixel (VIREONED) helper.
 * The base snippet lives in `components/MetaPixel.tsx`; this module only
 * queues events, so it is safe to call even before the script loads.
 */

import { CHECKOUT, PRICES } from "@/lib/config";

export const FB_PIXEL_ID = process.env.NEXT_PUBLIC_FB_PIXEL_ID ?? "1409241008943823";

type FbqFn = ((...args: unknown[]) => void) & {
  queue?: unknown[];
  push?: unknown;
  loaded?: boolean;
  version?: string;
};

type FbWindow = Window & { fbq?: FbqFn; _fbq?: unknown };

declare global {
  interface Window {
    fbq?: FbqFn;
    _fbq?: unknown;
  }
}

/** Payments are always shown in dollars across the funnel. */
export const PIXEL_CURRENCY = "USD";

/**
 * O snippet oficial desiste se `window.fbq` já existe. Por isso este helper
 * não instala um stub: espera o script e reenvia.
 */
function callFbq(args: unknown[], tries = 0) {
  if (typeof window === "undefined") return;
  const fn = (window as FbWindow).fbq;
  if (fn) {
    fn(...args);
    return;
  }
  if (tries < 20) window.setTimeout(() => callFbq(args, tries + 1), 150);
}

type Params = Record<string, unknown>;

const STANDARD = new Set([
  "PageView",
  "ViewContent",
  "Search",
  "AddToCart",
  "AddToWishlist",
  "InitiateCheckout",
  "AddPaymentInfo",
  "Purchase",
  "Lead",
  "CompleteRegistration",
  "Contact",
  "CustomizeProduct",
  "Donate",
  "FindLocation",
  "Schedule",
  "StartTrial",
  "SubmitApplication",
  "Subscribe",
]);

const MAIN_PLAN_KEY = "vireon.fb.main";

function eventId(event: string) {
  return `${event}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function cookie(name: string) {
  const row = document.cookie
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${name}=`));
  return row ? decodeURIComponent(row.slice(name.length + 1)) : "";
}

function visitorId() {
  const key = "vireonVisitorId";
  let id = localStorage.getItem(key);
  if (!id) {
    id = `v_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    localStorage.setItem(key, id);
  }
  return id;
}

/** Click id do anúncio. O mesmo valor vai no pixel e no CAPI. */
function fbc() {
  const fbclid = new URLSearchParams(window.location.search).get("fbclid");
  const existing = cookie("_fbc") || localStorage.getItem("_fbc") || "";
  if (existing && (!fbclid || existing.includes(fbclid))) return existing;
  if (!fbclid) return existing || null;
  const value = `fb.1.${Date.now()}.${fbclid}`;
  try {
    localStorage.setItem("_fbc", value);
  } catch {
    /* private mode */
  }
  return value;
}

function fbp() {
  const value = cookie("_fbp");
  if (value) {
    try {
      localStorage.setItem("_fbp", value);
    } catch {
      /* private mode */
    }
    return value;
  }
  return localStorage.getItem("_fbp");
}

/** Guarda o primeiro plano clicado: é o valor da compra principal na /thanks. */
function rememberPlan(name: string, value: number) {
  try {
    if (!sessionStorage.getItem(MAIN_PLAN_KEY)) {
      sessionStorage.setItem(MAIN_PLAN_KEY, JSON.stringify({ name, value }));
    }
  } catch {
    /* private mode */
  }
}

function readPlan(): { name: string; value: number } | null {
  try {
    const raw = sessionStorage.getItem(MAIN_PLAN_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { name?: string; value?: number };
    if (typeof parsed.value !== "number") return null;
    return { name: parsed.name || "Vireon Protocol", value: parsed.value };
  } catch {
    return null;
  }
}

/** Mesmo evento no pixel do navegador e no CAPI, com o mesmo event_id. */
function sendCapi(event: string, id: string, params?: Params) {
  try {
  const body: Record<string, unknown> = {
    eventName: event,
    eventId: id,
    externalId: visitorId(),
    fbc: fbc(),
    fbp: fbp(),
    eventSourceUrl: window.location.href,
    funnelLanguage: "en",
    funnel: "vireon",
    currency: PIXEL_CURRENCY,
    contentType: "product",
  };
  if (params?.value !== undefined) body.value = params.value;
  if (params?.content_name) body.contentName = params.content_name;
  if (params?.content_category) body.contentCategory = params.content_category;
  if (params?.content_ids) body.contentIds = params.content_ids;
  fetch("/api/capi/event", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    keepalive: true,
  }).catch(() => {});
  } catch {
    /* storage bloqueado — o pixel do navegador já foi disparado */
  }
}

export function track(event: string, params?: Params, onceKey?: string) {
  if (typeof window !== "undefined" && onceKey) {
    try {
      if (window.sessionStorage.getItem(onceKey)) return;
      window.sessionStorage.setItem(onceKey, "1");
    } catch {
      /* private mode — segue e marca mesmo assim */
    }
  }
  const id = eventId(event);
  callFbq([STANDARD.has(event) ? "track" : "trackCustom", event, params || {}, { eventID: id }]);
  if (typeof window !== "undefined") sendCapi(event, id, params);
}

export function pageview(contentName?: string) {
  track("PageView", contentName ? { content_name: contentName } : undefined);
}

/** Carrinho + início do checkout. Os dois disparam no clique do plano. */
export function trackCheckout(contentName: string, value: number) {
  rememberPlan(contentName, value);
  const params = {
    content_name: contentName,
    content_type: "product",
    currency: PIXEL_CURRENCY,
    value,
  };
  track("AddToCart", params);
  track("InitiateCheckout", params);
}

type Plan = { href: string; name: string; value: number };

/** Checkout destinations mapped to the plan they sell. */
export function checkoutPlans(): Plan[] {
  return [
    { href: CHECKOUT.complete, name: "Vireon Complete", value: PRICES.complete.charged },
    { href: CHECKOUT.essential, name: "Vireon Essential", value: PRICES.essential.charged },
    { href: CHECKOUT.up1, name: "Upsell 1 · 7-Day Accelerator", value: PRICES.up1.charged },
    { href: CHECKOUT.up2, name: "Upsell 2 · Actor's Manual", value: PRICES.up2.charged },
    { href: CHECKOUT.up3, name: "Upsell 3 · Growth Method", value: PRICES.up3.charged },
    { href: CHECKOUT.up4, name: "Upsell 4 · Maintenance 365", value: PRICES.up4.charged },
    { href: CHECKOUT.up5, name: "Upsell 5 · Testosterone Protocol", value: PRICES.up5.charged },
    { href: CHECKOUT.up6, name: "Upsell 6 · Intimacy Playbook", value: PRICES.up6.charged },
    { href: CHECKOUT.up7, name: "Upsell 7 · VIP Protocol", value: PRICES.up7.charged },
    { href: CHECKOUT.discount, name: "Discounted Complete", value: 11.9 },
    // Upsell que ainda não tem checkout fica de fora: um `href` vazio casaria com
    // qualquer link (`startsWith("")` é sempre verdadeiro) e marcaria a venda errada.
  ].filter((plan) => plan.href);
}

/** Resolves a checkout URL to its plan. */
export function planFromHref(href: string): Plan | undefined {
  if (!href) return undefined;
  return checkoutPlans().find((item) => href.startsWith(item.href));
}

/**
 * Compra na /thanks, uma vez por sessão. O valor é o do primeiro plano
 * clicado. A venda aprovada no webhook repete o Purchase no mesmo pixel,
 * com o valor cobrado de cada produto.
 */
export function trackPurchase(value?: number) {
  const plan = readPlan();
  track(
    "Purchase",
    {
      content_name: plan?.name || "Vireon Protocol",
      content_type: "product",
      currency: PIXEL_CURRENCY,
      value: value ?? plan?.value ?? 0,
    },
    "vireon.fb.purchase",
  );
}
