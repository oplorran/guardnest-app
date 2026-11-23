"use client";

/**
 * Atribuição de afiliado nos checkouts.
 *
 * O funil é anunciado por afiliado da Paggins, que manda o código em `?aff=CODE`
 * (a PerfectPay usa `?ref=`). Sem repassar isso ao checkout a venda entra como
 * tráfego do produtor e o afiliado não recebe.
 *
 * A captura vive em sessionStorage, não em localStorage nem cookie: venda do
 * produtor que chega sem código NUNCA herda um código de jornada anterior no
 * mesmo navegador. Fecha a aba, morre junto.
 *
 * Nome do parâmetro no destino é decidido pelo HOST, não pela origem: a Paggins
 * só lê `aff`, a CenterPag só lê `ref`. Mandar `aff` pra CenterPag (ou o
 * contrário) é o mesmo que não mandar nada.
 */

const CHAVE = "cc_aff";

/** Slots que carregam código de afiliado, do mais específico ao legado. */
const PARAMS = ["aff", "afiliado", "afil", "ref", "src"] as const;

/** Hosts da Paggins: usam `aff`. Todo o resto usa `ref`. */
const HOSTS_PAGGINS = ["paggins.com"];

/** Hosts que recebem código. Fora daqui o link é preservado como está. */
const HOSTS_COM_CODIGO = [...HOSTS_PAGGINS, "centerpag.com", "perfectpay.com.br"];

function codigoValido(v: string): boolean {
  return /^[A-Za-z0-9_-]{3,40}$/.test(v);
}

/** Lê o código da query atual, se houver. */
function daUrl(): string | null {
  if (typeof window === "undefined") return null;
  const sp = new URLSearchParams(window.location.search);
  for (const p of PARAMS) {
    const v = sp.get(p);
    if (v && codigoValido(v)) return v;
  }
  return null;
}

/** Código da sessão: query manda, sessionStorage é o que sobrevive à navegação. */
export function affAtual(): string | null {
  const novo = daUrl();
  if (novo) return novo;
  if (typeof window === "undefined") return null;
  try {
    const salvo = window.sessionStorage.getItem(CHAVE);
    return salvo && codigoValido(salvo) ? salvo : null;
  } catch {
    return null; // modo privado
  }
}

/**
 * Guarda o código que veio na URL. Chamado uma vez ao entrar no funil; sem isso
 * a atribuição morreria na primeira navegação interna, antes de qualquer botão.
 */
export function capturarAff(): void {
  const novo = daUrl();
  if (!novo || typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(CHAVE, novo);
  } catch {
    /* modo privado */
  }
}

function hostDe(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return "";
  }
}

function aceitaCodigo(url: string): boolean {
  const h = hostDe(url);
  if (!h) return false;
  return HOSTS_COM_CODIGO.some((d) => h === d || h.endsWith(`.${d}`));
}

/**
 * Devolve a URL com o código do afiliado da sessão, sem sobrescrever código que
 * já esteja nela (o `acceptUrl`/`declineUrl` injetado pela Paggins já vem com o
 * dele, e usar dois é pior que usar um).
 *
 * `traduzido` é o código já convertido para a plataforma do destino. Vale mais
 * que o da sessão: código da Paggins não existe na PerfectPay.
 */
export function comAff(url: string, traduzido?: string): string {
  const codigo = traduzido || affAtual();
  if (!codigo || !aceitaCodigo(url)) return url;

  try {
    const u = new URL(url);
    for (const p of PARAMS) {
      if (u.searchParams.has(p)) return u.toString();
    }
    if (HOSTS_PAGGINS.some((d) => (hostDe(url) || "").endsWith(d))) {
      u.searchParams.set("aff", codigo);
    } else {
      // `src` é o slot de atribuição da PerfectPay: um valor antigo ali divide
      // a atribuição. Vai o mesmo código do `ref`.
      u.searchParams.set("ref", codigo);
      u.searchParams.set("src", codigo);
    }
    return u.toString();
  } catch {
    return url;
  }
}
