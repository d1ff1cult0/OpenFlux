import { expect, test } from "./fixtures";

test("the short-circuit current at a transformer and at the end of a cable", async ({ page }) => {
  await page.goto("/engineer/transformer-short-circuit");
  const currents = page.getByRole("region", { name: "Short-circuit currents" });
  // The values of pandapower for this supply: 23.66, 13.34 and 8.57 kA.
  await expect(currents.getByRole("row", { name: /^Largest/ })).toContainText("23.7 kA");
  await expect(currents.getByRole("row", { name: /^Largest/ })).toContainText("13.3 kA");
  await expect(currents.getByRole("row", { name: /^Smallest, 2/ })).toContainText("8.57 kA");
  await expect(page.getByRole("img", { name: /^Along 50 m/ })).toBeVisible();
  await page.getByLabel("Length", { exact: true }).fill("0");
  await expect(currents.getByRole("row", { name: /^Largest/ })).toHaveText(/23\.7 kA\s*23\.7 kA/);
  await expect(page.getByRole("img", { name: /^Along/ })).toHaveCount(0);
  await page.getByRole("button", { name: "±10 %" }).click();
  // The smallest goes from a factor of 0.95 to 0.9: 18.13 x 0.9 / 0.95. The largest stays, as the correction of the transformer has the same factor.
  await expect(currents.getByRole("row", { name: /^Smallest, 2/ })).toContainText("17.2 kA");
  await page.getByLabel("Load losses").fill("4600");
  await expect(page.getByRole("alert").filter({ hasText: "load losses" })).toContainText("Check the losses in kW");
});
