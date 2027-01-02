import { expect, test } from "./fixtures";

test("the rating of a line by its weather, with the example of IEEE 738", async ({ page }) => {
  await page.goto("/engineer/line-rating");
  const results = page.getByRole("group", { name: "Line rating: results" });
  const list = results.locator("dl");
  await page.getByLabel("Highest temperature").fill("100");
  await page.getByLabel("Air", { exact: true }).fill("40");
  await page.getByLabel("Wind speed").fill("0.61");
  await page.getByLabel("Sun on the conductor").fill("997");
  await page.getByLabel("Current now").fill("1025");
  await expect(list).toContainText("1025 A");
  await expect(list).toContainText("100.0 °C");
  await expect(list).toContainText("390.7 MVA");

  // Two conductors share the current.
  await page.getByLabel("Conductors per phase").fill("2");
  await expect(list).toContainText("2051 A, 781.5 MVA");
  await expect(list).toContainText("49.98 %");
  await page.getByLabel("Current now").fill("3000");
  await expect(results.getByRole("alert")).toContainText("overloaded");

  await page.getByLabel("Air", { exact: true }).fill("-10");
  await expect(results.getByRole("img", { name: /^Temperature of the conductor against its current/ })).toBeVisible();
  await page.getByLabel("Highest temperature").fill("-20");
  await expect(results.getByRole("alert")).toContainText("must be a number above 0");
  await page.getByLabel("Highest temperature").fill("45");
  await page.getByLabel("Air", { exact: true }).fill("40");
  await page.getByLabel("Wind speed").fill("0");
  await expect(results.getByRole("alert")).toContainText("the sun alone");

  await expect(page.getByRole("region", { name: "Comparison with IEEE 738" }).getByRole("row", { name: /^Rating/ })).toContainText("1025 A1025 A");
});
