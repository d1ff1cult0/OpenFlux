import { expect, test } from "playwright/test";

test("the data sources say what is used, what is withheld and what is not used", async ({ page }) => {
  await page.goto("/trust/sources");
  const used = page.getByRole("region", { name: "Used on this site" });
  await expect(used.getByRole("heading", { name: /^Day-ahead prices for AT, BE/ })).toBeVisible();
  await expect(used.getByText("Sharing")).toHaveCount(0);
  const withheld = page.getByRole("region", { name: "Only on a private server" });
  await expect(withheld.getByText("Not allowed", { exact: true })).toBeVisible();
  const unused = page.getByRole("region", { name: "Not used" });
  await expect(unused.getByRole("listitem")).toHaveCount(4);
  // Open to everybody, and yet not free to publish.
  await expect(unused).toContainText("the terms exclude Day-Ahead Prices");
  await page.getByText("Status of this server").click();
  await expect(page.getByText(/^Public data mode/)).toBeVisible();
});
