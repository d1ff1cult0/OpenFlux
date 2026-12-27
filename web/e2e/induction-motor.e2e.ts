import { expect, test } from "./fixtures";

test("an induction motor from its equivalent circuit", async ({ page }) => {
  await page.goto("/engineer/induction-motor");
  const out = page.getByRole("group", { name: "Motor: results" });
  // The example of the University of Calgary: 467 Nm, at most 1482 Nm, and 649 Nm (here with a decimal, 648.6) at the start.
  await expect(out.locator("dl")).toContainText("Slip2.5 %");
  await expect(out.locator("dl")).toContainText(/Torque46[67](\.\d)? Nm/);
  await expect(out.locator("dl")).toContainText("1482 Nm");
  await expect(out.locator("dl")).toContainText("648.6 Nm");
  await expect(out.getByRole("img", { name: /^Torque against speed/ })).toBeVisible();
  await page.getByRole("button", { name: "Star", exact: true }).click();
  await expect(out.locator("dl")).not.toContainText("Started in star");
  await page.getByRole("spinbutton", { name: "Speed" }).fill("1250");
  await expect(out.getByRole("alert")).toContainText("synchronous speed, here 1200 rpm");
  await page.getByRole("spinbutton", { name: "Poles" }).fill("5");
  await expect(out.getByRole("alert")).toContainText("must be even");
});
