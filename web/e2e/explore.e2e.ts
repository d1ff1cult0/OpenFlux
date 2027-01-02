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
  await expect(page.getByText("To cite: Test data (CC BY 4.0). Through OpenFlux, ")).toContainText("/explore/markets, ");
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

test("the price chart of the overview follows the period, with tomorrow after today", async ({ page }) => {
  const asked: string[] = [];
  await page.route("**/api/data/prices?*", (route) => {
    asked.push(route.request().url());
    return route.fulfill({ status: 503, json: { error: "not in this test" } });
  });
  const days = () => {
    const q = new URL(asked.at(-1) ?? "http://x/").searchParams;
    return (Date.parse(q.get("end")!) - Date.parse(q.get("start")!)) / 86_400_000 + 1;
  };
  await page.goto("/explore/overview");
  await expect.poll(days).toBe(8);
  await page.getByRole("button", { name: "30 d" }).click();
  await expect.poll(days).toBe(31);
  // A period in the past stays as it is.
  await page.goto("/explore/overview?start=2026-11-01&end=2026-11-10");
  await expect.poll(days).toBe(10);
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
  // Every source is named: at the map, and in the citation of the page.
  await expect(figure("Day-ahead prices across Europe")).toContainText("Source: First source; Second source");
  await expect(page.getByText(/^To cite: /)).toHaveText(/^To cite: Source of generation; Source of flows\. Through OpenFlux, /);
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

test("the overview shows the last week with data while the source is behind, also when this week has none", async ({ page }) => {
  const DAY = 86_400_000;
  const today = Math.floor(Date.now() / DAY) * DAY;
  // Nine whole days ago, so that the last seven days are empty.
  const end = today - 9 * DAY;
  const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  const provenance = [{ source: "Silent source", dataset: "x", endpoint: "", retrievedAt: new Date(end).toISOString(), status: "delayed", license: { text: "CC BY 4.0", class: "open", attribution: "Silent source" } }];
  const asked: string[] = [];
  const answer = (url: string) => {
    const q = new URL(url).searchParams;
    asked.push(`${q.get("start")} ${q.get("end")}`);
    const [from, to] = [Date.parse(q.get("start")!), Date.parse(q.get("end")!) + DAY];
    const timestamps = Array.from({ length: (to - from) / 3_600_000 }, (_, i) => from + i * 3_600_000);
    const values = timestamps.map((t) => (t < end ? 9000 : null));
    const presentPoints = values.filter((v) => v !== null).length;
    return { frame: { timestamps, resolutionMinutes: 60, series: [{ key: "Load", label: "Load", unit: "MW", values }], provenance, quality: { expectedPoints: values.length, presentPoints, missingPoints: values.length - presentPoints, gaps: [], duplicateTimestamps: 0, implausibleValues: 0, notes: [] } } };
  };
  await page.route("**/api/data/latest-prices*", (route) => route.fulfill({ json: { generatedAt: "", zones: [] } }));
  await page.route("**/api/data/prices?*", (route) => route.fulfill({ json: { frames: {}, errors: {} } }));
  // The earlier week answers slowly: until then the notice is there once too.
  await page.route("**/api/data/mix?*", async (route) => {
    const json = answer(route.request().url());
    if (asked.length > 3) await new Promise((r) => setTimeout(r, 1500));
    await route.fulfill({ json });
  });
  await page.route("**/api/data/flows?*", (route) => route.fulfill({ json: { frame: { ...answer(route.request().url()).frame, series: [] } } }));
  await page.goto("/explore/overview");
  const anyway = page.getByRole("button", { name: /^Show .* anyway$/ });
  await expect(anyway).toBeVisible();
  await expect(page.getByText("Silent source is not answering at the moment")).toContainText("So you see");
  // The day that ends at the last value may be one earlier in Brussels.
  expect(asked.some((r) => [day(end - DAY), day(end - 2 * DAY)].includes(r.split(" ")[1]))).toBe(true);
  await expect(page.locator(".reading").filter({ hasText: "Peak load" })).toContainText("9,000");
  // The address keeps the default period, and the one that was asked for can still be seen.
  await expect(page).toHaveURL(/\/explore\/overview$/);
  await anyway.click();
  await expect(anyway).toHaveCount(0);
});

test("a link to the forecasting lab opens its settings", async ({ page }) => {
  await page.route("**/api/forecast/backtest?*", (route) => route.fulfill({ status: 503, json: { error: "not in this test" } }));
  const asked = page.waitForRequest(/\/api\/forecast\/backtest\?target=load&zone=NL&.*train_days=56/);
  await page.goto("/engineer/forecasting?target=load&zone=NL&days=30&train=56");
  await asked;
  await expect(page.getByRole("button", { name: "30 d" })).toHaveAttribute("aria-pressed", "true");
  // There is weather for Belgium alone.
  await expect(page.getByLabel("Weather inputs")).toHaveCount(0);
  await page.getByRole("button", { name: "Price", exact: true }).click();
  await expect(page).toHaveURL(/\/engineer\/forecasting\?zone=NL&days=30&train=56$/);
});

test("the forecasting lab says which forecast came closest, and which hours could not be scored", async ({ page }) => {
  const DAYS = 30;
  const start = Math.floor(Date.now() / DAY) * DAY - DAY;
  const metrics = (mae: number, skillMae: number | null) => ({ n: 710, mae, rmse: mae, bias: 0, pinball: 1, coverage50: 0.5, coverage80: 0.8, coverage90: 0.9, quantileHit: [0.1, 0.5, 0.9], skillMae, skillPinball: skillMae, maeByHorizon: Array(24).fill(mae) });
  const model = (name: string, label: string, mae: number, skill: number | null) => ({ name, label, description: "", exogKeys: [], metrics: metrics(mae, skill) });
  const [input] = provenance(new Date().toISOString());
  const days = [{ issueTime: start, point: Array(24).fill(50), quantiles: Array(5).fill(Array(24).fill(50)) }];
  const quality = { expectedPoints: 720, presentPoints: 710, missingPoints: 10, gaps: [], duplicateTimestamps: 0, implausibleValues: 0, notes: [] };
  await page.route("**/api/forecast/backtest?*", (route) =>
    route.fulfill({
      json: {
        target: "price", zone: "NL", country: "nl", unit: "EUR/MWh", period: { start: "2026-01-01", end: "2026-01-30", days: DAYS }, trainDays: 28, horizon: 24, calendarTimeZone: "Europe/Brussels",
        weather: { requested: false, used: false, coverage: null }, quantiles: [0.1, 0.25, 0.5, 0.75, 0.9],
        models: [model("naive-24h", "Naive 24 h", 20, null), model("ridge", "Ridge", 15, 0.25)],
        actual: { start, stepMinutes: 60, values: Array.from({ length: 24 }, (_, i) => (i < 14 ? 50 : null)) },
        forecasts: ["naive-24h", "ridge"].map((name) => ({ model: name, days })),
        provenance: { inputs: [input], model: { ...input, status: "model" } }, quality: { target: quality, weather: null },
        assumptions: [], warnings: [], generatedAt: "", computeMs: 1,
      },
    }),
  );
  await page.goto("/engineer/forecasting?zone=NL&days=30");
  await expect(page.getByText("Regression came closest: 15.0 EUR/MWh off on average, 25 % less than repeating the day before")).toBeVisible();
  const table = page.getByRole("table", { name: "Backtest metrics per model" });
  await expect(table.getByRole("row", { name: /^Regression/ })).toContainText("25 % smaller");
  await expect(table.getByRole("columnheader")).toHaveCount(4);
  await page.getByRole("button", { name: "All measures" }).click();
  await expect(table.getByRole("columnheader", { name: "Pinball", exact: true })).toBeVisible();
  await expect(page).toHaveURL(/measures=all$/);
  await expect(page.getByText("710 of the 720 hours are scored. For the others the day-ahead price, or what the forecasts need, is missing: the source has given no day-ahead price after")).toBeVisible();
  await expect(page.getByText(/^To cite: /)).toHaveText(/^To cite: Test data \(CC BY 4\.0\)\. Through OpenFlux, /);
  await expect(page.getByRole("button", { name: "Export JSON" })).toBeVisible();
});

// A chart that takes the wheel or the finger for itself holds a reader on its place.
test.describe("the page scrolls over its charts", () => {
  const scrolled = (page: Page) => page.evaluate(() => window.scrollY);
  /** The middle of the first chart, 300 px below the top of the window. */
  async function chart(page: Page, path: string) {
    await prices(page, 60_000);
    await page.goto(path);
    const canvas = page.locator(".chart-canvas canvas").first();
    await expect(canvas).toBeVisible();
    await canvas.evaluate((e) => window.scrollBy({ top: e.getBoundingClientRect().y - 300, behavior: "instant" }));
    const box = (await canvas.boundingBox())!;
    return { x: box.x + box.width / 2, y: box.y + 120 };
  }

  test("but with Ctrl the wheel zooms the chart", async ({ page }) => {
    const { x, y } = await chart(page, "/explore/markets");
    const picture = () => page.locator(".chart-canvas canvas").first().evaluate((e) => (e as HTMLCanvasElement).toDataURL());
    const before = await scrolled(page);
    // The picture with the pointer on the chart, when everything has stopped moving.
    await page.mouse.move(x, y);
    await page.waitForTimeout(1500);
    const whole = await picture();
    await page.waitForTimeout(500);
    expect(await picture()).toBe(whole);
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, -200);
    await page.keyboard.up("Control");
    await page.waitForTimeout(500);
    expect(await picture()).not.toBe(whole);
    expect(await scrolled(page)).toBe(before);
  });

  for (const path of ["/explore/overview", "/explore/markets"]) {
    test(`with the wheel, ${path}`, async ({ page }) => {
      const { x, y } = await chart(page, path);
      const before = await scrolled(page);
      await page.mouse.move(x, y);
      await page.mouse.wheel(0, 200);
      await expect.poll(() => scrolled(page)).toBeGreaterThan(before + 100);
    });

    test.describe("touch", () => {
      test.use({ viewport: { width: 390, height: 780 }, isMobile: true, hasTouch: true });
      test(`with a finger, ${path}`, async ({ page }) => {
        const { x, y } = await chart(page, path);
        const before = await scrolled(page);
        const session = await page.context().newCDPSession(page);
        const touch = (type: "touchStart" | "touchMove" | "touchEnd", up = 0) => session.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y: y - up }] });
        await touch("touchStart");
        for (let up = 20; up <= 200; up += 20) await touch("touchMove", up);
        await touch("touchEnd");
        await expect.poll(() => scrolled(page)).toBeGreaterThan(before + 100);
      });
    });
  }
});
