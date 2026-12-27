import { expect, test } from "./fixtures";

test("the learn page leads to all guides of a part, and to practice by subject", async ({ page }) => {
  await page.goto("/learn");
  await page.getByRole("link", { name: /^All \d+ on outages and limits$/ }).click();
  await expect(page).toHaveURL(/\/learn\/guides#outages-and-limits$/);
  await expect(page.getByRole("heading", { name: "Outages and limits" })).toBeInViewport();
  await page.goto("/learn");
  await page.getByRole("link", { name: "Machines and stability" }).click();
  await expect(page.getByLabel("Subject")).toHaveValue("machines");
});
