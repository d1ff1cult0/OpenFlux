import { expect, test } from "./fixtures";

/** What programs and lost visitors see. */

test("an address without a page answers 404 and shows the way", async ({ page, problems }) => {
  const response = await page.goto("/engineer/no-such-tool");
  expect(response?.status()).toBe(404);
  // The browser reports the status itself, and nothing else.
  expect(problems.splice(0)).toEqual([expect.stringContaining("404")]);
  await page.locator("main").getByRole("link", { name: "Grid workbench" }).click();
  await expect(page).toHaveURL(/\/engineer\/grid/);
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
