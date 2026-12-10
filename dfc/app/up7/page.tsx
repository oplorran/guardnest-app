import { UpsellShell } from "@/components/UpsellShell";
import { CHECKOUT, PRICES, ROUTES } from "@/lib/config";

export const metadata = {
  title: "VIP Protocol — Everything, Forever",
  robots: { index: false, follow: false },
};

/**
 * Upsell 7 — Fechamento (último passo antes da /thanks).
 *
 * É o degrau mais alto da escada. Como já não há próximo upsell, a recusa sai
 * do funil e vai para a página de obrigado — igual ao up3 original fazia. O
 * argumento é "tudo que você recusou, num só", ancorado no valor somado dos
 * passos anteriores, o que faz o preço parecer o menor de todos.
 *
 * Sem checkout por enquanto (CHECKOUT.up7 vazio): os dois botões vão para /thanks.
 */
export default function Up7Page() {
  const soma =
    PRICES.up1.charged + PRICES.up2.charged + PRICES.up3.charged + PRICES.up4.charged + PRICES.up5.charged + PRICES.up6.charged;

  return (
    <UpsellShell
      step={7}
      notice="🚨 LAST CHANCE · This offer will NEVER return"
      noticeTone="red"
      module="VIP Module"
      status="Status: Final Step"
      title="EVERYTHING YOU ALMOST LEFT BEHIND"
      intro={`You said no to six modules worth over $${soma.toFixed(2)}. This is the last door: everything together, at the lowest price of the entire funnel. After this page it is gone for good.`}
      pillar={[
        { icon: "👑", title: "All Modules" },
        { icon: "💰", title: "Lowest Price" },
        { icon: "🔐", title: "Forever" },
      ]}
      selection={{ title: "👑|Yes, Give Me the Complete VIP Protocol", detail: "Every module · Best price of the funnel" }}
      price={PRICES.up7.charged}
      buyHref={CHECKOUT.up7}
      slot="up7"
      buyText="🔥 YES! UNLOCK EVERYTHING NOW →"
      guarantee="⏳ Once-in-a-lifetime offer · Never returns"
      declineTo={ROUTES.thanks}
      declineText="No thanks, I'd rather walk away with nothing"
    />
  );
}
