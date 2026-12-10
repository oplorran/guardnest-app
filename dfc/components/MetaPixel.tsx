"use client";

import Script from "next/script";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { stripBase } from "@/lib/base-path";
import { PRICES } from "@/lib/config";
import { FB_PIXEL_ID, pageview, planFromHref, track, trackCheckout, trackPurchase } from "@/lib/pixel";

function routePath(pathname: string) {
  const bare = stripBase(pathname || "/");
  if (bare.length > 1 && bare.endsWith("/")) return bare.slice(0, -1);
  return bare || "/";
}

/**
 * Pixel + CAPI do funil. Cada evento padrão sai no navegador e no servidor
 * com o mesmo event_id. Compra na /thanks; o webhook manda a venda aprovada.
 */
export function MetaPixel() {
  const pathname = usePathname();
  const seen = useRef<string | null>(null);

  useEffect(() => {
    const path = routePath(pathname || "/");
    if (seen.current === path) return;
    seen.current = path;

    pageview(path);
    const money = { currency: "USD" as const, content_type: "product" };

    if (path === "/") {
      track("ViewContent", { ...money, content_name: "Vireon Home", content_category: "funnel", value: PRICES.complete.charged });
    }
    if (path === "/quiz") {
      track("ViewContent", { ...money, content_name: "Vireon Quiz", content_category: "quiz", value: PRICES.complete.charged });
    }
    if (path === "/offer") {
      track("ViewContent", { ...money, content_name: "Vireon Offer", content_category: "offer", value: PRICES.complete.charged });
      track("Lead", { ...money, content_name: "Vireon Offer", value: PRICES.complete.charged }, "vireon.fb.lead");
    }
    if (path === "/backredirect") {
      track("ViewContent", { ...money, content_name: "Vireon Discount", content_category: "offer", value: 11.9 });
    }
    if (path === "/up1") {
      track("ViewContent", { ...money, content_name: "Upsell 1 · 7-Day Accelerator", content_category: "upsell", value: PRICES.up1.charged });
    }
    if (path === "/up2") {
      track("ViewContent", { ...money, content_name: "Upsell 2 · Actor's Manual", content_category: "upsell", value: PRICES.up2.charged });
    }
    if (path === "/up3") {
      track("ViewContent", { ...money, content_name: "Upsell 3 · Growth Method", content_category: "upsell", value: PRICES.up3.charged });
    }
    if (path === "/up4") {
      track("ViewContent", { ...money, content_name: "Upsell 4 · Maintenance 365", content_category: "upsell", value: PRICES.up4.charged });
    }
    if (path === "/up5") {
      track("ViewContent", { ...money, content_name: "Upsell 5 · Testosterone Protocol", content_category: "upsell", value: PRICES.up5.charged });
    }
    if (path === "/up6") {
      track("ViewContent", { ...money, content_name: "Upsell 6 · Intimacy Playbook", content_category: "upsell", value: PRICES.up6.charged });
    }
    if (path === "/up7") {
      track("ViewContent", { ...money, content_name: "Upsell 7 · VIP Protocol", content_category: "upsell", value: PRICES.up7.charged });
    }
    if (path === "/thanks") trackPurchase();
  }, [pathname]);

  /** Delegated checkout tracking: the funnel uses plain anchors. */
  useEffect(() => {
    function onClick(event: MouseEvent) {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const anchor = target.closest("a[href]");
      if (!(anchor instanceof HTMLAnchorElement)) return;
      const plan = planFromHref(anchor.href);
      if (plan) trackCheckout(plan.name, plan.value);
    }

    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);

  return (
    <>
      <Script id="fb-pixel" strategy="afterInteractive">
        {`!function(f,b,e,v,n,t,s)
{if(f.fbq)return;n=f.fbq=function(){n.callMethod?
n.callMethod.apply(n,arguments):n.queue.push(arguments)};
if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';
n.queue=[];t=b.createElement(e);t.async=!0;
t.src=v;s=b.getElementsByTagName(e)[0];
s.parentNode.insertBefore(t,s)}(window,document,'script',
'https://connect.facebook.net/en_US/fbevents.js');
fbq('init', '${FB_PIXEL_ID}');`}
      </Script>
      <noscript>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          height="1"
          width="1"
          style={{ display: "none" }}
          alt=""
          src={`https://www.facebook.com/tr?id=${FB_PIXEL_ID}&ev=PageView&noscript=1`}
        />
      </noscript>
    </>
  );
}
