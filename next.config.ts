import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: process.env.STANDALONE_BUILD === "true" ? "standalone" : undefined,
  async rewrites() {
    const backend = (process.env.BACKEND_URL ?? "http://127.0.0.1:3101").replace(/\/$/, "");
    return [
      { source: "/api/:path*", destination: `${backend}/api/:path*` },
      { source: "/upload/:path*", destination: `${backend}/upload/:path*` }
    ];
  },
  distDir: process.env.NODE_ENV === "development" ? ".next" : ".next-production",
  poweredByHeader: false,
  images: {
    formats: ["image/avif", "image/webp"]
  }
};

export default nextConfig;
