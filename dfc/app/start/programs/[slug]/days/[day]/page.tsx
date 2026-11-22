import { ProgramDayClient } from "@/components/ProgramDayClient";
import { programDayParams, WILDCARD } from "@/lib/static-params";

export const metadata = { title: "Day", robots: { index: false } };

export function generateStaticParams() {
  return [...programDayParams(), { slug: WILDCARD, day: "1" }];
}

export default async function ProgramDayPage({ params }: { params: Promise<{ slug: string; day: string }> }) {
  const { slug, day } = await params;
  return <ProgramDayClient slug={slug} day={Number(day)} />;
}
