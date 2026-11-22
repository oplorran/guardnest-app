import type { MetadataRoute } from "next";
import { BASE_PATH } from "@/lib/base-path";

export const dynamic = "force-static";

const p = (path: string) => `${BASE_PATH}${path}`;

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Cash Club",
    short_name: "Cash Club",
    description: "Your AI trading app: lessons, accelerator and signals.",
    id: p("/app/inicio"),
    start_url: p("/app/inicio"),
    scope: BASE_PATH || "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#090909",
    theme_color: "#090909",
    lang: "en",
    dir: "ltr",
    categories: ["finance", "productivity"],
    icons: [
      { src: p("/icons/icon-192.png"), sizes: "192x192", type: "image/png", purpose: "any" },
      { src: p("/icons/icon-512.png"), sizes: "512x512", type: "image/png", purpose: "any" },
      { src: p("/icons/icon-512.png"), sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    shortcuts: [
      { name: "Home", url: p("/app/inicio"), icons: [{ src: p("/icons/icon-192.png"), sizes: "192x192" }] },
      { name: "Trade", url: p("/app/trade"), icons: [{ src: p("/icons/icon-192.png"), sizes: "192x192" }] },
    ],
  };
}
