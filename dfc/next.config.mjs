// Funil Vireon (disfunc) é servido pelo backend em /dfc. O build é versionado
// e o Render não builda o Next, então o prefixo fica fixo no config.
const basePath = "/dfc";

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Exportado como HTML estático, servido por express.static (sem runtime Next).
  output: "export",
  trailingSlash: true,
  basePath,
  assetPrefix: basePath,
  images: { unoptimized: true },
};

export default nextConfig;
