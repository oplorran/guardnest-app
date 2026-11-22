import { CategoryClient } from "@/components/CategoryClient";
import { categoryParams, WILDCARD } from "@/lib/static-params";

export const metadata = { title: "Discover", robots: { index: false } };

export function generateStaticParams() {
  return [...categoryParams(), { category: WILDCARD }];
}

export default async function DiscoverCategoryPage({ params }: { params: Promise<{ category: string }> }) {
  const { category } = await params;
  return <CategoryClient category={category} />;
}
