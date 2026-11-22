// Funil Cash Club (my-money) é servido pelo backend em /csc. O build é
// versionado e o Render não builda o Next, então o prefixo fica fixo no config.
const basePath = "/csc";

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Exportado como HTML estático, servido por express.static (sem runtime Next).
  // Por isso as rotas de API viram handlers Express em backend/src/routes/csc.js.
  output: "export",
  trailingSlash: true,
  basePath,
  assetPrefix: basePath,
  images: { unoptimized: true },
};

export default nextConfig;
