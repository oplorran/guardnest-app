/**
 * Visitor ID persistente do Cash Club.
 *
 * Gera um ID único por navegador (localStorage) que conecta a visita ao funil
 * com o postback da PerfectPay: o ID viaja como `sck` no link de checkout,
 * volta no webhook e o backend reencontra o lead pelo `visitor_id`.
 *
 * Sem ele, vendas de afiliado chegam sem fbc/fbp/IP e o Purchase CAPI perde
 * a atribuição do clique do anúncio.
 */

const KEY = "cc_visitor_id";

/** Devolve (ou gera e persiste) o visitor_id do navegador. */
export function getVisitorId(): string {
  if (typeof window === "undefined") return "";
  try {
    let id = localStorage.getItem(KEY);
    if (!id) {
      id = `csc_${Date.now()}_${Math.random().toString(36).slice(2, 11)}`;
      localStorage.setItem(KEY, id);
    }
    return id;
  } catch {
    return ""; // modo privado
  }
}
