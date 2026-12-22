#!/usr/bin/env node
/**
 * Refreshes the screenshots on the landing page (public/screens/) from a
 * running server: npm start, then
 *   node scripts/screenshots.mjs [base URL, default http://localhost:3000]
 */
import { chromium } from "playwright";

const BASE = (process.argv[2] || "http://localhost:3000").replace(/\/$/, "");
const SHOTS = [
  { path: "/explore/overview", file: "explore-overview.png" },
  { path: "/engineer/grid", file: "grid-workbench.png" },
];

const browser = await chromium.launch().catch(() => chromium.launch({ channel: "chrome" }));
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: "reduce" });
  for (const s of SHOTS) {
    await page.goto(BASE + s.path, { waitUntil: "load", timeout: 90_000 });
    await page.waitForFunction(() => !document.querySelector(".loading-bar") && !/Loading[^\n]*…/.test(document.body.innerText), null, { timeout: 90_000 }).catch(() => {});
    await page.waitForTimeout(4000);
    await page.screenshot({ path: new URL(`../public/screens/${s.file}`, import.meta.url).pathname });
    console.log(`public/screens/${s.file}`);
  }
} finally {
  await browser.close();
}
