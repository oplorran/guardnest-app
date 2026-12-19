"use client";

import { WT_CHECKOUT, checkoutUrl, gatewayDoFunil, goExternal } from "@/lib/funnel";
import { track, trackingParams } from "@/lib/track";
import { fireEvent } from "@/lib/meta-pixel";

export function WtCta() {
  const go = async () => {
    track("wt_tripwire_click", trackingParams());
    fireEvent("InitiateCheckout", { value: 1, currency: "USD", content_name: "CashClub Tripwire" });
    // Passa pelo gateway do painel: sem isso este CTA ficava preso no link do
    // build e sem tradução do código de afiliado.
    goExternal(checkoutUrl(WT_CHECKOUT, await gatewayDoFunil()));
  };

  return (
    <button onClick={go} className="mc-cta w-full rounded-[18px] py-3.5 font-bold">
      Activate Your Potential - $1
    </button>
  );
}
