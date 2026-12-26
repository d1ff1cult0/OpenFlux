import { expect, test } from "./fixtures";

/** What a first-time visitor runs into on the way to an answer. */

test("a link to the lab opens at the top of the page", async ({ page }) => {
  await page.goto("/");
  for (const name of ["Lose any two lines at once", "Does a solar park fit on a feeder?", "Screen N-1 and N-2 outages"]) {
    await page.getByRole("link", { name, exact: true }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Simulation lab" })).toBeInViewport();
    expect(await page.evaluate(() => scrollY), name).toBe(0);
    await page.goto("/");
  }
});

test("a search without a full match shows the nearest pages", async ({ page }) => {
  await page.goto("/about");
  await page.getByRole("button", { name: "Search" }).click();
  const dialog = page.getByRole("dialog", { name: "Search this site" });
  await dialog.getByRole("searchbox").fill("2 MW windmill on my feeder");
  await expect(dialog.getByRole("status")).toHaveText("No page has all these words. These have some of them:");
  await expect(dialog.getByRole("link").first()).toContainText("Simulation lab");
});
