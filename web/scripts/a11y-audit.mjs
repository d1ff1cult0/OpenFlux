#!/usr/bin/env node
/**
 * Automated accessibility audit: runs axe-core (WCAG 2.0/2.1 A and AA rules)
 * on every page of a running OpenFlux web server and prints the violations.
 *
 *   npm run build && npm start &        # or npm run dev
 *   npm run audit:a11y                  # A11Y_BASE_URL defaults to http://localhost:3000
 *
 * Besides each page as loaded, it audits interactive states of the Grid
 * workbench (every inspector tab, a selected bus) and the Simulation lab
 * (finished N-1 and load-scaling runs on IEEE 14).
 *
 * Exit status 1 if any page has a violation of impact "serious" or
 * "critical"; minor and moderate violations are reported but do not fail.
 * `--json <file>` also writes the full axe results. Pages are audited four at
 * a time (A11Y_JOBS); A11Y_ONLY=/engineer limits the run to paths that start
 * with one of its comma-separated prefixes.
 *
 * Browser: Playwright's bundled Chromium if installed
 * (`npx playwright install chromium`), otherwise the local Google Chrome.
 */

import fs from "node:fs";
import { createRequire } from "node:module";
import { chromium } from "playwright";

const require = createRequire(import.meta.url);
const AXE_SOURCE = fs.readFileSync(require.resolve("axe-core/axe.min.js"), "utf8");

const BASE = (process.env.A11Y_BASE_URL || "http://localhost:3000").replace(/\/$/, "");
const PAGES = ["/", "/learn", "/learn/practice", "/learn/power-flow-fundamentals", "/learn/power-flow-fundamentals/per-unit", "/learn/power-flow-fundamentals/three-phase", "/learn/power-flow-fundamentals/network-model", "/learn/power-flow-fundamentals/power-flow", "/learn/power-flow-fundamentals/security", "/learn/guides/flexible-connection", "/teach", "/explore", "/explore/prices", "/explore/prices/be", "/nl/stroomprijs/be", "/explore/overview", "/explore/markets", "/explore/battery", "/nl/thuisbatterij", "/engineer", "/engineer/grid", "/engineer/lab", "/engineer/networks", "/engineer/networks/pglib_case118_ieee", "/embed/pglib_case14_ieee", "/embed/own#network=tZJbbsIwEEW3Us13ivIoFc1WKhQZmBArfmE7Bgmx905sQlMJiaqif7bn-tw7Hp-h1VYyDzVog6oVw2mh0B-17SGDgNZxraDOM1BMIqmq183gXozVG4GSJBvmsJGBQV3kpKIiOqg_z8B3dJRBzxUtwAm27Sd5H6hUkDrIxgxRFlizw300okPJVSzki4-0Z6ckXBSXLKHLG9qEZ3Krb-7hKdw1QSxT2-76Lq3VMiK8nnchuELys1dOTpXTtF4RIq3pFjONZZ7ryDDdmM91vPW3PFTFhqWZqEGIDCidQxv4lgbo7YBjrz9iVL-JUfxbivJRimL2GMtnx6AB7VEhKbVNI6JPnICNPEbKYQTYadoOvdFc-euI87coIG4SJZtD_ATzk3v9R6dyclo9tCr_aEU9Cs12s_aqybRYzlzf8_uXXTcoP95eX74A", "/engineer/forecasting", "/engineer/api", "/engineer/convert", "/engineer/per-unit", "/engineer/calculators", "/engineer/newton-raphson", "/engineer/y-bus", "/engineer/short-circuit", "/engineer/economic-dispatch", "/engineer/locational-prices", "/engineer/transient-stability", "/engineer/ptdf-lodf", "/engineer/line-parameters", "/engineer/line-rating", "/engineer/sag-tension", "/engineer/three-phase-power", "/engineer/transformer-short-circuit", "/engineer/relay-coordination", "/engineer/induction-motor", "/engineer/frequency-control", "/engineer/voltage-drop", "/engineer/symmetrical-components", "/engineer/synchronous-generator", "/engineer/power-factor", "/engineer/pv-curve", "/engineer/transformer-tests", "/engineer/transmission-line", "/engineer/python", "/engineer/install", "/trust", "/trust/validation", "/trust/sources", "/about", "/privacy", "/legal"];
// Every calculator also has a page for a frame on other websites, without the header and footer of the site.
const CALCULATORS = ["per-unit", "newton-raphson", "y-bus", "short-circuit", "economic-dispatch", "locational-prices", "transient-stability", "ptdf-lodf", "line-parameters", "line-rating", "sag-tension", "transformer-short-circuit", "relay-coordination", "induction-motor", "frequency-control", "three-phase-power", "voltage-drop", "symmetrical-components", "synchronous-generator", "power-factor", "pv-curve", "transformer-tests", "transmission-line"];
PAGES.push(...CALCULATORS.map((id) => `/embed/calculators/${id}`));
// Extra paths for one run, e.g. a private course on a deployment that serves one: A11Y_EXTRA="/learn/x/y,/learn/x/z".
PAGES.push(...(process.env.A11Y_EXTRA ?? "").split(",").filter(Boolean));
const ONLY = (process.env.A11Y_ONLY ?? "").split(",").filter(Boolean);
const JOBS = Math.max(1, Number(process.env.A11Y_JOBS) || 4);
const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];
const FAILING = new Set(["serious", "critical"]);

/** Interactive states audited after the page itself: [label, action]. */
/** Opens every folded chart data table once the charts have rendered. */
const openChartTables = async (p) => {
  await p.waitForSelector("details.chart-data", { timeout: 60_000 });
  await p.waitForTimeout(1500);
  for (const s of await p.locator("details.chart-data > summary").all()) await s.click();
  await p.waitForTimeout(500);
};

const STATES = {
  "/explore/overview": [["chart data tables open", openChartTables]],
  "/explore/markets": [["chart data tables open", openChartTables]],
  "/engineer/forecasting": [["chart data tables open", openChartTables]],
  "/trust/validation": [["chart data tables open", openChartTables]],
  "/engineer/grid": [
    ["IEEE 14 solved, Buses tab", async (p) => {
      await p.selectOption("#case", "pglib_case14_ieee");
      await p.waitForFunction(() => /14[- ]bus[\s\S]*converged/i.test(document.querySelector(".inspector")?.innerText ?? ""));
      await p.click("#inspector-tab-buses");
    }],
    ["bus 9 selected, Selection tab", async (p) => {
      await p.click('button[aria-label="Select bus 9"]');
      await p.click("#inspector-tab-inspect");
    }],
    ["Branches tab", (p) => p.click("#inspector-tab-branches")],
    ["Solver tab", (p) => p.click("#inspector-tab-run")],
    ["Export menu open", (p) => p.click(".export-menu > summary")],
  ],
  "/engineer/lab": [
    ["N-1 on IEEE 14 finished", async (p) => {
      await p.selectOption("#lab-case", "pglib_case14_ieee");
      await p.getByRole("button", { name: "Run experiment" }).click();
      await p.waitForFunction(() => /Experiment finished/.test([...document.querySelectorAll("[role=status]")].map((e) => e.textContent).join(" ")));
    }],
    ["load scaling on IEEE 14 finished", async (p) => {
      await p.getByRole("button", { name: "Load scaling" }).click();
      await p.getByRole("button", { name: "Run experiment" }).click();
      await p.waitForFunction(() => /Experiment finished/.test([...document.querySelectorAll("[role=status]")].map((e) => e.textContent).join(" ")), null, { timeout: 120_000 });
    }],
    ["maximum loading on IEEE 14 finished", async (p) => {
      await p.getByRole("button", { name: "Maximum loading" }).click();
      await p.getByRole("button", { name: "Run experiment" }).click();
      await p.getByText("Critical bus").waitFor();
      await openChartTables(p);
    }],
    ["connection capacity on IEEE 14 finished, bus 14 chosen", async (p) => {
      await p.getByRole("button", { name: "Connection capacity" }).click();
      await p.getByRole("button", { name: "Run experiment" }).click();
      await p.getByRole("button", { name: "Show bus 14" }).click({ timeout: 60_000 });
    }],
    ["load profile on IEEE 14 finished", async (p) => {
      await p.getByRole("button", { name: "Load profile" }).click();
      await p.getByRole("button", { name: "Run experiment" }).click();
      await p.getByText("Steps overloaded").waitFor({ timeout: 60_000 });
      await p.getByRole("button", { name: /^Step 2030/ }).first().click();
    }],
  ],
};

const jsonOut = (() => {
  const i = process.argv.indexOf("--json");
  return i > 0 ? process.argv[i + 1] : null;
})();

const results = [];
let failing = 0;

async function launch() {
  try {
    return await chromium.launch();
  } catch {
    return await chromium.launch({ channel: "chrome" });
  }
}

/** Waits until the page has settled: network idle, then no loading bar and no "Loading…" text. */
async function settle(page) {
  await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => {});
  await page
    .waitForFunction(() => !document.querySelector(".loading-bar") && !/Loading[^\n]*…/.test(document.body.innerText), null, { timeout: 60_000 })
    .catch(() => {});
  await page.waitForTimeout(500);
}

async function audit(page, label, log) {
  const r = await page.evaluate(
    (tags) => window.axe.run(document, { runOnly: { type: "tag", values: tags }, resultTypes: ["violations"] }),
    TAGS,
  );
  results.push({ page: label, violations: r.violations, incomplete: r.incomplete.length });
  const bad = r.violations.filter((v) => FAILING.has(v.impact));
  failing += bad.length;
  log(`${label}: ${r.violations.length} violation(s), ${bad.length} serious/critical`);
  for (const v of r.violations) {
    log(`  [${v.impact}] ${v.id}: ${v.help} (${v.nodes.length} node(s))`);
    for (const n of v.nodes.slice(0, 5)) log(`      ${n.target.join(" ")}  ${n.failureSummary?.split("\n")[1]?.trim() ?? ""}`);
  }
}

const browser = await launch();
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" });
  const queue = PAGES.filter((p) => !ONLY.length || ONLY.some((o) => p.startsWith(o)));
  const auditPage = async (path) => {
    // Printed per page once it is done, so that concurrent pages do not mix.
    const lines = [];
    const log = (line) => lines.push(line);
    const page = await context.newPage();
    try {
      const res = await page.goto(BASE + path, { waitUntil: "domcontentloaded", timeout: 60_000 });
      if (!res || !res.ok()) throw new Error(`${path}: HTTP ${res?.status() ?? "no response"}`);
      await settle(page);
      await page.addScriptTag({ content: AXE_SOURCE });
      await audit(page, path, log);
      for (const [label, action] of STATES[path] ?? []) {
        await action(page);
        await page.waitForTimeout(300);
        await audit(page, `${path} (${label})`, log);
      }
    } finally {
      if (lines.length) console.log(lines.join("\n"));
      await page.close();
    }
  };
  await Promise.all(
    Array.from({ length: JOBS }, async () => {
      for (let path = queue.shift(); path; path = queue.shift()) await auditPage(path);
    }),
  );
} finally {
  await browser.close();
}

if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify({ base: BASE, axe: "axe-core", tags: TAGS, results }, null, 2));
console.log(failing === 0 ? "No serious or critical violations." : `${failing} serious/critical violation type(s).`);
process.exit(failing === 0 ? 0 : 1);
