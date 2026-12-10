import { UpsellShell } from "@/components/UpsellShell";
import { CHECKOUT, PRICES, ROUTES } from "@/lib/config";

export const metadata = {
  title: "Intimacy Playbook — Connect Before You Perform",
  robots: { index: false, follow: false },
};

/**
 * Upsell 6 — Relação/parceria.
 *
 * Os cinco anteriores venderam corpo e química. Este vende o que ficou de fora
 * e é o medo silencioso do público: perder a parceira, não a ereção. Em vez de
 * mais uma promessa técnica, entrega reconexão (e traz o parceiro pra dentro da
 * oferta, o que aumenta o compromisso).
 *
 * Sem checkout por enquanto (CHECKOUT.up6 vazio): os dois botões só avançam.
 */
export default function Up6Page() {
  return (
    <UpsellShell
      step={6}
      notice="⭐ EXCLUSIVE ACCESS · Private and discreet"
      noticeTone="blue"
      module="Connection Module"
      status="Status: Session Available"
      title="SHE NOTICED THE CHANGE. NOW THE HARD PART."
      intro="Better performance solves half the bed, not the marriage. The men who keep everything are the ones who rebuilt the desire, not just the erection. This is the emotional protocol no physical method teaches you."
      preview={{
        label: "Playbook Preview",
        items: ["💬|Desire Language", "🕯️|Reconnect Ritual", "🩵|Trust Rebuild"],
      }}
      pillar={[
        { icon: "💬", title: "Real Desire" },
        { icon: "🤝", title: "Partner Bond" },
        { icon: "♾️", title: "Lasting" },
      ]}
      selection={{ title: "💬|Yes, Add the Intimacy Playbook", detail: "Connection over performance · Instant access" }}
      price={PRICES.up6.charged}
      buyHref={CHECKOUT.up6}
      slot="up6"
      buyText="🔥 YES! RECONNECT US TONIGHT →"
      guarantee="✅ Private content · Discreet billing"
      declineTo={ROUTES.up7}
      declineText="No thanks, I'd rather risk losing her again"
    />
  );
}
