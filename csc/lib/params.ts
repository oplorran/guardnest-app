/**
 * Persistência dos parâmetros da entrada, no mesmo esquema do funil WhatsApp:
 * guarda a query na chegada e recoloca na URL de cada passo seguinte.
 *
 * sessionStorage: a jornada é a da aba atual. Venda sem código não herda
 * parâmetro de uma visita anterior no mesmo navegador.
 */

const CHAVE_QS = "cc_qs";

function ssGet(k: string): string {
  try { return sessionStorage.getItem(k) || ""; } catch { return ""; }
}
function ssSet(k: string, v: string): void {
  try { if (v) sessionStorage.setItem(k, v); } catch { /* modo privado */ }
}

function queryAtual(): string {
  if (typeof window === "undefined") return "";
  return window.location.search.replace(/^\?/, "");
}

/** Junta a query atual na query guardada. Parâmetro interno (`m`, `to`) não apaga a entrada. */
export function capturarParametros(): void {
  if (typeof window === "undefined") return;
  const q = queryAtual();
  if (!q) return;
  const merged = new URLSearchParams(queryGuardada());
  new URLSearchParams(q).forEach((v, k) => {
    if (v) merged.set(k, v);
  });
  const qs = merged.toString();
  if (qs) ssSet(CHAVE_QS, qs);
  const sp = new URLSearchParams(q);
  const aff = sp.get("ref") || sp.get("src") || sp.get("aff") || sp.get("afiliado") || sp.get("afil") || "";
  if (aff) ssSet("cc_aff", aff);
  ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term", "atk", "fbclid", "gclid", "sck"].forEach((k) => {
    const v = sp.get(k);
    if (v) ssSet(k === "sck" ? "cc_sck" : `cc_${k}`, v);
  });
}

function queryGuardada(): string {
  return ssGet(CHAVE_QS);
}

/** Lê um parâmetro: URL atual primeiro, depois o que foi guardado na entrada. */
export function parametro(nome: string): string {
  if (typeof window === "undefined") return "";
  const daUrl = new URLSearchParams(window.location.search).get(nome);
  if (daUrl) return daUrl;
  const daQuery = new URLSearchParams(queryGuardada()).get(nome);
  if (daQuery) return daQuery;
  if (nome === "ref" || nome === "src" || nome === "aff") return ssGet("cc_aff");
  if (nome === "sck") return ssGet("cc_sck");
  return ssGet(`cc_${nome}`);
}

/**
 * Devolve o destino com os parâmetros da entrada.
 * Mantém query que o próprio destino já trouxe (`to`, `m`, etc.).
 */
export function comParametros(destino: string): string {
  if (typeof window === "undefined") return destino;
  capturarParametros();
  const corte = destino.indexOf("?");
  const path = corte >= 0 ? destino.slice(0, corte) : destino;
  const params = new URLSearchParams(corte >= 0 ? destino.slice(corte + 1) : "");

  const juntar = (raw: string) => {
    new URLSearchParams(raw).forEach((v, k) => {
      if (v && !params.has(k)) params.set(k, v);
    });
  };
  juntar(queryAtual());
  juntar(queryGuardada());

  const aff = ssGet("cc_aff");
  if (aff && !params.has("ref") && !params.has("src") && !params.has("aff")) {
    params.set("ref", aff);
    params.set("src", aff);
  }
  ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term", "atk", "fbclid", "gclid"].forEach((k) => {
    const v = ssGet(`cc_${k}`);
    if (v && !params.has(k)) params.set(k, v);
  });

  const qs = params.toString();
  return qs ? `${path}?${qs}` : path;
}

/** URL atual com os parâmetros da entrada, para gravar no lead. */
export function urlComParametros(): string {
  if (typeof window === "undefined") return "";
  capturarParametros();
  const atual = window.location.pathname + window.location.search + window.location.hash;
  const com = comParametros(atual);
  try {
    return new URL(com, window.location.origin).toString();
  } catch {
    return window.location.href;
  }
}
