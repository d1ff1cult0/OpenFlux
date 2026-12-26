import { expect, test } from "./fixtures";

test("a transformer from its open-circuit and short-circuit test", async ({ page }) => {
  await page.goto("/engineer/transformer-tests");
  const row = (name: string) => page.getByRole("row", { name: new RegExp(`^${name}`) });
  // Published: 400 and 231 ohm, 0.21 and 0.31 ohm at the 200 V side; 0.85 and 1.236 ohm at the 400 V side.
  await expect(row("Resistance R").getByRole("cell")).toHaveText(["0.85 Ω", "0.2125 Ω", "0.02125"]);
  await expect(row("Reactance X").getByRole("cell").nth(0)).toHaveText("1.236 Ω");
  await expect(row("Iron losses Rc").getByRole("cell").nth(1)).toHaveText("400 Ω");
  await expect(row("Magnetising Xm").getByRole("cell").nth(1)).toHaveText("230.9 Ω");
  const results = page.getByRole("group", { name: "Transformer tests: results" });
  // 3200 / (3200 + 85 + 100)
  await expect(results.locator("dl")).toContainText("94.53 %");
  await page.getByRole("button", { name: "Leading" }).click();
  await expect(results.locator("dl")).toContainText("−");

  await page.getByRole("button", { name: "Three phases" }).click();
  const fields = { "Rated power": "75", "High voltage": "34500", "Low voltage": "480", "Open circuit: voltage": "480", "Open circuit: current": "2", "Open circuit: power": "400", "Short circuit: voltage": "2010", "Short circuit: current": "1.26", "Short circuit: power": "912" };
  for (const [name, value] of Object.entries(fields)) await page.getByLabel(name, { exact: true }).fill(value);
  await expect(row("Resistance R").getByRole("cell").nth(0)).toHaveText("191.5 Ω");
  await expect(row("Reactance X").getByRole("cell").nth(2)).toHaveText("0.05677");

  await page.getByLabel("Short circuit: power").fill("9000");
  await expect(page.getByText("The short-circuit test has more watts than volts times amperes (4387 VA)")).toBeVisible();
});
