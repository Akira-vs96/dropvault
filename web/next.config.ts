import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Enable static export in production builds (Cloudflare Pages) while keeping dynamic routes working in `next dev`
  output: process.env.NODE_ENV === "production" ? "export" : undefined,
  trailingSlash: true,
  images: {
    unoptimized: true,
  },
  experimental: {
    optimizePackageImports: ["lucide-react"],
  },
};

export default nextConfig;
