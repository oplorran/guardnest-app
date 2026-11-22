import { SecretLessonClient } from "@/components/SecretLessonClient";
import { MODULES } from "@/lib/content";
import { WILDCARD } from "@/lib/static-params";

export function generateStaticParams() {
  // A rota é de AULA de segredo; os ids vêm das aulas de todos os módulos.
  return [
    ...MODULES.flatMap((module) => module.lessons.map((lesson) => ({ id: lesson.id }))),
    { id: WILDCARD },
  ];
}

export default async function SecretLessonPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <SecretLessonClient id={id} />;
}
