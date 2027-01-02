import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { NextConfig } from "next";

const dev = process.env.NODE_ENV !== "production";

/**
 * Content Security Policy. Everything is served from this origin: fonts, map
 * geometry and the WebAssembly engine are self-hosted and all third-party
 * APIs are called server-side, so the browser never talks to another origin.
 * 'wasm-unsafe-eval' allows compiling the engine; 'unsafe-inline' is needed
 * for Next's inline bootstrap scripts and for chart/inline styles.
 */
const csp = (ancestors: string) => [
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
  `frame-ancestors ${ancestors}`,
].join("; ");

/**
 * Fingerprint of the browser engine, part of the address of its files. Their names stay
 * the same between builds, and a CDN may keep the scripts but not the WebAssembly file.
 */
function engineVersion(): string {
  const hash = createHash("sha256");
  for (const file of ["worker.js", "openflux_wasm.js", "openflux_wasm_bg.wasm"]) {
    const at = path.join(process.cwd(), "public", "engine", file);
    if (fs.existsSync(at)) hash.update(fs.readFileSync(at));
  }
  return hash.digest("hex").slice(0, 12);
}

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "no-referrer" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()" },
];

const nextConfig: NextConfig = {
  env: { NEXT_PUBLIC_ENGINE_VERSION: engineVersion() },
  // Self-contained server bundle for the Docker image (docker/web.Dockerfile).
  output: "standalone",
  // Pages are interactive client views that fetch from /api route handlers;
  // route handlers do their own caching in the platform cache (SQLite).
  cacheComponents: false,
  poweredByHeader: false,
  // Every page comes with its title and description in the head. By default they may follow at the end of the
  // body when the server is busy, where a program that reads only the head misses them. Ours take milliseconds.
  htmlLimitedBots: /.*/,
  // The screenshots have their final size and format (scripts/screenshots.mjs); a server with a
  // read-only file system could not keep the results of converting them.
  images: { unoptimized: true },
  // web/AGENTS.md is maintained by hand (project style rules, e.g. no em-dashes);
  // stop `next dev` from rewriting its managed block.
  agentRules: false,
  // Pillar routes (ARCHITECTURE.md, ADR-008); the old paths stay valid.
  async redirects() {
    return [
      { source: "/nl/stroomprijs", destination: "/nl/stroomprijs/be", permanent: false },
      { source: "/de/strompreis", destination: "/de/strompreis/de-lu", permanent: false },
      { source: "/fr/prix-electricite", destination: "/fr/prix-electricite/fr", permanent: false },
      // One address for every page: search engines see http:// and www. as other sites. Cloudflare
      // tells in this header that a visitor came without encryption.
      { source: "/:path*", has: [{ type: "host", value: "www\\.(?<domain>.+)" }], destination: "https://:domain/:path*", permanent: true },
      {
        source: "/:path*",
        has: [
          { type: "header", key: "cf-visitor", value: '.*"scheme":"http".*' },
          { type: "host", value: "(?<domain>.+)" },
        ],
        destination: "https://:domain/:path*",
        permanent: true,
      },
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
      {
        source: "/((?!embed/).*)",
        headers: [
          { key: "Content-Security-Policy", value: csp("'none'") },
          { key: "X-Frame-Options", value: "DENY" },
        ],
      },
      // Interactive networks for other sites. There is nothing to click that acts for a visitor.
      { source: "/embed/:path*", headers: [{ key: "Content-Security-Policy", value: csp("*") }] },
      // The engine and case library change only with a new build.
      { source: "/engine/:file*", headers: [{ key: "Cache-Control", value: "public, max-age=3600" }] },
      { source: "/cases/:file*", headers: [{ key: "Cache-Control", value: "public, max-age=3600" }] },
    ];
  },
};

export default nextConfig;
