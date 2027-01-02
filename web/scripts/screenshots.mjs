#!/usr/bin/env node
/**
 * Refreshes the pictures on the landing page and the pillar pages (public/screens/)
 * from a running server: npm start, then
 *   node scripts/screenshots.mjs [base URL, default http://localhost:3000] [part of a file name]
 */
import { chromium } from "playwright";
import sharp from "sharp";

const BASE = (process.argv[2] || "http://localhost:3000").replace(/\/$/, "");
const LAB = "/engineer/lab?run=1&experiment=";

/**
 * `at` is the element whose top left corner the picture starts at (default: the page
 * below the navigation), `width` how much of the page it shows (default: the width of
 * the element), `down` how far below that corner to start and `margin` how much to add
 * around it (CSS pixels), `out` its size in pixels, `window` and `screen` the height and width of the window.
 */
const STUDY = { out: [960, 540], at: ".figure [role=img]" };
const TOOL = { out: [800, 450], width: 1100 };
const SHARE = { out: [1200, 630], at: ".topbar", screen: 1200, type: "jpg" };
const SHOTS = [
  { file: "grid-workbench", path: "/engineer/grid?case=pglib_case118_ieee", out: [1280, 800], width: 1280, window: 894 },
  { ...STUDY, file: "study-outages", path: `${LAB}n-2&case=pglib_case118_ieee&method=ac` },
  { ...STUDY, file: "study-year", path: `${LAB}load-profile&case=pglib_case39_epri&balance=1` },
  { ...STUDY, file: "study-collapse", path: `${LAB}maximum-loading&case=pglib_case118_ieee&direction=load_and_generation` },
  { ...STUDY, file: "study-line", path: "/engineer/grid?case=pglib_case118_ieee&out=96", at: ".canvas-area", window: 780 },
  { ...STUDY, file: "study-capacity", path: `${LAB}capacity&case=pglib_case118_ieee&connect=generation`, at: ".capacity-map svg", down: 190 },
  { ...STUDY, file: "study-share", path: "/learn/guides/flexible-connection", at: ".shared-key", margin: 16 },
  { ...TOOL, file: "tool-grid", path: "/engineer/grid?case=pglib_case118_ieee", width: 1280, window: 814 },
  { ...TOOL, file: "tool-lab", path: `${LAB}load-profile&case=pglib_case39_epri&balance=1`, at: ".content" },
  { ...TOOL, file: "tool-networks", path: "/engineer/networks/pglib_case118_ieee" },
  { ...TOOL, file: "tool-forecasting", path: "/engineer/forecasting", at: ".content" },
  { ...TOOL, file: "tool-convert", path: "/engineer/convert" },
  { ...TOOL, file: "tool-calculators", path: "/engineer/calculators", width: 1240 },
  { ...TOOL, file: "tool-newton-raphson", path: "/engineer/newton-raphson", at: ".steps .ybus-head", margin: 20, width: 760 },
  { ...TOOL, file: "tool-per-unit", path: "/engineer/per-unit", at: ".calculator", margin: 20, width: 960 },
  { ...TOOL, file: "tool-y-bus", path: "/engineer/y-bus", at: ".ybus .ybus-head", margin: 20, width: 760 },
  { ...TOOL, file: "tool-short-circuit", path: "/engineer/short-circuit", at: ".faults .ybus-head", margin: 20, width: 760 },
  { ...TOOL, file: "tool-economic-dispatch", path: "/engineer/economic-dispatch", at: ".faults .ybus-head", margin: 20, width: 760 },
  { ...TOOL, file: "tool-locational-prices", path: "/engineer/locational-prices", at: ".lmp .ybus-head", margin: 20, width: 980 },
  { ...TOOL, file: "tool-transient-stability", path: "/engineer/transient-stability", at: ".swing .ybus-head", margin: 20, width: 980 },
  { ...TOOL, file: "tool-ptdf-lodf", path: "/engineer/ptdf-lodf", at: ".ybus .ybus-head", margin: 20, width: 760 },
  { ...TOOL, file: "tool-line-rating", path: "/engineer/line-rating", at: ".rating-curve", margin: 16, width: 600 },
  { ...TOOL, file: "tool-sag-tension", path: "/engineer/sag-tension", at: ".sag-span", margin: 16, width: 600 },
  { ...TOOL, file: "tool-line-parameters", path: "/engineer/line-parameters", at: ".tower", margin: 16, width: 560 },
  { ...TOOL, file: "tool-transformer-tests", path: "/engineer/transformer-tests", at: ".transformer-circuit", margin: 16, width: 600 },
  { ...TOOL, file: "tool-synchronous-generator", path: "/engineer/synchronous-generator", at: ".capability", margin: 8, width: 740 },
  { ...TOOL, file: "tool-symmetrical-components", path: "/engineer/symmetrical-components", at: ".dials", margin: 16, width: 740 },
  { ...TOOL, file: "tool-three-phase-power", path: "/engineer/three-phase-power", at: ".power-triangle", margin: 16, width: 600 },
  { ...TOOL, file: "tool-transformer-short-circuit", path: "/engineer/transformer-short-circuit", at: ".fault-along", margin: 16, width: 600 },
  { ...TOOL, file: "tool-relay-coordination", path: "/engineer/relay-coordination", at: ".relay-curves", margin: 16, width: 600 },
  { ...TOOL, file: "tool-induction-motor", path: "/engineer/induction-motor", at: ".motor-curve", margin: 16, width: 600 },
  { ...TOOL, file: "tool-frequency-control", path: "/engineer/frequency-control", at: ".motor-curve", margin: 16, width: 600 },
  { ...TOOL, file: "tool-voltage-drop", path: "/engineer/voltage-drop", at: ".drop-along", margin: 16, width: 600 },
  { ...TOOL, file: "tool-pv-curve", path: "/engineer/pv-curve", at: ".pv-curve", margin: 16, width: 600 },
  { ...TOOL, file: "tool-power-factor", path: "/engineer/power-factor", at: ".power-triangle", margin: 16, width: 600 },
  { ...TOOL, file: "tool-transmission-line", path: "/engineer/transmission-line", at: ".phasors", margin: 16, width: 600 },
  { ...TOOL, file: "tool-api", path: "/engineer/api" },
  { ...TOOL, file: "tool-install", path: "/engineer/install" },
  { ...TOOL, file: "tool-prices", path: "/explore/prices/be", at: ".content", down: 425, width: 1010 },
  { ...TOOL, file: "tool-overview", path: "/explore/overview", at: ".content" },
  { ...TOOL, file: "tool-markets", path: "/explore/markets", at: ".content" },
  { ...TOOL, file: "tool-battery", path: "/explore/battery?zone=DE-LU&day=2026-07-01", at: ".content", down: 650 },
  { ...TOOL, file: "tool-validation", path: "/trust/validation" },
  { ...TOOL, file: "tool-sources", path: "/trust/sources" },
  // Link previews: the top of the page as somebody sees it who opens the link.
  { ...SHARE, file: "share-grid", path: "/engineer/grid?case=pglib_case118_ieee", window: 630 },
  { ...SHARE, file: "share-lab", path: `${LAB}load-profile&case=pglib_case39_epri&balance=1`, at: ".content" },
  { ...SHARE, file: "share-battery", path: "/explore/battery?zone=DE-LU&day=2026-07-01", at: ".content" },
  ...["networks", "forecasting", "convert", "calculators", "newton-raphson", "per-unit", "y-bus", "short-circuit", "economic-dispatch", "locational-prices", "transient-stability", "ptdf-lodf", "line-parameters", "line-rating", "sag-tension", "transformer-tests", "symmetrical-components", "synchronous-generator", "three-phase-power", "transformer-short-circuit", "relay-coordination", "induction-motor", "frequency-control", "voltage-drop", "power-factor", "pv-curve", "transmission-line", "api", "install", "python"].map((page) => ({ ...SHARE, file: `share-${page}`, path: `/engineer/${page}` })),
].filter((s) => s.file.includes(process.argv[3] ?? ""));

const browser = await chromium.launch().catch(() => chromium.launch({ channel: "chrome" }));
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 1600 }, deviceScaleFactor: 2, reducedMotion: "reduce" });
  for (const s of SHOTS) {
    await page.setViewportSize({ width: s.screen ?? 1280, height: s.window ?? 1600 });
    await page.goto(BASE + s.path, { waitUntil: "load", timeout: 90_000 });
    await page.waitForFunction(() => !document.querySelector(".loading-bar") && !/Loading[^\n]*…/.test(document.body.innerText), null, { timeout: 90_000 }).catch(() => {});
    await page.waitForTimeout(5000);
    const from = page.locator(s.at ?? "#main").first();
    await from.evaluate((e) => window.scrollTo(0, e.getBoundingClientRect().top + window.scrollY - 200));
    const box = await from.boundingBox();
    const margin = s.margin ?? 0;
    const width = (s.width ?? box.width) + 2 * margin;
    const height = (width * s.out[1]) / s.out[0];
    const shot = await page.screenshot({ clip: { x: box.x - margin, y: box.y - margin + (s.down ?? 0), width, height } });
    const picture = sharp(shot).resize(...s.out);
    const name = `public/screens/${s.file}.${s.type ?? "webp"}`;
    // Not every program that shows link previews can read WebP.
    await (s.type === "jpg" ? picture.jpeg({ quality: 84, mozjpeg: true }) : picture.webp({ quality: 84 })).toFile(new URL(`../${name}`, import.meta.url).pathname);
    console.log(name);
  }
} finally {
  await browser.close();
}
