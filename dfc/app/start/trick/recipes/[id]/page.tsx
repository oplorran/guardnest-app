import { RecipeClient } from "@/components/RecipeClient";
import { recipeParams, WILDCARD } from "@/lib/static-params";

export function generateStaticParams() {
  return [...recipeParams(), { id: WILDCARD }];
}

export default async function RecipePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <RecipeClient id={id} />;
}
