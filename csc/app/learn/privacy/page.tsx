import type { Metadata } from "next";
import { LearnShell } from "@/components/learn-shell";

export const metadata: Metadata = {
  title: "Privacy Policy — MindfulMoney",
  description: "What MindfulMoney collects, why, and how to have it removed.",
  robots: { index: true, follow: true },
};

export default function PrivacyPage() {
  return (
    <LearnShell kicker="Privacy" title="What we collect, and what we don't">
      <p style={{ fontSize: 14, color: "#64748b", marginTop: 0 }}>Last updated: November 2026</p>
      <p>
        This site is a publication. There is no account, no checkout and no paywall — so the data we hold
        is deliberately small.
      </p>
      <h2 style={{ fontSize: 22, fontWeight: 800, color: "#0f172a", margin: "30px 0 12px" }}>Analytics</h2>
      <p>
        We use aggregate analytics to see which articles are read and where readers drop off. It records
        page views, referrer, coarse device and country. It is not used to build an advertising profile.
      </p>
      <h2 style={{ fontSize: 22, fontWeight: 800, color: "#0f172a", margin: "30px 0 12px" }}>Advertising parameters</h2>
      <p>
        If you arrived from a paid campaign, the link carries tracking parameters (for example{" "}
        <code>fbclid</code> or <code>utm_source</code>). They tell us which campaign brought you here and
        are stored in a first-party cookie so your visit stays consistent while you read.
      </p>
      <h2 style={{ fontSize: 22, fontWeight: 800, color: "#0f172a", margin: "30px 0 12px" }}>Email</h2>
      <p>
        The newsletter is optional. If you subscribe, your address is used only to send the newsletter
        and is removed as soon as you unsubscribe or ask us to delete it.
      </p>
      <h2 style={{ fontSize: 22, fontWeight: 800, color: "#0f172a", margin: "30px 0 12px" }}>Your rights</h2>
      <p>
        You can request a copy or the deletion of anything tied to you through the contact page. We answer
        within a few business days.
      </p>
    </LearnShell>
  );
}
