import { expect, test } from "./fixtures";

test("the PV curve of a line, its nose, and what capacitors change", async ({ page }) => {
  await page.goto("/engineer/pv-curve");
  const results = page.getByRole("group", { name: "PV curve: results" });
  const list = results.locator("dl");
  // The same two buses in openflux cpf: 77.789 MW at 0.546 pu, and 0.841 pu at 47.5 MW.
  await page.getByLabel("Power factor", { exact: true }).fill("0.9");
  await page.getByLabel("Load now").fill("47.5");
  await expect(list).toContainText("77.79 MW");
  await expect(list).toContainText("0.546 pu");
  await expect(list).toContainText("0.841 pu");
  await expect(results.getByRole("img", { name: /largest load, 77\.79 MW; now 0\.841 pu/ })).toBeVisible();

  // Beyond the nose there is no voltage, until capacitors move it.
  await page.getByLabel("Load now").fill("80");
  await expect(results.getByRole("alert")).toContainText("beyond the nose");
  await expect(list).toContainText("no solution");
  await page.getByLabel("Capacitors at the load").fill("30");
  await expect(results.getByRole("alert")).toHaveCount(0);
  await expect(results.getByText("the grey curve is without the capacitors")).toBeVisible();
  await page.getByLabel("Capacitors at the load").fill("400");
  await expect(results.getByRole("alert")).toContainText("resonate");

  // The table on the page: half of E²/X with a power factor of 1.
  await expect(page.getByRole("region", { name: "Largest load without resistance" }).getByRole("row", { name: /^1 / })).toContainText("0.500");
});
