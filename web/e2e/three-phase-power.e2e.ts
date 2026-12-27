import { expect, test } from "./fixtures";

test("the current of a three-phase load, and a load of three impedances", async ({ page }) => {
  await page.goto("/engineer/three-phase-power");
  const results = page.getByRole("group", { name: "Three-phase power: results" });
  // 15 kW / (sqrt(3) x 400 V x 0.85)
  await expect(results.locator("dl")).toContainText("25.47 A");
  await page.getByRole("button", { name: "A", exact: true }).click();
  await expect(results.locator("dl")).toContainText("8.833 kW");
  await page.getByRole("button", { name: "One phase" }).click();
  await expect(results.locator("dl")).toContainText("5.1 kW");
  await expect(results).not.toContainText("Delta");
  await page.getByRole("button", { name: "Leading" }).click();
  await expect(results.locator("dl")).toContainText("−3.161 kvar");

  // The table: 11 kW at 400 V with power factor 0.8 takes 19.8 A.
  await expect(page.getByRole("region", { name: "Current by power at 400 V" }).getByRole("row", { name: /^11 / })).toContainText("19.8 A");

  // The published example: 50 ohm with power factor 0.8 in delta on 173.2 V takes 6 A and 1440 W.
  const load = page.getByRole("group", { name: "Load impedance: values" });
  for (const [name, value] of [["Voltage between lines", "173.205"], ["Resistance of one phase", "40"], ["Reactance of one phase", "30"]]) await load.getByLabel(name).fill(value);
  await load.getByRole("button", { name: "Delta" }).click();
  const taken = page.getByRole("group", { name: "Load impedance: results" });
  await expect(taken.locator("dl")).toContainText("6 A");
  await expect(taken.locator("dl")).toContainText("1.44 kW");
  await load.getByLabel("Resistance of one phase").fill("0");
  await expect(taken.locator("dl")).toContainText("0 kW");
  await load.getByLabel("Reactance of one phase").fill("0");
  await expect(taken.getByRole("alert")).toContainText("short circuit");
});
