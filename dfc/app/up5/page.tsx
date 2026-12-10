import { UpsellShell } from "@/components/UpsellShell";
import { CHECKOUT, PRICES, ROUTES } from "@/lib/config";

export const metadata = {
  title: "Testosterone Protocol — Performance Without Limits",
  robots: { index: false, follow: false },
};

/**
 * Upsell 5 — Bioquímica/hormonal.
 *
 * Depois de resultado e manutenção, a pergunta vira causa: por que caiu? A
 * oferta culpa a testosterona (o suspeito nº 1 para o público 40+) e promete
 * restaurar a causa, não só o sintoma. Escala de preço em cima do up4.
 *
 * Sem checkout por enquanto (CHECKOUT.up5 vazio): os dois botões só avançam.
 */
export default function Up5Page() {
  return (
    <UpsellShell
      step={5}
      notice="⭐ EXCLUSIVE ACCESS · Reserved for completing members"
      noticeTone="blue"
      module="Hormonal Module"
      status="Status: Analysis Pending"
      title="WHY DOES PERFORMANCE COLLAPSE AFTER 40?"
      intro="Chasing the symptom is why most men go back to zero. The real cause sits in your testosterone — and no technique fixes a hormonal floor. This protocol rebuilds it naturally, from the source."
      pillar={[
        { icon: "🧪", title: "Natural Boost" },
        { icon: "⚡", title: "Energy 24/7" },
        { icon: "🩸", title: "Clean Levels" },
      ]}
      selection={{ title: "🧪|Yes, Add the Testosterone Protocol", detail: "Restores the cause · Not the symptom" }}
      price={PRICES.up5.charged}
      buyHref={CHECKOUT.up5}
      slot="up5"
      buyText="🔥 YES! REBUILD MY TESTOSTERONE →"
      guarantee="✅ Results measured in 21 days"
      declineTo={ROUTES.up6}
      declineText="No thanks, I'd rather keep treating only the symptom"
    />
  );
}
