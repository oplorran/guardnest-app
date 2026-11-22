import { ItemClient } from "@/components/ItemClient";
import { discoverParams, WILDCARD } from "@/lib/static-params";

export const metadata = { title: "Discover", robots: { index: false } };

export function generateStaticParams() {
  return [...discoverParams(), { category: WILDCARD, slug: WILDCARD }];
}

export default async function DiscoverItemPage({
  params,
}: {
  params: Promise<{ category: string; slug: string }>;
}) {
  const { category, slug } = await params;
  return <ItemClient category={category} slug={slug} />;
}
