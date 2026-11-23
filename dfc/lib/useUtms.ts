"use client";

import { useCallback, useEffect, useState } from "react";

const CHAVE = "app_utms";

type Utms = Record<string, string>;

/** Exact list the original keeps alive across the funnel. */
const RASTREIO = [
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_term",
  "utm_content",
  "utm_id",
  "fbclid",
  "gclid",
  "ttclid",
  "ic",
  "ref",
  "src",
  "cid",
  // Código de afiliado da Paggins. Sem ele aqui o checkout saía sem atribuição:
  // a comissão ia pro produtor mesmo com o afiliado mandando o tráfego.
  "aff",
  "afiliado",
  "afil",
] as const;

/** `offerproductid` belongs to the checkout and must never be rewritten. */
export const CHAVE_PRODUTO = "offerproductid";

function ler(): Utms {
  try {
    const bruto = localStorage.getItem(CHAVE);
    const dados = bruto ? (JSON.parse(bruto) as Utms) : null;
    return dados && typeof dados === "object" ? dados : {};
  } catch {
    return {};
  }
}

function daUrl(): Utms {
  if (typeof window === "undefined") return {};
  const origem = new URLSearchParams(window.location.search);
  const guardado: Utms = {};
  for (const chave of RASTREIO) {
    const valor = origem.get(chave);
    if (valor) guardado[chave] = valor;
  }
  return guardado;
}

/** True only for `utm` / `utm_*`, as the original checks on the stored keys. */
export function ehUtm(chave: string): boolean {
  const nome = chave.toLowerCase();
  return nome === "utm" || nome.startsWith("utm_");
}

/**
 * Keeps the tracking parameters from the URL alive across the funnel and
 * returns helpers with them already applied.
 */
export function useUtms() {
  const [utms, setUtms] = useState<Utms>({});
  const [temUtm, setTemUtm] = useState(false);

  useEffect(() => {
    const atuais = daUrl();
    if (Object.keys(atuais).length) {
      try {
        localStorage.setItem(CHAVE, JSON.stringify(atuais));
      } catch {
        /* private mode */
      }
    }
    const guardado = Object.keys(atuais).length ? atuais : ler();
    setUtms(guardado);
    setTemUtm(Object.keys(guardado).some(ehUtm));
  }, []);

  /** Internal route keeping the whole query string. */
  const interno = useCallback((rota: string) => {
    if (typeof window === "undefined") return rota;
    return `${rota}${window.location.search}${window.location.hash}`;
  }, []);

/** Nome do parâmetro de afiliado que o host de DESTINO entende. */
const SLA_AFILIADO = ["aff", "afiliado", "afil", "ref", "src"] as const;

/**
 * A Paggins só lê `aff`; a CenterPag e a PerfectPay só leem `ref`. Mandar o nome
 * da origem (afiliado chegou por `?aff=`) para um checkout CenterPag é o mesmo
 * que não mandar nada, então o nome é reescrito pelo host de destino.
 *
 * `traduzido` é o código já convertido para a plataforma do destino pelo
 * servidor. Vale mais que o da URL: código da Paggins não existe na PerfectPay,
 * então mandar o original pra CenterPag não credita ninguém.
 */
function aplicaAfiliado(alvo: URL, origem: { chave: string; valor: string }, traduzido?: string) {
  if (SLA_AFILIADO.some((k) => alvo.searchParams.has(k))) return;
  if (/(^|\.)paggins\.com$/i.test(alvo.hostname)) {
    alvo.searchParams.set("aff", traduzido || origem.valor);
  } else {
    const codigo = traduzido || origem.valor;
    // `src` é o slot de atribuição da PerfectPay: um valor antigo ali divide a
    // atribuição. Vai o mesmo código do `ref`.
    alvo.searchParams.set("ref", codigo);
    alvo.searchParams.set("src", codigo);
  }
}

/** External link (checkout) with the tracking parameters appended. */
const externo = useCallback((url: string, affTraduzido?: string) => {
  if (typeof window === "undefined") return url;
  let destino = url;
  if (destino.endsWith("/")) destino = destino.slice(0, -1);
  const todos = new URLSearchParams(window.location.search);
  const guardado: Utms = { ...ler() };
  todos.forEach((valor, chave) => {
    guardado[chave] = valor;
  });
  if (!Object.keys(guardado).length) return destino;
  const afiliado = SLA_AFILIADO.map((k) => ({ chave: k, valor: guardado[k] }))
    .find((p) => p.valor);
  try {
    const alvo = new URL(destino);
    for (const [chave, valor] of Object.entries(guardado)) {
      if (chave === CHAVE_PRODUTO) continue;
      if (SLA_AFILIADO.includes(chave as (typeof SLA_AFILIADO)[number])) continue;
      if (!alvo.searchParams.has(chave)) alvo.searchParams.set(chave, valor);
    }
    if (afiliado) aplicaAfiliado(alvo, afiliado, affTraduzido);
    return alvo.toString();
  } catch {
    return destino;
  }
}, []);

  return { utms, temUtm, interno, externo };
}
