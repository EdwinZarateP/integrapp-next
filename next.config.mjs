/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'export',
  // Directorio de compilación: por defecto .next; con NEXT_DIST_DIR se aísla
  // (p. ej. si otro proceso tiene .next tomado: builds y dev en paralelo).
  ...(process.env.NEXT_DIST_DIR ? { distDir: process.env.NEXT_DIST_DIR } : {}),
  basePath: '/integrapp',
  assetPrefix: '/integrapp',
  trailingSlash: true,
  images: {
    unoptimized: true,
    remotePatterns: [
      {
        protocol: "https",
        hostname: "storage.googleapis.com",
      },
    ],
  },
};

export default nextConfig;
