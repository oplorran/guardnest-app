import Link from "next/link";
import type { ReactNode } from "react";

/**
 * Casca das páginas institucionais da white page (About/Privacy/Contact).
 * Mesmo header, footer e paleta do índice `/learn`, para o visitante bloqueado
 * não perceber que saiu do blog.
 */
export function LearnShell({ title, kicker, children }: { title: string; kicker: string; children: ReactNode }) {
  return (
    <main style={{ minHeight: "100vh", background: "#f8fafc", color: "#0f172a", fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, sans-serif" }}>
      <header style={{ borderBottom: "1px solid #e2e8f0", background: "#fff" }}>
        <div style={{ maxWidth: 1080, margin: "0 auto", padding: "18px 20px", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <Link href="/learn" style={{ display: "flex", alignItems: "center", gap: 10, textDecoration: "none", color: "inherit" }}>
            <div style={{ width: 32, height: 32, borderRadius: 8, background: "linear-gradient(135deg,#10b981,#059669)", display: "flex", alignItems: "center", justifyContent: "center", color: "#fff", fontWeight: 800, fontSize: 18 }}>M</div>
            <span style={{ fontWeight: 800, fontSize: 18, letterSpacing: "-0.3px" }}>MindfulMoney</span>
          </Link>
          <nav style={{ display: "flex", gap: 22, fontSize: 14 }}>
            <Link href="/learn" style={{ color: "#475569", textDecoration: "none" }}>Articles</Link>
            <Link href="/learn/about" style={{ color: "#475569", textDecoration: "none" }}>About</Link>
            <Link href="/learn/privacy" style={{ color: "#475569", textDecoration: "none" }}>Privacy</Link>
            <Link href="/learn/contact" style={{ color: "#475569", textDecoration: "none" }}>Contact</Link>
          </nav>
        </div>
      </header>

      <section style={{ background: "#fff", borderBottom: "1px solid #e2e8f0" }}>
        <div style={{ maxWidth: 760, margin: "0 auto", padding: "48px 20px 36px" }}>
          <span style={{ display: "inline-block", fontSize: 12, fontWeight: 700, textTransform: "uppercase", letterSpacing: "1px", color: "#059669", background: "#ecfdf5", padding: "5px 11px", borderRadius: 99, marginBottom: 14 }}>{kicker}</span>
          <h1 style={{ fontSize: 34, lineHeight: 1.2, fontWeight: 800, letterSpacing: "-0.8px", margin: 0 }}>{title}</h1>
        </div>
      </section>

      <section style={{ maxWidth: 760, margin: "0 auto", padding: "36px 20px 56px" }}>
        <article style={{ fontSize: 16.5, lineHeight: 1.75, color: "#334155" }}>{children}</article>
        <p style={{ marginTop: 32, fontSize: 14 }}>
          <Link href="/learn" style={{ color: "#059669", textDecoration: "none", fontWeight: 600 }}>← Back to all articles</Link>
        </p>
      </section>

      <footer style={{ borderTop: "1px solid #e2e8f0", background: "#f1f5f9" }}>
        <div style={{ maxWidth: 1080, margin: "0 auto", padding: "32px 20px", display: "flex", flexWrap: "wrap", justifyContent: "space-between", gap: 20, fontSize: 14, color: "#64748b" }}>
          <div style={{ maxWidth: 360 }}>
            <div style={{ fontWeight: 800, color: "#0f172a", marginBottom: 8 }}>MindfulMoney</div>
            <p style={{ margin: 0, lineHeight: 1.6 }}>Independent financial education. We do not sell financial products or provide personalized investment advice.</p>
          </div>
          <div style={{ display: "flex", gap: 40 }}>
            <div>
              <div style={{ fontWeight: 700, color: "#334155", marginBottom: 10 }}>Topics</div>
              <div style={{ display: "flex", flexDirection: "column", gap: 7 }}>
                <Link href="/learn/budget-50-30-20" style={{ color: "#64748b", textDecoration: "none" }}>Budgeting</Link>
                <Link href="/learn/emergency-fund" style={{ color: "#64748b", textDecoration: "none" }}>Saving</Link>
                <Link href="/learn/compound-interest" style={{ color: "#64748b", textDecoration: "none" }}>Investing</Link>
                <Link href="/learn/avoid-scams" style={{ color: "#64748b", textDecoration: "none" }}>Safety</Link>
              </div>
            </div>
            <div>
              <div style={{ fontWeight: 700, color: "#334155", marginBottom: 10 }}>Company</div>
              <div style={{ display: "flex", flexDirection: "column", gap: 7 }}>
                <Link href="/learn/about" style={{ color: "#64748b", textDecoration: "none" }}>About</Link>
                <Link href="/learn/privacy" style={{ color: "#64748b", textDecoration: "none" }}>Privacy Policy</Link>
                <Link href="/learn/contact" style={{ color: "#64748b", textDecoration: "none" }}>Contact</Link>
              </div>
            </div>
          </div>
        </div>
        <div style={{ borderTop: "1px solid #e2e8f0", padding: "16px 20px", textAlign: "center", fontSize: 13, color: "#94a3b8" }}>
          © 2026 MindfulMoney. All rights reserved. Educational content only — not financial advice.
        </div>
      </footer>
    </main>
  );
}
