import { expect, test } from "./fixtures";

test("the capacitors that raise a power factor", async ({ page }) => {
  await page.goto("/engineer/power-factor");
  const results = page.getByRole("group", { name: "Power factor: results" });
  // 100 (tan acos 0.75 - tan acos 0.95)
  await expect(results.locator("dl")).toContainText("55.32 kvar");

  // The published example: three capacitors of 8.75 µF in delta.
  const fields = { "Active power": "1.134", Voltage: "207.8", "Power factor now, lagging": "0.9357", "Power factor wanted": "1", Frequency: "60" };
  for (const [name, value] of Object.entries(fields)) await page.getByLabel(name, { exact: true }).fill(value);
  await expect(results.locator("dl")).toContainText("8.75");
  await page.getByRole("button", { name: "One phase" }).click();
  await expect(results.locator("dl")).not.toContainText("star");

  await page.getByLabel("Power factor wanted").fill("0.9");
  await expect(page.getByText("The power factor wanted is lower than the one now.")).toBeVisible();
});
