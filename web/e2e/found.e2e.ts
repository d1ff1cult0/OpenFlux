import { expect, test } from "./fixtures";

/** What programs, lost visitors and readers in a hurry see. */

test("an address without a page answers 404 and shows the way", async ({ page, problems }) => {
  const response = await page.goto("/engineer/simulation");
  expect(response?.status()).toBe(404);
  // The browser reports the status itself, and nothing else.
  expect(problems.splice(0)).toEqual([expect.stringContaining("404")]);
  await expect(page.locator("main").getByRole("link", { name: "Engineer", exact: true })).toHaveAttribute("href", "/engineer");
  // The page that was probably meant, from the words in the address.
  await page.getByRole("status").getByRole("link", { name: "Simulation lab" }).click();
  await expect(page).toHaveURL(/\/engineer\/lab$/);
});

test("the plain-text overview lists the tools and the open lessons", async ({ request }) => {
  const response = await request.get("/llms.txt");
  expect(response.headers()["content-type"]).toContain("text/plain");
  const text = await response.text();
  expect(text).toMatch(/^# OpenFlux\n/);
  for (const path of ["/engineer/lab", "/learn/guides/pv-curve", "/learn/power-flow-fundamentals/security"]) expect(text).toContain(path);
});

test("a guide has a preview picture of its own", async ({ page, request }) => {
  await page.goto("/learn/guides/pv-curve");
  const image = new URL((await page.locator('meta[property="og:image"]').getAttribute("content"))!);
  expect(image.pathname).toBe("/learn/guides/pv-curve/opengraph-image");
  const response = await request.get(image.pathname);
  expect(response.headers()["content-type"]).toBe("image/png");
  expect((await request.get("/learn/no-such-course/pv-curve/opengraph-image")).status()).toBe(404);
});

test("code of a guide can be copied, its output cannot", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/learn/guides/pv-curve");
  await page.getByRole("button", { name: "Copy: import openflux", exact: true }).first().click();
  await expect(page.getByRole("status").filter({ hasText: "Copied" })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('openflux.load("example:ieee14")');
  await expect(page.locator(".copy-code").filter({ hasText: "259 MW now" })).toHaveCount(0);
});

test("no page is wider than a phone", async ({ page, request, problems }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 390, height: 844 });
  const paths = [...(await (await request.get("/sitemap.xml")).text()).matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => new URL(m[1]).pathname);
  expect(paths.length).toBeGreaterThan(80);
  const wide: string[] = [];
  for (const path of paths) {
    await page.goto(path);
    const extra = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    if (extra > 0) wide.push(`${path}: ${extra} px`);
  }
  expect(wide).toEqual([]);
  // Pages with live data may lack it here; only their width counts.
  problems.length = 0;
});
