import { expect, test } from "./fixtures";

test("sag and tension of a span, hot, and with ice and wind", async ({ page }) => {
  await page.goto("/engineer/sag-tension");
  const results = page.getByRole("group", { name: "Sag and tension: results" });
  const now = results.locator("dl").first();
  // The example of the Bureau of Reclamation: 366 m, 18 405 N at 15.5 °C, and 30 °F more.
  await page.getByLabel("Distance between the supports").fill("366");
  await page.getByLabel("Horizontal tension", { exact: true }).fill("18.405");
  await page.getByLabel("Conductor temperature").fill("15.5");
  await page.getByLabel("New temperature").fill("32.17");
  await expect(now).toContainText("15.06 m");
  await expect(now).toContainText("18.03 kN");
  await expect(results.locator("dl").nth(1)).toContainText("14.56 m");
  await expect(results.getByRole("img", { name: /sag 14\.5\d m at 15\.5 °C, and 15\.06 m at 32\.17 °C/ })).toBeVisible();

  await page.getByLabel("Wind pressure").fill("300");
  await expect(now).toContainText("Swung by the wind");
  await page.getByLabel("Ice around the conductor").fill("60");
  await page.getByLabel("New temperature").fill("-10");
  await expect(results.getByRole("alert")).toContainText("breaks");
  await page.getByLabel("Horizontal tension", { exact: true }).fill("0.5");
  await expect(results.getByRole("alert")).toContainText("hangs almost straight down");

  // The comparison with the manual on the page itself.
  await expect(page.getByRole("region", { name: "Comparison with the manual" }).getByRole("row", { name: /^49 °C/ })).toContainText("15.56 m15.56 m");
});
