import type { NextConfig } from "next";

const dev = process.env.NODE_ENV !== "production";

/**
 * Content Security Policy. Everything is served from this origin: fonts, map
 * geometry and the WebAssembly engine are self-hosted and all third-party
 * APIs are called server-side, so the browser never talks to another origin.
 * 'wasm-unsafe-eval' allows compiling the engine; 'unsafe-inline' is needed
 * for Next's inline bootstrap scripts and for chart/inline styles.
 */
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'${dev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  `connect-src 'self'${dev ? " ws:" : ""}`,
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: csp },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "no-referrer" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=(), browsing-topics=()" },
];

const nextConfig: NextConfig = {
  // Self-contained server bundle for the Docker image (docker/web.Dockerfile).
  output: "standalone",
  // Pages are interactive client views that fetch from /api route handlers;
  // route handlers do their own caching in the platform cache (SQLite).
  cacheComponents: false,
  poweredByHeader: false,
  // web/AGENTS.md is maintained by hand (project style rules, e.g. no em-dashes);
  // stop `next dev` from rewriting its managed block.
  agentRules: false,
  // Pillar routes (ARCHITECTURE.md, ADR-008); the old paths stay valid.
  async redirects() {
    return [
      { source: "/markets", destination: "/explore/markets", permanent: true },
      { source: "/grid", destination: "/engineer/grid", permanent: true },
      { source: "/lab", destination: "/engineer/lab", permanent: true },
      { source: "/forecasting", destination: "/engineer/forecasting", permanent: true },
      { source: "/validation", destination: "/trust/validation", permanent: true },
      { source: "/sources", destination: "/trust/sources", permanent: true },
    ];
  },
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      // The engine and case library change only with a new build.
      { source: "/engine/:file*", headers: [{ key: "Cache-Control", value: "public, max-age=3600" }] },
      { source: "/cases/:file*", headers: [{ key: "Cache-Control", value: "public, max-age=3600" }] },
    ];
  },
};

export default nextConfig;
