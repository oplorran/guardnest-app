"use client";

import { usePathname } from "next/navigation";
import { stripBase } from "./base-path";

/** Valor de param que só existe em runtime (o export emite o sentinela `_`). */
export const WILDCARD = "_";

/**
 * Resolve params vindos de rotas dinâmicas quando o segmento é o sentinela.
 * O valor real é lido do pathname (do fim para o começo, na ordem dos params).
 */
export function useRuntimeParams<T extends string>(keys: T[]) {
  const pathname = stripBase(usePathname() || "");
  const segments = pathname.split("/").filter(Boolean);

  return (values: Partial<Record<T, string>>) => {
    const out = {} as Record<T, string>;
    keys.forEach((key, index) => {
      const straight = values[key];
      out[key] =
        straight && straight !== WILDCARD
          ? straight
          : segments[segments.length - keys.length + index] || straight || "";
    });
    return out;
  };
}
