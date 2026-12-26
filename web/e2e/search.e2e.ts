import { expect, test } from "./fixtures";

test("the search finds a tool by another name, and a heading in a guide", async ({ page }) => {
  await page.goto("/about");
  const dialog = page.getByRole("dialog", { name: "Search this site" });
  await expect(async () => {
    await page.keyboard.press("Control+k");
    await expect(dialog).toBeVisible({ timeout: 500 });
  }).toPass({ timeout: 15_000 });
  const field = dialog.getByRole("searchbox");
  await expect(field).toBeFocused();
  await field.fill("fault current");
  await expect(dialog.getByRole("status")).toHaveText(/\d+ results?/);
  await expect(dialog.getByRole("link", { name: "Short-circuit calculator" })).toBeVisible();
  await field.fill("zebra");
  await expect(dialog.getByText("Nothing found")).toBeVisible();

  await field.fill("equal area criterion");
  await expect(dialog.getByRole("link").first()).toContainText("Critical clearing time");
  await field.press("Enter");
  await expect(page).toHaveURL(/\/engineer\/transient-stability/);
  await expect(dialog).toBeHidden();

  await page.getByRole("button", { name: "Search" }).click();
  await field.fill("by the standard iec 60909");
  await field.press("ArrowDown");
  await expect(dialog.getByRole("link").first()).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/learn\/guides\/short-circuit-python#/);
  await expect(page.getByRole("heading", { name: /By the standard/ })).toBeInViewport();

  // Escape closes it, and the focus goes back to the button. No single character opens it (WCAG 2.1.4).
  await page.goto("/about");
  const button = page.getByRole("button", { name: "Search" });
  await expect(async () => {
    await button.press("Enter");
    await expect(dialog).toBeVisible({ timeout: 500 });
  }).toPass({ timeout: 15_000 });
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(button).toBeFocused();
  await page.keyboard.press("/");
  await expect(dialog).toBeHidden();
});
