import { expect, test } from "./fixtures";

test("the economic dispatch follows the demand, shows the steps, and is kept in a link", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/engineer/economic-dispatch");
  await expect(page.getByRole("heading", { name: "λ = 8.5000 per MWh" })).toBeVisible();
  await expect(async () => {
    await page.getByLabel("Demand, MW").fill("975");
    await expect(page.getByRole("heading", { name: "λ = 9.4000 per MWh" })).toBeVisible({ timeout: 500 });
  }).toPass({ timeout: 15_000 });
  await expect(page.locator(".fault-steps li")).toHaveCount(2);
  await expect(page.locator(".fault-steps")).toContainText("Unit 1 would be above its maximum, so it stays at 450 MW");
  await expect(page.getByRole("region", { name: "Dispatch" }).getByRole("row", { name: "Unit 2" })).toContainText("325.00");
  await page.getByRole("button", { name: "Copy link" }).click();
  await expect(page.getByText("Link copied")).toBeVisible();
  const other = await context.newPage();
  await other.goto(await page.evaluate(() => navigator.clipboard.readText()));
  await expect(other.getByLabel("Demand, MW")).toHaveValue("975");

  await page.getByRole("button", { name: "Merit order" }).click();
  await expect(page.getByRole("heading", { name: "λ = 45.0000 per MWh" })).toBeVisible();
  await page.getByLabel("Demand, MW").fill("5000");
  await expect(page.getByRole("alert").filter({ hasText: "from 0 to 390 MW" })).toBeVisible();
});
