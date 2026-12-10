import { UpsellShell } from "@/components/UpsellShell";
import { CHECKOUT, PRICES, ROUTES } from "@/lib/config";

export const metadata = {
  title: "Maintenance Protocol 365 — Keep Every Centimeter",
  robots: { index: false, follow: false },
};

/**
 * Upsell 4 — Manutenção.
 *
 * O up3 vende o crescimento estrutural; este vende a PERMANÊNCIA dele. É a
 * dúvida que fica na cabeça de quem acabou de ouvir "você chegou ao seu tamanho
 * máximo": e se eu perder tudo depois? A oferta é o que garante que não.
 *
 * Sem checkout por enquanto (CHECKOUT.up4 vazio): os dois botões só avançam.
 */
export default function Up4Page() {
  return (
    <UpsellShell
      step={4}
      notice="⚠️ URGENT · Your protocol is unfinished"
      noticeTone="red"
      module="Maintenance Module"
      status="Status: Awaiting Confirmation"
      title="WHAT HAPPENS AFTER DAY 90?"
      intro="The growth you just unlocked is real — but the body always tries to return to its old pattern. Without a maintenance protocol, every centimeter you gained starts to fade once the treatment ends."
      pillar={[
        { icon: "🔒", title: "Locked Results" },
        { icon: "♻️", title: "No Regression" },
        { icon: "📆", title: "365 Days" },
      ]}
      selection={{ title: "🔒|Yes, Lock In My Results for 365 Days", detail: "Keeps every gain · Permanent maintenance" }}
      price={PRICES.up4.charged}
      buyHref={CHECKOUT.up4}
      slot="up4"
      buyText="🔥 YES! LOCK IN MY RESULTS →"
      guarantee="✅ 365 days of guided maintenance"
      declineTo={ROUTES.up5}
      declineText="No thanks, I'll risk losing everything I gained"
    />
  );
}
