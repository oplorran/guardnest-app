import type { Metadata } from "next";
import { Pv11Vsl } from "@/components/pv11/vsl";

export const metadata: Metadata = {
  title: "AI Program · Activation",
  description: "Watch the 4-minute video to unlock your withdrawals.",
};

export default function Page() {
  // pitch do VTurb: 19:40 — o botão surge e libera no mesmo segundo
  return <Pv11Vsl fallback={404} next="/hotwt/up1" event="pv11" ctaAt={19 * 60 + 40} ctaLead={0} />;
}
