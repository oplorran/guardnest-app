import { LessonClient } from "@/components/LessonClient";
import { lessonParams, WILDCARD } from "@/lib/static-params";

export function generateStaticParams() {
  return [...lessonParams(), { course: WILDCARD, slug: WILDCARD }];
}

export default async function LessonPage({ params }: { params: Promise<{ course: string; slug: string }> }) {
  const { course, slug } = await params;
  return <LessonClient courseSlug={course} lessonSlug={slug} />;
}
