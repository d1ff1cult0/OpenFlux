import { expect, test } from "./fixtures";

test("three phasors become symmetrical components, and back", async ({ page }) => {
  await page.goto("/engineer/symmetrical-components");
  const inputs = page.getByRole("group", { name: "Symmetrical components: values" });
  const results = page.getByRole("group", { name: "Symmetrical components: results" });
  // One line open: 10 A goes in through a and comes back through b.
  const values = ["10", "0", "10", "180", "0", "0"];
  for (const [i, value] of values.entries()) await inputs.getByRole("spinbutton").nth(i).fill(value);
  await expect(results.locator("dl")).toContainText("5.774 ∠ -30°");
  await expect(results.locator("dl")).toContainText("5.774 ∠ 30°");
  await expect(results.locator("dl")).toContainText("100 %");
  await expect(results.getByRole("img", { name: /^Zero sequence: a 0, b 0, c 0/ })).toBeVisible();
  // The published example, back to the phases: 0.976 at −117.5°, up to its rounding.
  await expect(page.getByRole("group", { name: "Phases from components: results" }).getByRole("row").nth(2)).toContainText("0.9764");
});
