import { ProgramClient } from "@/components/ProgramClient";
import { programParams, WILDCARD } from "@/lib/static-params";

export const metadata = { title: "Program", robots: { index: false } };

export function generateStaticParams() {
  return [...programParams(), { slug: WILDCARD }];
}

export default async function ProgramDetailPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return <ProgramClient slug={slug} />;
}
