import os from "node:os";
import path from "node:path";
import { defineConfig } from "playwright/test";

/**
 * End-to-end browser tests (npm run test:e2e). They start the production
 * build by themselves; E2E_BASE_URL tests a server that already runs, which
 * must be in public data mode.
 */
const port = Number(process.env.E2E_PORT || 3990);
const external = process.env.E2E_BASE_URL;

export default defineConfig({
  testDir: "e2e",
  // Not *.test.ts: those belong to vitest.
  testMatch: "*.e2e.ts",
  outputDir: path.join(os.tmpdir(), "openflux-e2e"),
  fullyParallel: true,
  workers: 3,
  forbidOnly: !!process.env.CI,
  // A test that only passes the second time is a defect to look at.
  retries: 0,
  // The engine starts in a second, and in more than five on a busy machine with a cold server.
  expect: { timeout: 15_000 },
  reporter: process.env.CI ? [["list"], ["github"]] : "list",
  use: {
    baseURL: external || `http://127.0.0.1:${port}`,
    viewport: { width: 1280, height: 900 },
    contextOptions: { reducedMotion: "reduce" },
    // Another Chromium than the one this version of Playwright downloads.
    launchOptions: process.env.E2E_CHROMIUM ? { executablePath: process.env.E2E_CHROMIUM } : {},
    // As in reality: a reader in another time zone than the server.
    timezoneId: "Europe/Brussels",
    trace: "retain-on-failure",
  },
  webServer: external
    ? undefined
    : {
        command: `npx next start -H 127.0.0.1 -p ${port}`,
        url: `http://127.0.0.1:${port}/engineer/lab`,
        reuseExistingServer: false,
        env: {
          TZ: "UTC",
          NEXT_TELEMETRY_DISABLED: "1",
          OPENFLUX_DATA_MODE: "public",
          OPENFLUX_INGEST: "off",
          OPENFLUX_OFFLINE: "1",
          OPENFLUX_CACHE_DIR: path.join(os.tmpdir(), "openflux-e2e-store"),
        },
      },
});
