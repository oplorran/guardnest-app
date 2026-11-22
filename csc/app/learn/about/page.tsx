import type { Metadata } from "next";
import { LearnShell } from "@/components/learn-shell";

export const metadata: Metadata = {
  title: "About MindfulMoney",
  description: "Who writes MindfulMoney, how the guides are researched, and what the site does not do.",
  robots: { index: true, follow: true },
};

export default function AboutPage() {
  return (
    <LearnShell kicker="About" title="Plain-language money education, with no product to push">
      <p>
        MindfulMoney is an independent publication about everyday personal finance and the technology
        that keeps reshaping it. We started it for one reason: most money content online is either too
        abstract to act on or written to sell something.
      </p>
      <p>
        Every guide here is written for someone who has ten minutes and no finance background — a
        budgeting routine, an emergency fund sized to real risk, the compound-interest math that
        actually matters early, and the red flags that show up before a scam takes your money.
      </p>
      <h2 style={{ fontSize: 22, fontWeight: 800, color: "#0f172a", margin: "30px 0 12px" }}>How we work</h2>
      <p>
        Articles are researched from primary sources — regulator publications, central-bank primers and
        peer-reviewed work — then rewritten in plain English. Numbers are rounded so the reasoning stays
        readable; the formula behind them is always shown. When a topic is genuinely contested, we say so
        instead of picking the most dramatic side.
      </p>
      <h2 style={{ fontSize: 22, fontWeight: 800, color: "#0f172a", margin: "30px 0 12px" }}>What we don&apos;t do</h2>
      <p>
        We don&apos;t sell financial products, we don&apos;t manage money, and we don&apos;t promise returns.
        Nothing published here is personalized investment advice — it&apos;s education you apply to your
        own situation.
      </p>
      <h2 style={{ fontSize: 22, fontWeight: 800, color: "#0f172a", margin: "30px 0 12px" }}>Corrections</h2>
      <p>
        If something is wrong or out of date, tell us through the contact page and we&apos;ll fix it, with a
        note on the article when the change is substantive.
      </p>
    </LearnShell>
  );
}
