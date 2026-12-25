import { expect, test } from "./fixtures";

test("the critical clearing time follows from the areas, and later clearing loses the machine", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/engineer/transient-stability");
  const verdict = page.locator(".swing-verdict");
  await expect(verdict).toContainText("stable, the rotor turns back");
  const heading = await page.getByRole("heading", { name: /^Critical clearing time \d/ }).textContent();
  const critical = Number(/([\d.]+) s/.exec(heading!)![1]);
  await expect(async () => {
    await page.getByLabel("Fault cleared after, s").fill((critical + 0.002).toFixed(3));
    await expect(verdict).toContainText("loses synchronism", { timeout: 500 });
  }).toPass({ timeout: 15_000 });
  await page.getByLabel("Fault cleared after, s").fill((critical - 0.002).toFixed(3));
  await expect(verdict).toContainText("turns back");

  await page.getByRole("button", { name: "Copy link" }).click();
  await expect(page.getByText("Link copied")).toBeVisible();
  const other = await context.newPage();
  await other.goto(await page.evaluate(() => navigator.clipboard.readText()));
  await expect(other.getByLabel("Fault cleared after, s")).toHaveValue((critical - 0.002).toFixed(3));

  await page.getByText("The swing curve by hand").click();
  await expect(page.getByText("the steps are too large")).toBeVisible();
  await page.getByLabel("Fault cleared after, s").fill("0.225");
  await expect(page.getByText("the steps are too large")).toBeHidden();
  await expect(page.getByRole("region", { name: "Point by point" }).getByRole("row")).toHaveCount(22);
  await page.getByRole("button", { name: "Distant fault" }).click();
  await expect(page.getByRole("heading", { name: "Stable, however long the fault lasts" })).toBeVisible();
  await page.getByLabel("Pmax after").fill("0.5");
  await expect(page.getByRole("alert").filter({ hasText: "must be the smallest" })).toBeVisible();
  await page.getByLabel("Pmax during").fill("0.1");
  await expect(page.getByRole("heading", { name: "Unstable, however fast the fault is cleared" })).toBeVisible();
});
