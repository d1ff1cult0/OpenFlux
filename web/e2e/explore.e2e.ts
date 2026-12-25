import { expect, test, type Page } from "playwright/test";

const DAY = 86_400_000;
const provenance = (retrievedAt: string) => [
  { source: "Energy-Charts (Fraunhofer ISE)", dataset: "test", endpoint: "https://example.invalid", retrievedAt: "2026-01-01T00:00:00Z", latestRetrievedAt: retrievedAt, status: "delayed", license: { text: "CC BY 4.0", class: "open", attribution: "Test data (CC BY 4.0)" } },
];

/** Answers the price request with a made-up day of prices per zone, `age` ms old. */
async function prices(page: Page, age: number) {
  await page.route("**/api/data/prices?*", async (route) => {
    const zones = new URL(route.request().url()).searchParams.get("zones")!.split(",");
    const start = Math.floor(Date.now() / DAY) * DAY - 2 * DAY;
    const timestamps = Array.from({ length: 24 }, (_, i) => start + i * 3_600_000);
    const frame = (z: string) => ({
      timestamps,
      resolutionMinutes: 60,
      series: [{ key: z, label: z, unit: "EUR/MWh", values: timestamps.map((_, i) => 50 + i) }],
      provenance: provenance(new Date(Date.now() - age).toISOString()),
      quality: { expectedPoints: 24, presentPoints: 24, missingPoints: 0, gaps: [], duplicateTimestamps: 0, implausibleValues: 0, notes: [] },
    });
    await route.fulfill({ json: { frames: Object.fromEntries(zones.map((z) => [z, frame(z)])), errors: {} } });
  });
}

test("a link to the market explorer opens its zones and period, and follows changes", async ({ page }) => {
  await prices(page, 60_000);
  await page.goto("/explore/markets?zones=PL,SE4&days=90");
  const zones = page.getByRole("group", { name: "Bidding zones" });
  await expect(zones.getByRole("button", { name: "PL" })).toHaveAttribute("aria-pressed", "true");
  await expect(zones.getByRole("button", { name: "BE" })).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByRole("button", { name: "90 d" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("heading", { name: "PL: price by day and hour" })).toBeVisible();
  await expect(page.getByText("is not answering at the moment")).toHaveCount(0);
  await zones.getByRole("button", { name: "BE" }).click();
  await expect(page).toHaveURL(/zones=PL,SE4,BE&days=90$/);
  await expect(page.getByRole("link", { name: "SE4 (CSV)" })).toHaveAttribute("href", /zone=SE4&start=.*&format=csv$/);
});

test("old data is shown with its age when the source does not answer", async ({ page }) => {
  await prices(page, 40 * 3_600_000);
  await page.goto("/explore/markets");
  await expect(page.getByText("is not answering at the moment")).toBeVisible();
  await expect(page.locator("table.data").first()).toContainText("DE-LU");
});

test("a link to the forecasting lab opens its settings", async ({ page }) => {
  await page.route("**/api/forecast/backtest?*", (route) => route.fulfill({ status: 503, json: { error: "not in this test" } }));
  const asked = page.waitForRequest(/\/api\/forecast\/backtest\?target=load&zone=NL&.*train_days=56/);
  await page.goto("/engineer/forecasting?target=load&zone=NL&days=30&train=56");
  await asked;
  await expect(page.getByRole("button", { name: "30 d" })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Price", exact: true }).click();
  await expect(page).toHaveURL(/\/engineer\/forecasting\?zone=NL&days=30&train=56$/);
});
