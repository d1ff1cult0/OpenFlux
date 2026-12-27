import { expect, test } from "./fixtures";

test("the capacitors that raise a power factor", async ({ page }) => {
  await page.goto("/engineer/power-factor");
  const results = page.getByRole("group", { name: "Power factor: results" });
  // 100 (tan acos 0.75 - tan acos 0.95)
  await expect(results.locator("dl")).toContainText("55.32 kvar");

  // The table for each kW, with the same load in the example under it.
  await expect(page.getByRole("region", { name: "Capacitors for each kW" }).getByRole("row", { name: /^0\.75 / })).toContainText("0.553");

  // The published example: three capacitors of 8.75 µF in delta.
  const fields = { "Active power": "1.134", Voltage: "207.8", "Power factor now, lagging": "0.9357", "Power factor wanted": "1", Frequency: "60" };
  for (const [name, value] of Object.entries(fields)) await page.getByLabel(name, { exact: true }).fill(value);
  await expect(results.locator("dl")).toContainText("8.75");
  await page.getByRole("button", { name: "One phase" }).click();
  await expect(results.locator("dl")).not.toContainText("star");

  // A link holds the values and the choice, and brings them back on another visit.
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.getByRole("button", { name: "Copy link" }).click();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  await page.goto("about:blank");
  await page.goto(link);
  await expect(page.getByLabel("Voltage")).toHaveValue("207.8");
  await expect(page.getByRole("button", { name: "One phase" })).toHaveAttribute("aria-pressed", "true");
  await page.goto("about:blank");
  await page.goto(link.replace("phase=1", "phase=7"));
  await expect(page.getByLabel("Voltage")).toHaveValue("207.8");
  await expect(page.getByRole("button", { name: "Three phases" })).toHaveAttribute("aria-pressed", "true");

  await page.getByLabel("Power factor wanted").fill("0.9");
  await expect(page.getByText("The power factor wanted is lower than the one now.")).toBeVisible();
});
