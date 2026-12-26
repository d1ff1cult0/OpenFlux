import { expect, test } from "playwright/test";

test.use({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true });

test("on a phone the settings of the lab are one line of words, and open on demand", async ({ page }) => {
  await page.goto("/engineer/lab?case=pglib_case57_ieee");
  await expect(page.getByText("AC, lines and transformers, overload above 100\u00a0%, generation as it is")).toBeVisible();
  const balance = page.getByRole("checkbox", { name: "Balance generation" });
  await expect(balance).toBeHidden();
  // With the button to run on the first screen.
  const run = (await page.getByRole("button", { name: "Run experiment" }).boundingBox())!;
  expect(run.y + run.height).toBeLessThan(780);
  await page.getByRole("button", { name: "Settings" }).click();
  await balance.check();
  await page.getByRole("button", { name: "Fewer settings" }).click();
  await expect(page.getByText("generation balanced")).toBeVisible();
});
