import { InviteClient } from "@/components/InviteClient";

export const metadata = { title: "Invitation", robots: { index: false } };

/**
 * Convites são criados em runtime pelo admin (localStorage), então não existe
 * lista para gerar no build. O export estático emite apenas o sentinela `_`;
 * o nginx/estático do guard faz fallback das URLs /invite/<token>/ para o
 * `/invite/_/index.html`, e o componente lê o token real do pathname.
 */
export function generateStaticParams() {
  return [{ token: "_" }];
}

export default function InvitePage() {
  return <InviteClient />;
}
