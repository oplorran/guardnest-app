"use client";

import { useEffect } from "react";
import { gatewayDoFunil } from "@/lib/gateway";

/** Parâmetros de afiliado que o código traduzido substitui. */
const PARAMS_AFF = ["aff", "afiliado", "afil", "ref", "src"];

/**
 * Troca o link dos checkouts marcados com `data-checkout-slot` pelo link do
 * processador escolhido no painel admin.
 *
 * O parâmetro de afiliado é reescrito com o código traduzido para o gateway
 * (ver `lib/gateway.ts`): código Paggins não existe na PerfectPay.
 *
 * O funil usa anchors simples, e o pixel lê `anchor.href` no clique para disparar
 * `InitiateCheckout`. Por isso o href é reescrito de verdade, e não só
 * interceptado no clique.
 *
 * Sem escolha no painel nada muda: os links do build (CenterPag) ficam como
 * estão. A query do href original é preservada ao mesclar a URL — é por ela que
 * vão `upsell=true` e a atribuição.
 */
export function GatewayLinks() {
  useEffect(() => {
    let ativo = true;
    let observador: MutationObserver | undefined;

    async function aplicar() {
      const alvos = Array.from(document.querySelectorAll<HTMLAnchorElement>("a[data-checkout-slot]")).filter(
        (a) => a.dataset.gatewayPronto !== "1"
      );
      if (!alvos.length) return;

      // Uma consulta por slot, reaproveitada entre anchors do mesmo produto.
      const escolhas = new Map<string, { url: string; aff: string }>();
      for (const slot of new Set(alvos.map((a) => a.dataset.checkoutSlot || ""))) {
        const escolha = await gatewayDoFunil(slot);
        if (!ativo) return;
        if (escolha.gateway && escolha.gatewayUrl) escolhas.set(slot, { url: escolha.gatewayUrl, aff: escolha.aff });
      }

      for (const anchor of alvos) {
        const escolha = escolhas.get(anchor.dataset.checkoutSlot || "");
        anchor.dataset.gatewayPronto = "1";
        if (!escolha) continue;
        const original = anchor.getAttribute("href") || "";
        try {
          const destino = new URL(escolha.url);
          // O href original já traz `ref=` do código da sessão. Com código
          // traduzido, o parâmetro de afiliado do original é descartado e
          // reescrito no nome certo do destino — senão um código Paggins
          // seguiria como `ref` para um checkout PerfectPay.
          new URL(original, window.location.origin).searchParams.forEach((valor, chave) => {
            if (escolha.aff && PARAMS_AFF.includes(chave)) return;
            if (!destino.searchParams.has(chave)) destino.searchParams.set(chave, valor);
          });
          if (escolha.aff && !PARAMS_AFF.some((k) => destino.searchParams.has(k))) {
            destino.searchParams.set(/paggins\.com/i.test(destino.hostname) ? "aff" : "ref", escolha.aff);
          }
          anchor.setAttribute("href", destino.toString());
        } catch {
          anchor.setAttribute("href", escolha.url);
        }
      }
    }

    void aplicar();

    // Slots novos (troca de plano, bloco montado sob demanda).
    observador = new MutationObserver(() => void aplicar());
    observador.observe(document.body, { childList: true, subtree: true });

    return () => {
      ativo = false;
      observador?.disconnect();
    };
  }, []);

  return null;
}
