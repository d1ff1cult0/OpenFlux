import { expect, test } from "./fixtures";

test("a chart is drawn when it comes near the screen, and all of them on paper", async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 800 });
  await page.goto("/trust/validation");
  const charts = page.locator(".chart-canvas");
  const drawn = page.locator(".chart-canvas canvas");
  await expect(drawn.first()).toBeVisible();
  const total = await charts.count();
  expect(total).toBeGreaterThan(1);
  expect(await drawn.count()).toBeLessThan(total);

  await charts.last().scrollIntoViewIfNeeded();
  await expect(charts.last().locator("canvas")).toBeVisible();

  await page.reload();
  await expect(drawn.first()).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event("beforeprint")));
  expect(await charts.evaluateAll((es) => es.filter((e) => !e.querySelector("canvas")).length)).toBe(0);
});
