import type { Page } from "playwright/test";
import { expect, test } from "./fixtures";

/** What the axe audit (npm run audit:a11y) cannot see: keyboard, focus, zoom, spacing, colours of the system. */

const PAGES = [
  "/",
  "/learn",
  "/learn/practice",
  "/learn/power-flow-fundamentals/per-unit",
  "/learn/power-flow-fundamentals/power-flow",
  "/learn/guides/n-1-python",
  "/teach",
  "/explore/prices/be",
  "/explore/overview",
  "/explore/markets",
  "/explore/battery",
  "/nl/thuisbatterij",
  "/engineer/grid",
  "/engineer/lab?case=pglib_case14_ieee&experiment=n-1&run=1",
  "/engineer/networks/pglib_case118_ieee",
  "/engineer/forecasting",
  "/engineer/api",
  "/engineer/convert",
  "/engineer/per-unit",
  "/engineer/newton-raphson",
  "/engineer/short-circuit",
  "/engineer/ptdf-lodf",
  "/engineer/line-parameters",
  "/engineer/line-rating",
  "/engineer/sag-tension",
  "/trust/validation",
  "/trust/sources",
];

/** Text settings of a reader (WCAG 1.4.12). */
const SPACING = "* { line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important } p { margin-bottom: 2em !important }";

const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

test("every page fits at 400 % zoom, and with wide text spacing at 200 %", async ({ page, problems }) => {
  test.setTimeout(150_000);
  for (const path of PAGES) {
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto(path);
    await expect(page.locator("h1").first()).toBeAttached();
    if (path.includes("/lab")) await expect(page.getByRole("row").nth(5)).toBeVisible();
    await expect.poll(() => sideways(page), { message: path }).toBeLessThanOrEqual(0);
    await page.setViewportSize({ width: 640, height: 450 });
    await page.addStyleTag({ content: SPACING });
    await expect.poll(() => sideways(page), { message: `${path} with spacing` }).toBeLessThanOrEqual(0);
  }
  // Without a network the dashboards say so in the console; their layout is what counts here.
  problems.length = 0;
});

const status = (page: Page, text: string | RegExp) => expect(page.getByRole("status").filter({ hasText: text })).toHaveCount(1);

/** Presses Tab until the element has the focus, as somebody without a mouse does. */
async function tabTo(page: Page, name: string | RegExp, role: Parameters<Page["getByRole"]>[0], most = 60) {
  const target = page.getByRole(role, { name, exact: typeof name === "string" }).first();
  for (let i = 0; i < most; i++) {
    if (await target.evaluate((e) => e === document.activeElement).catch(() => false)) return target;
    await page.keyboard.press("Tab");
  }
  throw new Error(`Tab does not reach the ${role} ${name}`);
}

test("the workbench without a mouse: choose, change, remove, and hear the result", async ({ page }) => {
  await page.goto("/engineer/grid?case=pglib_case14_ieee");
  await status(page, /14_ieee solved\. Load 259 MW, losses 16\.7 MW, lowest voltage 0\.963 at bus 14/);

  // The tabs of the inspector are one stop; the arrows go through them.
  const tab = await tabTo(page, "Selection", "tab");
  await tab.press("ArrowRight");
  await expect(page.getByRole("tab", { name: "Buses" })).toBeFocused();
  const row = await tabTo(page, "Select bus 14", "button");
  await row.press("Enter");
  await expect(row).toBeFocused();
  await status(page, "Bus 14 selected.");

  await page.getByRole("tab", { name: "Buses" }).focus();
  await page.keyboard.press("Home");
  const p = await tabTo(page, "P", "spinbutton");
  await p.fill("100");
  await p.press("Enter");
  await status(page, /solved\. Load 344 MW/);
  await expect(p, "Enter leaves the focus where it is").toBeFocused();

  // The button goes with the load; the focus stays in the inspector.
  await (await tabTo(page, "Remove load 11", "button")).press("Enter");
  await status(page, /solved\. Load 244 MW/);
  expect(await page.evaluate(() => !!document.activeElement?.closest(".inspector"))).toBe(true);
  await (await tabTo(page, "Add load", "button")).press("Enter");
  await expect(page.getByRole("button", { name: /^Remove load/ })).toBeVisible();

  // An export closes the menu and goes back to its button.
  await page.locator(".export-menu summary").focus();
  await page.keyboard.press("Enter");
  const download = page.waitForEvent("download");
  await (await tabTo(page, /^OpenFlux network/, "button")).press("Enter");
  await download;
  await expect(page.locator(".export-menu summary")).toBeFocused();
});

test("the network diagram works with the keys", async ({ page }) => {
  await page.goto("/engineer/grid?case=pglib_case14_ieee");
  await status(page, "solved");
  const diagram = await tabTo(page, /^Network diagram with 14 buses/, "application");
  await expect(page.getByText("Arrow keys move the view")).toBeVisible();
  const drawing = () => diagram.evaluate((el) => (el as HTMLCanvasElement).toDataURL());
  // The keys below the diagram need another height than the hint for the mouse.
  await page.keyboard.press("0");
  await page.waitForTimeout(300);
  const whole = await drawing();
  for (const key of ["+", "ArrowRight"]) {
    const before = await drawing();
    await page.keyboard.press(key);
    await expect.poll(drawing, { message: key }).not.toBe(before);
  }
  await page.keyboard.press("0");
  await expect.poll(drawing).toBe(whole);

  await page.getByRole("tab", { name: "Buses" }).click();
  await page.getByRole("button", { name: "Select bus 8" }).click();
  await diagram.focus();
  await page.keyboard.press("Shift+ArrowDown");
  // The new place is part of the address, like after a drag.
  await expect(page).toHaveURL(/#at=/);
});

test("the simulation lab keeps the focus when its buttons change", async ({ page }) => {
  await page.goto("/engineer/lab?case=pglib_case14_ieee");
  const original = page.getByRole("button", { name: "Use the original set points" });
  await expect(original).toBeVisible();
  await expect(async () => {
    await original.press("Enter");
    await expect(original).toBeHidden({ timeout: 500 });
  }).toPass({ timeout: 15_000 });
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(false);
  // Disabled while the network loads again, and `press` does not wait for that.
  await expect(page.getByRole("button", { name: "Run experiment" })).toBeEnabled();
  await page.getByRole("button", { name: "Run experiment" }).press("Enter");
  await status(page, /Experiment finished: 20 of 20/);
  await expect(page.getByRole("button", { name: "Run experiment" })).toBeFocused();
});

test("a calculator says its new result", async ({ page }) => {
  await page.goto("/engineer/economic-dispatch");
  const demand = page.getByRole("textbox", { name: "Demand, MW" });
  await expect(async () => {
    await demand.fill("700");
    await demand.fill("600");
    await status(page, /λ is [\d.]+\. .* MW.* per hour/);
  }).toPass({ timeout: 15_000 });
});

test("the focus shows on every button of a group, also on the chosen one", async ({ page }) => {
  await page.goto("/engineer/short-circuit");
  const chosen = page.getByRole("button", { name: "One phase to ground", pressed: true });
  await chosen.focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  await expect(chosen).toBeFocused();
  // Inside the frame, which cuts off what is outside, and light on the dark button.
  await expect(chosen).toHaveCSS("outline-offset", "-3px");
  await expect(chosen).toHaveCSS("outline-color", "rgb(232, 177, 0)");
});

test("with the colours of the system, chosen buttons and the page you are on still show", async ({ browser }) => {
  const page = await browser.newPage({ forcedColors: "active", colorScheme: "dark" });
  await page.goto("/engineer/short-circuit");
  const look = (name: string) => page.getByRole("button", { name, exact: true }).evaluate((e) => getComputedStyle(e).backgroundColor);
  expect(await look("Three phases")).not.toBe(await look("One phase to ground"));
  // The chosen one has the colour that the system gives to a choice.
  const highlight = await page.evaluate(() => {
    const e = document.body.appendChild(document.createElement("i"));
    e.style.cssText = "forced-color-adjust: none; background: Highlight";
    return getComputedStyle(e).backgroundColor;
  });
  expect(await look("One phase to ground")).toBe(highlight);
  const edge = (name: string) => page.getByRole("navigation", { name: "Main" }).getByRole("link", { name }).evaluate((e) => getComputedStyle(e).borderBottomColor);
  expect(await edge("Tools")).not.toBe(await edge("Learn"));
  await page.close();
});

test("the focus stays with the example of the converter while it is converted", async ({ page }) => {
  await page.goto("/engineer/convert");
  await page.getByRole("button", { name: "IEEE 118-bus system (.raw)" }).press("Enter");
  await expect(page.getByRole("button", { name: /Download/ }).first()).toBeVisible();
  expect(await page.evaluate(() => document.activeElement!.closest("main") !== null && document.activeElement!.tagName !== "MAIN")).toBe(true);
});

test("the focus also stays when it was on the button before the page had its script", async ({ page }) => {
  let release = () => {};
  const held = new Promise<void>((done) => (release = done));
  await page.route("**/_next/static/**/*.js", async (route) => {
    await held;
    await route.continue();
  });
  await page.goto("/engineer/convert", { waitUntil: "commit" });
  const button = page.getByRole("button", { name: "IEEE 118-bus system (.raw)" });
  await button.focus();
  release();
  await expect(async () => {
    await page.keyboard.press("Enter");
    await expect(page.getByRole("button", { name: /Download/ }).first()).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 20_000 });
  expect(await page.evaluate(() => document.activeElement!.closest("main") !== null && document.activeElement!.tagName !== "MAIN")).toBe(true);
});

test("nothing keeps moving on the home page", async ({ browser }) => {
  const page = await browser.newPage({ reducedMotion: "no-preference" });
  await page.goto("/");
  await expect(page.locator(".live-net .flow").first()).toBeAttached();
  const longest = await page.evaluate(() => Math.max(...document.getAnimations().map((a) => Number(a.effect!.getComputedTiming().endTime))));
  expect(longest).toBeGreaterThan(0);
  expect(longest).toBeLessThanOrEqual(5000);
  await page.close();
});

test("the engine and the chart library come only where they are used", async ({ page }) => {
  const asked: string[] = [];
  let scripts = 0;
  page.on("response", async (r) => {
    asked.push(r.url());
    if (r.request().resourceType() === "script") scripts += (await r.body().catch(() => Buffer.alloc(0))).length;
  });
  await page.goto("/");
  await expect(page.locator(".live-readout")).toContainText("259 MW");
  await page.waitForLoadState("networkidle");
  expect(asked.filter((u) => u.includes("/engine/"))).toEqual([]);
  await expect(async () => {
    await page.getByRole("slider", { name: "System load" }).press("ArrowRight");
    await expect(page.locator(".live-readout")).toContainText("iterations in", { timeout: 2000 });
  }).toPass({ timeout: 20_000 });

  scripts = 0;
  await page.goto("/engineer/grid?case=pglib_case14_ieee");
  await status(page, "solved");
  await page.waitForLoadState("networkidle");
  // Without ECharts, which alone is some 800 kB before compression.
  expect(scripts).toBeLessThan(800_000);
  await page.getByRole("tab", { name: "Solver" }).click();
  await expect(page.locator(".chart-canvas canvas")).toBeVisible();
});
