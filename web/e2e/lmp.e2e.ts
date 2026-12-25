import { expect, test } from "./fixtures";

test("locational prices part when a line is full, and say where the next MWh comes from", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/engineer/locational-prices");
  await expect(page.getByRole("heading", { name: "Prices from 20.00 to 60.00 per MWh" })).toBeVisible();
  await expect(page.locator(".lmp-sum")).toHaveText("−1 × 20 + 2 × 40 = 60.00 per MWh");
  await expect(async () => {
    await page.getByLabel("Demand, % of the loads").fill("70");
    await expect(page.getByRole("heading", { name: "One price: 20.00 per MWh" })).toBeVisible({ timeout: 500 });
  }).toPass({ timeout: 15_000 });
  await page.getByLabel("Demand, % of the loads").fill("120");
  await page.getByRole("button", { name: "Bus 2: 40.00 per MWh" }).click();
  await expect(page.getByRole("heading", { name: "The price at bus 2: 40.00" })).toBeVisible();
  await page.getByRole("button", { name: "Copy link" }).click();
  await expect(page.getByText("Link copied")).toBeVisible();
  const other = await context.newPage();
  await other.goto(await page.evaluate(() => navigator.clipboard.readText()));
  await expect(other.getByLabel("Demand, % of the loads")).toHaveValue("120");

  await page.getByRole("button", { name: "5-bus PJM system" }).click();
  await expect(page.getByRole("button", { name: "Bus 4: 39.94 per MWh" })).toBeVisible();
  await page.getByLabel("Demand, % of the loads").fill("200");
  await expect(page.getByRole("alert").filter({ hasText: "all units together make at most 1530 MW" })).toBeVisible();
});
