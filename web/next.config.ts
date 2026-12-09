import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Self-contained server bundle for the Docker image (see /Dockerfile.web).
  output: "standalone",
  // Pages are interactive client views that fetch from /api route handlers;
  // route handlers do their own caching in the platform cache (SQLite).
  cacheComponents: false,
  poweredByHeader: false,
};

export default nextConfig;
