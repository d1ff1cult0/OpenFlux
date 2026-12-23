import { expect, test } from "./fixtures";

test("the sending end of a line, and the same line as a load flow", async ({ page }) => {
  await page.goto("/engineer/transmission-line");
  const row = (name: string) => page.getByRole("row", { name: new RegExp(`^${name}`) });
  await expect(row("Voltage, line to line")).toContainText("275.21 kV ∠ 14.41°");
  await expect(row("Voltage, line to line")).toContainText("267.39 kV ∠ 14.90°");

  await page.getByRole("button", { name: "Leading" }).click();
  await expect(page.getByText("−79.0 Mvar")).toBeVisible();
  await expect(row("Voltage regulation")).toContainText("−");
  await page.getByRole("button", { name: "Lagging" }).click();

  const pf = page.getByLabel("Power factor of the load");
  await pf.fill("1.2");
  await expect(page.getByText("must be above 0 and at most 1")).toBeVisible();
  await pf.fill("0.85");

  // The open line of exercise 3 of the fundamentals.
  const fields = { "Voltage at the load, line to line": "388.9", "Active power of the load": "0", Length: "200", Resistance: "0", Reactance: "0.30", "Shunt susceptance": "3.8" };
  for (const [name, value] of Object.entries(fields)) await page.getByLabel(name, { exact: true }).fill(value);
  await expect(page.getByText("Nothing is connected at the end of the line.")).toBeVisible();
  await expect(row("Voltage, line to line").getByRole("cell").nth(1)).toHaveText("380.03 kV ∠ 0.00°");
  await page.reload();

  // The engine must find the voltage at the load that the calculation started from: 1 pu of 210 kV.
  await page.getByRole("button", { name: "Open as a load flow" }).click();
  await expect(page).toHaveURL(/\/engineer\/grid#network=/);
  await expect(page.locator(".inspector").getByText("converged", { exact: true })).toBeVisible();
  await page.getByRole("tab", { name: "Buses" }).click();
  const bus = (id: number) => page.getByRole("tabpanel").getByRole("row").filter({ has: page.getByRole("button", { name: `Select bus ${id}`, exact: true }) });
  await expect(bus(1)).toContainText("1.2733"); // 267.39 / 210
  await expect(bus(2)).toContainText("1.0000");
  await expect(bus(2)).toContainText("-14.90");
});
