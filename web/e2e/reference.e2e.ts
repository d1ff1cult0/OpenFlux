import { expect, test } from "./fixtures";

test("the Python reference is found from the install page, and its links lead to what they name", async ({ page }) => {
  await page.goto("/engineer/install");
  await page.getByRole("link", { name: "reference of all functions" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Python reference" })).toBeVisible();
  // In the navigation it belongs to the page that leads here.
  const nav = page.getByRole("navigation", { name: "Tools" });
  await expect(nav.getByRole("link", { name: "Python & command line" })).toHaveAttribute("aria-current", "true");
  await expect(nav.getByRole("link", { name: "Python reference" })).toHaveCount(0);

  await expect(page.getByLabel("Signature of openflux.pypsa.screen")).toContainText("distribute_slack: bool = False,");
  const missing = await page.locator(".reference a[href^='#']").evaluateAll((links) => links.map((a) => a.getAttribute("href")!).filter((h) => !document.getElementById(h.slice(1))));
  expect(missing).toEqual([]);
  await page.getByRole("navigation", { name: "Contents" }).getByRole("link", { name: "run_contingency" }).click();
  await expect(page).toHaveURL(/#openflux\.pandapower\.run_contingency$/);
  await expect(page.getByRole("heading", { name: "run_contingency" })).toBeInViewport();
});
