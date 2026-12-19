"use client";

import { useState } from "react";
import { CHECKOUTS, FRONT_CHECKOUT_PP, TIER_DOWN, TIER_PRICE, checkoutUrl, gatewayDoFunil, goExternal, readState } from "@/lib/funnel";
import type { PriceTier } from "@/lib/funnel";
import { track, trackingParams } from "@/lib/track";
import { fireEvent } from "@/lib/meta-pixel";

const FALLBACK: PriceTier = "27";

export default function Back() {
  const [down, setDown] = useState(false);
  // tier calculado no quiz, quando a pessoa veio do funil
  const [tier] = useState<PriceTier>(() => readState().tier ?? FALLBACK);

  const price = down ? TIER_DOWN[tier] : TIER_PRICE[tier];

  const go = async () => {
    track("back_checkout_click", { tier, down, price, ...trackingParams() });
    fireEvent("InitiateCheckout", { value: price, currency: "USD", content_name: "CashClub Front" });
    const gw = await gatewayDoFunil();
    const alvo = gw.gateway === "perfectpay" && !gw.gatewayUrl ? FRONT_CHECKOUT_PP : (down ? CHECKOUTS[tier].down : CHECKOUTS[tier].full);
    goExternal(checkoutUrl(alvo, { upsell: true, ...gw }));
  };

  return (
    <main className="mc-shell relative min-h-[100svh] overflow-hidden flex flex-col">
      <div className="mc-glow" />
      <div className="relative z-10 flex-1 flex flex-col justify-center px-5 pb-8 max-w-md mx-auto w-full">
        <div className="text-center mb-5">
          <div className="inline-flex items-center gap-2 rounded-full border border-[#a8ff16]/30 bg-[#a8ff16]/10 px-3 py-1 mb-3">
            <span className="w-2 h-2 rounded-full bg-[#a8ff16] animate-pulse" />
            <span className="text-[#a8ff16] text-[10px] font-bold tracking-[0.18em]">WELCOME BACK</span>
          </div>
          <h1 className="text-[28px] font-black text-white leading-tight mb-2">Your verification is still open</h1>
          <p className="text-[#888888] text-[13px]">If you leave now, the process resets from zero. Finish it while it&apos;s open.</p>
        </div>

        <div className="mc-card rounded-[20px] p-5 mb-4">
          <p className="text-[#888888] text-[10px] uppercase tracking-wider mb-1">{down ? "Reduced access" : "Full access"}</p>
          <p className="text-white font-black text-5xl tabular mb-1">
            ${price.toFixed(2)}
          </p>
          <p className="text-[#888888] text-[12px]">
            {down ? "One-time reduced activation — today only" : "One-time activation. Withdrawals released right after."}
          </p>
        </div>

        <button onClick={go} className="mc-cta mc-pulse w-full py-4 rounded-[20px] font-bold text-lg">
          {down ? "Activate reduced access" : "Activate my account"} · ${price.toFixed(2)}
        </button>

        {!down && (
          <button onClick={() => { setDown(true); track("back_down", { tier, ...trackingParams() }); }} className="w-full text-center text-[12px] text-[#888888] py-3">
            Too expensive — show me the reduced version
          </button>
        )}
      </div>
    </main>
  );
}
