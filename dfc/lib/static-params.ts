/**
 * Params conhecidos em build time para as rotas dinâmicas do export estático.
 *
 * O funil é exportado (`output: "export"`) e servido pelo express.static do
 * backend. Rotas dinâmicas precisam de generateStaticParams; aqui ficam todos os
 * valores que existem hoje. Valores criados em runtime pelo admin (itens novos,
 * convites, programas novos) usam um param sentinela `_` que o componente
 * resolve pelo pathname/hash no cliente.
 */

import { CATEGORIES } from "./content";
import { PROGRAMS } from "./programs";
import { COURSE_LESSONS } from "./lessons";
import { RECIPES } from "./recipes";

/** Param curinga usado no lugar de um id que só existe em runtime. */
export const WILDCARD = "_";

/** Itens do discover: categorias x itens. */
export function discoverParams() {
  const out: { category: string; slug: string }[] = [];
  for (const category of CATEGORIES) {
    for (const item of category.items) out.push({ category: category.slug, slug: item.slug });
  }
  return out;
}

export function categoryParams() {
  return CATEGORIES.map((category) => ({ category: category.slug }));
}

export function programParams() {
  return PROGRAMS.map((program) => ({ slug: program.slug }));
}

export function programDayParams() {
  const out: { slug: string; day: string }[] = [];
  for (const program of PROGRAMS) {
    for (const week of program.weeks) {
      for (const day of week.days) out.push({ slug: program.slug, day: String(day.dayNumber) });
    }
  }
  return out;
}

export function courseParams() {
  return COURSE_LESSONS.map((course) => ({ course: course.slug }));
}

export function lessonParams() {
  const out: { course: string; slug: string }[] = [];
  for (const course of COURSE_LESSONS) {
    for (const lesson of course.lessons) out.push({ course: course.slug, slug: lesson.slug });
  }
  return out;
}

export function recipeParams() {
  return RECIPES.map((recipe) => ({ id: recipe.id }));
}
