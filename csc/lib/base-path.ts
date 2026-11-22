/**
 * Base path do app (ex.: "/csc"). O Next aplica isso automaticamente em
 * <Link>, <Image>, router.push e assets do bundler, mas as referências escritas à
 * mão (href/src/action crus, window.location) precisam do prefixo explícito.
 */
export const BASE_PATH = (process.env.NEXT_PUBLIC_BASE_PATH || "/csc").replace(/\/$/, "");

/** Prefixa um caminho absoluto do app com o base path. Externos passam direto. */
export function withBase(path: string) {
  if (!BASE_PATH || !path.startsWith("/")) return path;
  return BASE_PATH + path;
}
