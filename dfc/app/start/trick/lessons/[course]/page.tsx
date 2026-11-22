import { CourseClient } from "@/components/CourseClient";
import { courseParams, WILDCARD } from "@/lib/static-params";

export function generateStaticParams() {
  return [...courseParams(), { course: WILDCARD }];
}

export default async function CoursePage({ params }: { params: Promise<{ course: string }> }) {
  const { course } = await params;
  return <CourseClient slug={course} />;
}
