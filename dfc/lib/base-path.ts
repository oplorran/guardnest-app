/**
 * Base path do app (ex.: "/dfc"). O Next aplica isso automaticamente em
 * <Link>/<Image>/assets, mas as navegações absolutas escritas à mão (href="/x",
 * router.push, action, window.location) precisam do prefixo explícito.
 */
export const BASE_PATH = (process.env.NEXT_PUBLIC_BASE_PATH || "/dfc").replace(/\/$/, "");

/** Prefixa um caminho absoluto do app com o base path. */
export function withBase(href: string) {
  if (!BASE_PATH || !href.startsWith("/")) return href;
  return BASE_PATH + href;
}

/** Remove o base path do pathname atual. */
export function stripBase(pathname: string) {
  if (!BASE_PATH) return pathname;
  return pathname.startsWith(BASE_PATH) ? pathname.slice(BASE_PATH.length) || "/" : pathname;
}
