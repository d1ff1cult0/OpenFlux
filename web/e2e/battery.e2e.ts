import { expect, test, type Page } from "playwright/test";

/** Made-up prices per hour: 10 until six in the morning (UTC), 110 from 18 to 19, 50 otherwise. */
async function prices(page: Page) {
  const asked: string[] = [];
  await page.route("**/api/data/prices?*", async (route) => {
    const q = new URL(route.request().url()).searchParams;
    const zone = q.get("zones")!;
    asked.push(zone);
    const start = Date.parse(q.get("start")!) - 2 * 3_600_000;
    const n = (Date.parse(q.get("end")!) - Date.parse(q.get("start")!)) / 3_600_000 + 27;
    const timestamps = Array.from({ length: n }, (_, i) => start + i * 3_600_000);
    await route.fulfill({
      json: {
        errors: {},
        frames: {
          [zone]: {
            timestamps,
            resolutionMinutes: 60,
            series: [{ key: "price", label: zone, unit: "EUR/MWh", values: timestamps.map((t) => ((h) => (h < 6 ? 10 : h === 18 ? 110 : 50))(new Date(t).getUTCHours())) }],
            provenance: [{ source: "Test", dataset: "test", endpoint: "https://example.invalid", retrievedAt: new Date().toISOString(), status: "historical", license: { text: "CC BY 4.0", class: "open", attribution: "Test data (CC BY 4.0)" } }],
            quality: { expectedPoints: n, presentPoints: n, missingPoints: 0, gaps: [], duplicateTimestamps: 0, implausibleValues: 0, notes: [] },
          },
        },
      },
    });
  });
  return asked;
}

test("the battery page shows a year, follows the battery and keeps it in the address", async ({ page }) => {
  const asked = await prices(page);
  await page.goto("/explore/battery?hours=1&efficiency=100");
  const readings = page.locator(".readings");
  // 100 a day for a battery of 1 MW and 1 MWh.
  await expect(readings).toContainText("€36,500");
  await expect(readings).toContainText("battery of 1 MW and 1 MWh in Belgium");
  // The days on which the clock changes have no schedule to repeat.
  await expect(readings).toContainText("99 % of it");
  await expect(readings).toContainText("365");
  await page.getByLabel("Wear").fill("15");
  await page.getByLabel("Taxes and fees").fill("5");
  await expect(readings).toContainText("€29,200");
  await page.getByLabel("Unit of power").selectOption("kW");
  await page.getByLabel("Power", { exact: true }).fill("5");
  await expect(readings).toContainText("€146");
  await page.getByLabel("Price zone").selectOption("FR");
  await expect(page).toHaveURL(/zone=FR&power=5&hours=1&efficiency=100&cost=15&fee=5&unit=kW$/);
  await expect.poll(() => asked.at(-1)).toBe("FR");
  await expect(readings).toContainText("in France");
  const schedule = page.locator("section.figure").filter({ hasText: "The best schedule of one day" });
  await schedule.getByRole("button", { name: "Day before" }).click();
  await expect(page).toHaveURL(/day=\d{4}-\d{2}-\d{2}$/);
  await schedule.getByText("Data table").click();
  await expect(schedule.getByRole("cell", { name: "sells" })).toHaveCount(1);
});

test("the battery page says which number cannot be used", async ({ page }) => {
  await prices(page);
  await page.goto("/explore/battery");
  await page.getByLabel("Efficiency").fill("120");
  await expect(page.locator(".notice[role=alert]")).toContainText("The value for efficiency must be between 50 and 100.");
  await expect(page.getByRole("heading", { name: "What these amounts mean" })).toBeVisible();
});

test("the pages on a battery at home are in three languages that point to each other", async ({ page }) => {
  for (const [lang, path, title] of [["nl", "/nl/thuisbatterij", "Thuisbatterij met dynamisch contract"], ["de", "/de/heimspeicher", "Heimspeicher mit dynamischem Stromtarif"], ["fr", "/fr/batterie-domestique", "Batterie domestique et tarif dynamique"]]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 })).toContainText(title);
    await expect(page.locator(".content")).toHaveAttribute("lang", lang);
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", new RegExp(`${path}$`));
    await expect(page.locator('link[rel="alternate"][hreflang]')).toHaveCount(3);
    await expect(page.getByRole("navigation", { name: "Energy data" }).getByRole("link", { name: "Battery value" })).toHaveAttribute("aria-current", "page");
  }
});

test("a battery that feeds the house also saves the taxes and fees", async ({ page }) => {
  await prices(page);
  await page.goto("/explore/battery?hours=1&efficiency=100&fee=50");
  const readings = page.locator(".readings");
  // Buys at 10 + 50 and sells at 110; with own use it saves 110 + 50.
  await expect(readings).toContainText("€18,250");
  await page.getByLabel("Delivers").selectOption("to your own use");
  await expect(readings).toContainText("€36,500");
  await expect(page).toHaveURL(/fee=50&to=use$/);
});
