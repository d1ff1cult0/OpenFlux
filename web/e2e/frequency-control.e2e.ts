import { expect, test } from "./fixtures";

test("the frequency after a change of the load", async ({ page }) => {
  await page.goto("/engineer/frequency-control");
  const out = page.getByRole("group", { name: "Frequency: results" }).locator("dl");
  // Without help of the load, the published example: 49.769 Hz, 61.54 and 118.46 MW.
  await page.getByLabel("Load change per 1 %").fill("0");
  await expect(out).toContainText("49.769 Hz");
  await expect(out).toContainText("+11.54 MW, to 61.54 MW");
  await expect(out).toContainText("+18.46 MW, to 118.5 MW");
  await expect(page.getByRole("img", { name: /^Frequency in the first 20 seconds: lowest/ })).toBeVisible();
  await page.getByLabel("Change of the load").fill("-30");
  await expect(out).toContainText("50.231 Hz");
  await expect(out).toContainText("Highest frequency");
  await page.getByLabel("Change of the load").fill("200");
  await expect(page.getByRole("alert").filter({ hasText: "generators can give" })).toContainText("150 MW more");
});
