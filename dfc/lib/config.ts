/**
 * Central funnel config.
 * Everything that changes between environments lives here or in an env var.
 */

/**
 * Each VSL slot carries its own account: a player ID only works
 * under the account that owns it in VTurb.
 */
export const VSL = {
  /** Quiz step (e11): shown after the last question. */
  quiz: {
    account: process.env.NEXT_PUBLIC_VTURB_ACCOUNT ?? "d331dfa7-f65a-427e-934f-2c0eb96fde35",
    idVideo: process.env.NEXT_PUBLIC_VSL_QUIZ_ID ?? "6af4af893b8119193afcee74",
    /** Placeholder aspect ratio (padding-top percentage) — 4:3. */
    aspect: 133.33333333333331,
    /** Seconds before the "Continue" button appears. */
    delay: 75,
  },
  /** Final offer (e23): player above the pitch, with the unlocked anchor CTA. */
  offer: {
    account: process.env.NEXT_PUBLIC_VTURB_ACCOUNT ?? "d331dfa7-f65a-427e-934f-2c0eb96fde35",
    idVideo: process.env.NEXT_PUBLIC_VSL_OFFER_ID ?? "6af363ef05e11b886f13c5ea",
    aspect: 133.33333333333331,
    /**
     * Safety net only: the pitch opens on the player's `video:ended` event.
     * This timer covers a player that never loads or never reports the end
     * (blocked script, autoplay refused, m3u8 failure).
     */
    delay: 233,
  },
} as const;

/**
 * Displayed prices (the processor adds the fee on top).
 *
 * Os upsells escalam em degraus: cada passo custa mais que o anterior, na
 * mesma proporção do acréscimo do processador (~7,5% sobre o `base`), para a
 * sequência subir sem salto estranho de um passo para o outro.
 */
export const PRICES = {
  complete: { base: 23, charged: 23 },
  essential: { base: 14.9, charged: 14.9 },
  up1: { base: 47, charged: 50.53 },
  up2: { base: 64.49, charged: 69.33 },
  up3: { base: 60.31, charged: 64.83 },
  up4: { base: 74.33, charged: 79.9 },
  up5: { base: 92.93, charged: 99.9 },
  up6: { base: 116.19, charged: 124.9 },
  up7: { base: 148.74, charged: 159.9 },
} as const;

/** The funnel is advertised as a one-time payment throughout. */
export const RECURRING = false;

/**
 * Checkouts.
 *
 * ATENÇÃO: os upsells 4 a 7 ainda NÃO têm checkout — ficam com string vazia de
 * propósito. Sem link, a página não tem para onde levar o clique: os botões de
 * compra e de recusa apenas avançam para o próximo passo do funil. Quando o
 * link existir, basta preencher aqui (ou via NEXT_PUBLIC_CHECKOUT_UP4..7).
 */
export const CHECKOUT = {
  complete: process.env.NEXT_PUBLIC_CHECKOUT_COMPLETE ?? "https://go.centerpag.com/PPU38CQHQEA?upsell=true",
  essential: process.env.NEXT_PUBLIC_CHECKOUT_ESSENTIAL ?? "https://go.centerpag.com/PPU38CQHQEG?upsell=true",
  /** Discounted rescue offer ($11.90) used only by /backredirect. */
  discount: process.env.NEXT_PUBLIC_CHECKOUT_DISCOUNT ?? "https://go.centerpag.com/PPU38CQHH9E",
  up1: process.env.NEXT_PUBLIC_CHECKOUT_UP1 ?? "https://go.centerpag.com/PPU38CQHQE6?upsell=true",
  up2: process.env.NEXT_PUBLIC_CHECKOUT_UP2 ?? "https://go.centerpag.com/PPU38CQHQE4?upsell=true",
  up3: process.env.NEXT_PUBLIC_CHECKOUT_UP3 ?? "https://go.centerpag.com/PPU38CQHQEL?upsell=true",
  up4: process.env.NEXT_PUBLIC_CHECKOUT_UP4 ?? "",
  up5: process.env.NEXT_PUBLIC_CHECKOUT_UP5 ?? "",
  up6: process.env.NEXT_PUBLIC_CHECKOUT_UP6 ?? "",
  up7: process.env.NEXT_PUBLIC_CHECKOUT_UP7 ?? "",
} as const;

export const ROUTES = {
  home: "/",
  quiz: "/quiz",
  offer: "/offer",
  up1: "/up1",
  up2: "/up2",
  up3: "/up3",
  up4: "/up4",
  up5: "/up5",
  up6: "/up6",
  up7: "/up7",
  thanks: "/thanks",
  login: "/login",
  start: "/start",
  trick: "/start/trick",
  programs: "/start/programs",
  discover: "/start/discover",
  progress: "/start/progress",
  profile: "/start/profile",
  admin: "/admin/login",
} as const;

export const PRODUCT = "Vireon Protocol";
export const DOCTOR = "Dr Michael Thompson";
export const SUPPORT_EMAIL = "support@vireonprotocols.com";

/** Demo credentials for the admin panel. */
export const ADMIN_DEMO = {
  email: "admin@vireonmax.local",
  password: "Vireon-Admin-Demo-19",
} as const;
