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

test("the chart by day and hour is no higher for a year than for a month", async ({ page }) => {
  await prices(page, 60_000);
  await page.goto("/explore/markets?days=365");
  const chart = page.getByRole("img", { name: "Heatmap of price by day and hour" });
  await expect(chart).toBeVisible();
  expect((await chart.boundingBox())!.height).toBe(400);
  const figure = page.locator("section.figure").filter({ has: chart });
  await figure.getByText("Data table").click();
  // A row per day, with its hours.
  await expect(figure.getByRole("columnheader", { name: "23:00" })).toBeVisible();
});

test("old data is shown with its age when the source does not answer", async ({ page }) => {
  await prices(page, 40 * 3_600_000);
  await page.goto("/explore/markets");
  await expect(page.getByText("is not answering at the moment")).toBeVisible();
  await expect(page.locator("table.data").first()).toContainText("DE-LU");
});

test("the overview says that generation is old, also when the prices are current", async ({ page }) => {
  const now = Date.now();
  const entry = (source: string, dataset: string, age: number) => ({
    source, dataset, endpoint: "", retrievedAt: new Date(now - age).toISOString(), status: "delayed",
    license: { text: "CC BY 4.0", class: "open", attribution: source, url: "https://creativecommons.org/licenses/by/4.0/" },
  });
  const quality = { expectedPoints: 2, presentPoints: 2, missingPoints: 0, gaps: [], duplicateTimestamps: 0, implausibleValues: 0, notes: [] };
  const day = { date: "2026-01-01", mean: 50, min: 40, max: 60, negativeSteps: 0 };
  // The current month came from the second source; the first had the months before.
  const zones = ["BE", "FR"].map((code) => ({ code, name: code, day, current: 50, provenance: [entry("First source", `Price ${code}`, 40 * 3_600_000), entry("Second source", `Price ${code}`, 60_000)] }));
  const frame = { timestamps: [now - 7_200_000, now - 3_600_000], resolutionMinutes: 60, series: [{ key: "Load", label: "Load", unit: "MW", values: [9000, 9100] }], provenance: [entry("Source of generation", "Generation", 40 * 3_600_000)], quality };
  await page.route("**/api/data/latest-prices*", (route) => route.fulfill({ json: { generatedAt: new Date(now).toISOString(), zones } }));
  await page.route("**/api/data/prices?*", (route) => route.fulfill({ status: 503, json: { error: "not in this test" } }));
  await page.route("**/api/data/mix?*", (route) => route.fulfill({ json: { frame } }));
  await page.route("**/api/data/flows?*", (route) => route.fulfill({ json: { frame: { ...frame, series: [], provenance: [entry("Source of flows", "Flows", 40 * 3_600_000)] } } }));
  await page.goto("/explore/overview");
  await expect(page.getByText("Most expensive")).toBeVisible();
  // One at each figure with old data, and none at the prices.
  await expect(page.getByText("is not answering at the moment")).toHaveCount(2);
  const figure = (title: string) => page.locator("section, figure, .panel").filter({ has: page.getByRole("heading", { name: title }) }).last();
  await expect(figure("electricity generation by source")).toContainText("Source of generation is not answering at the moment");
  await expect(figure("Cross-border physical flows")).toContainText("Source of flows is not answering at the moment");
});

test("the overview says where the data of a silent source end, once for the figures of that source", async ({ page }) => {
  const now = Date.now();
  const end = Math.floor(now / 3_600_000) * 3_600_000 - 40 * 3_600_000;
  const provenance = [{ source: "Silent source", dataset: "x", endpoint: "", retrievedAt: new Date(end).toISOString(), status: "delayed", license: { text: "CC BY 4.0", class: "open", attribution: "Silent source" } }];
  const frame = (key: string) => ({
    timestamps: Array.from({ length: 60 }, (_, i) => end + (i - 20) * 3_600_000),
    resolutionMinutes: 60,
    series: [{ key, label: key, unit: "MW", values: Array.from({ length: 60 }, (_, i) => (i < 20 ? 9000 : null)) }],
    provenance,
    quality: { expectedPoints: 60, presentPoints: 20, missingPoints: 40, gaps: [[end, now]], duplicateTimestamps: 0, implausibleValues: 0, notes: [] },
  });
  await page.route("**/api/data/latest-prices*", (route) => route.fulfill({ json: { generatedAt: "", zones: [] } }));
  await page.route("**/api/data/prices?*", (route) => route.fulfill({ json: { frames: {}, errors: {} } }));
  await page.route("**/api/data/mix?*", (route) => route.fulfill({ json: { frame: frame("Load") } }));
  await page.route("**/api/data/flows?*", (route) => route.fulfill({ json: { frame: frame("sum") } }));
  await page.goto("/explore/overview");
  const until = new Date(end).toLocaleString("en-GB", { timeZone: "Europe/Brussels", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
  const notice = page.getByText("Silent source is not answering at the moment");
  await expect(notice).toHaveCount(1);
  await expect(notice).toContainText(`they end on ${until}`);
  await expect(page.getByText("33.3% of the values are there")).toHaveCount(2);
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
