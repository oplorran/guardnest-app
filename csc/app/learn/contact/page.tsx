import type { Metadata } from "next";
import { LearnShell } from "@/components/learn-shell";

export const metadata: Metadata = {
  title: "Contact — MindfulMoney",
  description: "How to reach the MindfulMoney editorial team.",
  robots: { index: true, follow: true },
};

const ROWS = [
  { label: "Editorial & corrections", value: "editorial@mindfulmoney.site" },
  { label: "Privacy requests", value: "privacy@mindfulmoney.site" },
  { label: "Response time", value: "Usually within 2 business days" },
];

export default function ContactPage() {
  return (
    <LearnShell kicker="Contact" title="Reach the editorial team">
      <p style={{ marginTop: 0 }}>
        Questions about an article, a correction, a privacy request or a partnership — pick the right
        inbox and we&apos;ll get back to you.
      </p>
      <div style={{ marginTop: 24, border: "1px solid #e2e8f0", borderRadius: 14, overflow: "hidden", background: "#fff" }}>
        {ROWS.map((r, i) => (
          <div
            key={r.label}
            style={{
              display: "flex",
              flexWrap: "wrap",
              gap: 8,
              justifyContent: "space-between",
              padding: "16px 18px",
              borderTop: i === 0 ? "none" : "1px solid #e2e8f0",
              fontSize: 15,
            }}
          >
            <span style={{ color: "#64748b" }}>{r.label}</span>
            <span style={{ fontWeight: 600, color: "#0f172a" }}>{r.value}</span>
          </div>
        ))}
      </div>
      <p style={{ marginTop: 24, fontSize: 15, color: "#64748b" }}>
        We don&apos;t give personalized investment advice by email, but if a guide is unclear we&apos;re
        happy to rewrite it.
      </p>
    </LearnShell>
  );
}
