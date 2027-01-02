import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { dayOf } from "../src/platform/dayPrices";
import { expect, test } from "./fixtures";

const HOUR = 3_600_000;
test.skip(!!process.env.E2E_BASE_URL, "needs made-up prices in the store of the server");

/** Made-up prices in the store of the test server, for Poland alone: the hour of the day in Brussels, and -5 at 3:00. */
test.beforeAll(() => {
  const dir = path.join(os.tmpdir(), "openflux-e2e-store");
  fs.mkdirSync(dir, { recursive: true });
  const db = new DatabaseSync(path.join(dir, "responses.sqlite"));
  db.exec("PRAGMA busy_timeout = 5000; CREATE TABLE IF NOT EXISTS responses (key TEXT PRIMARY KEY, fetched_at INTEGER NOT NULL, expires_at INTEGER, body TEXT NOT NULL)");
  const now = Date.now();
  // Received yesterday: with the prices of tomorrow there, that is no reason for a warning.
  const received = now - 24 * HOUR;
  const d = new Date(now);
  const hourIn = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Brussels", hour: "2-digit", hourCycle: "h23" });
  for (const offset of [-1, 0, 1]) {
    const start = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + offset, 1);
    const end = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + offset + 1, 1);
    const data = Array.from({ length: (end - start) / HOUR }, (_, i) => {
      const hour = Number(hourIn.format(start + i * HOUR));
      return { timestamp: new Date(start + i * HOUR).toISOString(), values: { day_ahead_price: hour === 3 ? -5 : hour } };
    });
    const body = JSON.stringify({ endpoint: "price", timezone: "UTC", interval_minutes: 60, unit: "EUR/MWh", license: "CC BY 4.0 (made up for a test)", series: [{ id: "day_ahead_price", name: "Day-ahead price" }], data });
    db.prepare("INSERT OR REPLACE INTO responses VALUES (?, ?, NULL, ?)").run(`energy-charts:price:bzn=PL:month=${new Date(start).toISOString().slice(0, 7)}`, received, body);
  }
  db.close();
});

test("a zone has the prices of today and tomorrow, and its cheapest hours", async ({ page }) => {
  await page.goto("/explore/prices/pl");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Electricity price in Poland");
  await expect(page.getByText("is not answering")).toHaveCount(0);
  const hours = page.getByRole("region", { name: "Price per hour" });
  // Every day has the same made-up prices.
  const week = page.locator(".reading").filter({ hasText: "Average of the last 7 days" });
  await expect(week).toContainText("11.17€/MWhthe same as the 7 days before");
  await expect(page.getByRole("region", { name: "Month by month" }).locator("tbody tr").first()).toContainText("so far");
  await expect(page.getByText("To cite: ")).toContainText("/explore/prices/pl, ");
  await expect(hours.getByRole("columnheader", { name: "Tomorrow" })).toBeVisible();
  await expect(hours.getByRole("row", { name: "03:00" })).toHaveText(/^03:00−5\.00−5\.00$/);
  await expect(hours.locator('[aria-current="time"]')).toHaveCount(1);
  // Not in the past: the 3:00 of today only counts before it begins.
  const one = page.getByRole("region", { name: "Cheapest hours to come" }).locator("tbody tr").first();
  await expect(one).toContainText("03:00–04:00−5.00−0.50");
  await expect(hours.getByRole("link", { name: /CSV/ })).toHaveAttribute("href", new RegExp(`zone=PL&start=${dayOf(Date.now())}&`));
});

test("the list leads to a zone, and says when prices are missing", async ({ page }) => {
  await page.goto("/explore/prices");
  await expect(page.getByRole("row", { name: "Poland" })).toContainText("03:00 (−5.00)");
  const now = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Brussels", hour: "2-digit", hourCycle: "h23" }).format(Date.now()));
  await expect(page.getByRole("row", { name: "Poland" }).getByRole("cell").nth(1)).toHaveText(`${now === 3 ? "−5" : now}.00`);
  await page.getByRole("link", { name: "Norway South-West (NO2)" }).click();
  await expect(page).toHaveTitle("Electricity price Norway NO2: today and tomorrow · OpenFlux");
  await expect(page.getByText("The prices of today are not available at the moment")).toBeVisible();
});

test("a zone without open prices has no page", async ({ request }) => {
  expect((await request.get("/explore/prices/xx")).status()).toBe(404);
});

test("a shared link to a zone shows its prices", async ({ page, request }) => {
  await page.goto("/explore/prices/pl");
  const image = new URL((await page.locator('meta[property="og:image"]').getAttribute("content"))!);
  expect(image.pathname).toMatch(/^\/explore\/prices\/pl\/opengraph-image/);
  for (const path of [image.pathname, image.pathname.replace("/pl/", "/at/")]) expect((await request.get(path)).headers()["content-type"]).toBe("image/png");
  expect((await request.get(image.pathname.replace("/pl/", "/xx/"))).status()).toBe(404);
});

test("another website can show the prices of a zone", async ({ page, request }) => {
  await page.goto("/explore/prices/pl");
  await page.getByText("Put these prices on your own website or screen").click();
  await expect(page.locator(".price-embed pre")).toContainText('/embed/prices/pl" title="Electricity price Poland"');
  const response = await request.get("/embed/prices/pl");
  expect(response.headers()["content-security-policy"]).toContain("frame-ancestors *");
  await page.clock.install();
  await page.goto("/embed/prices/pl");
  await expect(page.getByRole("img", { name: /on average, lowest −0\.50 from 03:00, highest 2\.30 from 23:00/ })).toHaveCount(2);
  await expect(page.getByRole("link", { name: "Every hour on OpenFlux" })).toHaveAttribute("href", /\/explore\/prices\/pl$/);
  // On a screen that stays on, the prices are asked for again.
  const renewed = page.waitForRequest(/\/embed\/prices\/pl\?_rsc=/);
  await page.clock.runFor(16 * 60_000);
  await renewed;
  expect((await request.get("/embed/prices/xx")).status()).toBe(404);
});

test("the prices of a zone are also in the languages of its country", async ({ page, request }) => {
  await page.goto("/explore/prices/be");
  await expect(page.locator('link[rel="alternate"][hreflang="nl"]')).toHaveAttribute("href", /\/nl\/stroomprijs\/be$/);
  await page.getByRole("link", { name: "Nederlands" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Stroomprijs in België");
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", /\/nl\/stroomprijs\/be$/);
  // It keeps its place in the menus.
  await expect(page.getByRole("link", { name: "Prices today" }).first()).toHaveAttribute("aria-current");
  await page.getByRole("link", { name: "Français" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Prix de l’électricité en Belgique");
  await page.goto("/de/strompreis");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Börsenstrompreis Deutschland");
  // Only where the language is spoken.
  expect((await request.get("/nl/stroomprijs/pl")).status()).toBe(404);
  await page.goto("/embed/prices/at?lang=de");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Strompreis Österreich");
  await page.goto("/embed/prices/pl?lang=de");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Electricity price Poland");
});
