import { expect, test } from "./fixtures";

test("the voltage drop calculator finds the drop, the smallest size and the greatest length", async ({ page }) => {
  await page.goto("/engineer/voltage-drop");
  const results = page.getByRole("group", { name: "Voltage drop: results" });
  // √3 × 63 × 0.08 × (1.15 × 1.1965 × 0.85 + 0.08 × 0.5268) = 10.58 V
  await expect(results.locator("dl")).toContainText("10.6 V, 2.64 %");
  await expect(results.locator("dl")).toContainText("16 mm²");
  // The table: √3 × (1.15 × 1.1965 × 0.85 + 0.08 × 0.5268) = 2.10, and the example under it.
  await expect(page.getByRole("region", { name: "Voltage drop per ampere and kilometre" }).getByRole("row", { name: /^16 / })).toContainText("2.10");
  await page.getByLabel("Length, one way").fill("160");
  await expect(results.locator("dl")).toContainText("no");
  await expect(results.locator("dl")).toContainText("35 mm²");
  await page.getByRole("button", { name: "DC", exact: true }).click();
  await page.getByRole("button", { name: "kW", exact: true }).click();
  await page.getByLabel("Voltage", { exact: true }).fill("48");
  await page.getByLabel("Load", { exact: true }).fill("0.96");
  await page.getByLabel("Length, one way").fill("10");
  await expect(results.locator("ol")).toContainText("960 W / (48 V) = 20 A");
  // 2 × 20 × 0.01 × 1.15 × 1.1965
  await expect(results.locator("dl")).toContainText("0.55 V, 1.15 %");
  await page.getByLabel("Length, one way").fill("100000");
  await expect(results.getByRole("alert")).toContainText("cannot bring that current");
});
