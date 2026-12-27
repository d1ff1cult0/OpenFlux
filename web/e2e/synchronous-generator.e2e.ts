import { expect, test } from "./fixtures";

test("the generator calculator gives the load angle, and says which limit is passed", async ({ page }) => {
  await page.goto("/engineer/synchronous-generator");
  const inputs = page.getByRole("group", { name: "Synchronous generator: values" });
  const results = page.getByRole("group", { name: "Synchronous generator: results" });
  await expect(results).toContainText("The machine can work here.");
  await expect(results).toContainText("current in the field winding sets the upper limit");
  await expect(results.getByRole("img", { name: /is inside it/ })).toBeVisible();
  await inputs.getByLabel("Reactive power, supplied").fill("80");
  await expect(results).toContainText("Too large: the current in the stator and the current in the field winding.");
  await inputs.getByLabel("Reactive power, supplied").fill("-40");
  await expect(results).toContainText("Too large: the load angle.");
  // 90 kW on a 4 kV bus with 50 ohm per phase, a published example: 13.85 degrees at 45 kvar.
  const example = { "Rated power": "1", "Rated voltage": "4", "Synchronous reactance": "3.125", "Terminal voltage": "4", "Active power": "0.09", "Reactive power, supplied": "0.045" };
  for (const [label, value] of Object.entries(example)) await inputs.getByLabel(new RegExp(`^${label}(?! factor)`)).fill(value);
  await expect(results.locator("dl")).toContainText("13.85°");
});
