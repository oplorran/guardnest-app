/**
 * Processador de checkout escolhido no painel admin para o funil.
 *
 * O painel grava por idioma (coringa `*` quando não há escolha do idioma) qual
 * gateway o funil usa e as URLs de cada produto nele. Aqui só lemos; `gateway`
 * vazio = segue os links do build (CenterPag), como antes.
 *
 * A API é servida sob o próprio prefixo do funil (`/dfc/api/...`), então um
 * domínio próprio de afiliado continua acertando.
 */
export type EscolhaGateway = { gateway: string; gatewayUrl: string; aff: string };

const VAZIO: EscolhaGateway = { gateway: "", gatewayUrl: "", aff: "" };

/** Código de afiliado da jornada, se houver. */
function affDaSessao(): string {
  if (typeof window === "undefined") return "";
  try {
    return new URLSearchParams(window.location.search).get("aff") || "";
  } catch {
    return "";
  }
}

/**
 * `slot` é o produto do funil (complete, essential, discount, up1, up2, up3).
 * Sem URL cadastrada no painel para o slot, o backend devolve a URL única do
 * gateway, e sem esta devolve `''` — aí a página usa o link que já tinha.
 *
 * `aff` volta traduzido para a plataforma do gateway escolhido: código de
 * afiliado da PerfectPay não existe na Paggins e vice-versa, e cada checkout só
 * credita o código da própria conta.
 */
export async function gatewayDoFunil(slot?: string, idioma = "en"): Promise<EscolhaGateway> {
  try {
    const base = (process.env.NEXT_PUBLIC_BASE_PATH || "/dfc").replace(/\/$/, "");
    const q = new URLSearchParams({ funil: "vireon", idioma });
    if (slot) q.set("slot", slot);
    const aff = affDaSessao();
    if (aff) q.set("aff", aff);
    const r = await fetch(`${base}/api/checkout/gateway?${q.toString()}`);
    const d = (await r.json()) as { ok?: boolean; gateway?: string; url?: string; aff?: string };
    if (!d || !d.ok) return VAZIO;
    return { gateway: String(d.gateway || ""), gatewayUrl: String(d.url || ""), aff: String(d.aff || "") };
  } catch {
    return VAZIO;
  }
}

/**
 * Link final: o do build, com o código já traduzido.
 *
 * O checkout (`gatewayUrl`) não é mais escolhido no painel: é o link do código.
 * O `gateway` só indica a PLATAFORMA do link, e é por ela que o parâmetro é
 * escolhido — Paggins lê `aff`, PerfectPay lê `ref` e `src`. Código da outra
 * plataforma é traduzido; o campo vem do servidor.
 */
export function comGateway(padrao: string, escolha: EscolhaGateway): string {
  const url = padrao;
  const plataforma = escolha.gateway || plataformaDoLink(url);
  if (!escolha.aff || !precisaAff(url)) return url;
  try {
    const u = new URL(url);
    if (SLA_URL_AFF.some((k) => u.searchParams.has(k))) return url;
    if (plataforma === "paggins") {
      u.searchParams.set("aff", escolha.aff);
    } else {
      // `src` é o slot de atribuição da PerfectPay: com um valor antigo ali a
      // atribuição se divide. Vai o mesmo código do `ref`.
      u.searchParams.set("ref", escolha.aff);
      u.searchParams.set("src", escolha.aff);
    }
    return u.toString();
  } catch {
    return url;
  }
}

/** Plataforma dona do host do link. '' = não é checkout de processador. */
function plataformaDoLink(url: string): string {
  try {
    const h = new URL(url).hostname;
    if (/(^|\.)paggins\.com$/i.test(h)) return "paggins";
    if (/(^|\.)(centerpag\.com|perfectpay\.com\.br)$/i.test(h)) return "perfectpay";
  } catch {
    /* link interno */
  }
  return "";
}

/** Parâmetros de afiliado que um checkout pode já trazer preenchido. */
const SLA_URL_AFF = ["aff", "afiliado", "afil", "ref", "src"];

/** Só checkout de processador recebe código; link interno fica intacto. */
function precisaAff(url: string): boolean {
  try {
    return /(^|\.)(paggins\.com|centerpag\.com|perfectpay\.com\.br)$/i.test(new URL(url).hostname);
  } catch {
    return false;
  }
}
