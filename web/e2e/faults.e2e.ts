import { expect, test } from "./fixtures";

test("the short-circuit calculator solves a fault, shows the steps and keeps the network in a link", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/engineer/short-circuit");
  const currents = page.getByRole("region", { name: "Fault currents" });
  await expect(currents.getByRole("row", { name: "Three phases" })).toBeVisible();
  await expect(async () => {
    await page.getByLabel("Generators and grids").fill("4 0.15 0.15 0.05 0.08333333\n5 0.15 0.15 0.05 0.08333333");
    await page.getByLabel("Transformers").fill("4 1 0.1 YNyn0\n5 2 0.1 Dyn11");
    await page.getByLabel("Lines", { exact: true }).fill("1 2 0.125 0.3\n1 3 0.15 0.35\n2 3 0.25 0.7125");
    await page.getByLabel("Fault reactance").fill("0.1");
    await expect(currents.getByRole("row", { name: "Three phases" })).toContainText("3.1250", { timeout: 500 });
  }).toPass({ timeout: 15_000 });
  await expect(currents.getByRole("row", { name: "One phase to ground" })).toContainText("2.7523");
  await page.getByRole("button", { name: "Two phases", exact: true }).click();
  await expect(page.locator(".fault-steps")).toContainText("1.8519 ∠ −90.00°");
  await page.getByLabel("Faulted bus", { exact: true }).selectOption("5");
  await page.getByRole("button", { name: "One phase to ground" }).click();
  await page.getByRole("button", { name: "Copy link" }).click();
  await expect(page.getByText("Link copied")).toBeVisible();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  const steps = await page.locator(".fault-steps").innerText();

  const other = await context.newPage();
  await other.goto(link);
  await expect(other.getByLabel("Faulted bus", { exact: true })).toHaveValue("5");
  await expect.poll(() => other.locator(".fault-steps").innerText()).toBe(steps);

  await page.getByLabel("Transformers").fill("4 1 0.1 YNd2");
  await expect(page.getByRole("alert").filter({ hasText: "odd clock number" })).toBeVisible();
});
