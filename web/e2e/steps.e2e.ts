import { expect, test } from "./fixtures";

test("a load flow with every step, by both methods, to the workbench and back", async ({ page }) => {
  await page.goto("/engineer/calculators");
  await page.getByRole("main").getByRole("link", { name: "Load flow, step by step" }).click();
  await expect(page.getByRole("heading", { name: "Solved in 3 iterations" })).toBeVisible();
  const cells = (region: string, row: number) => page.getByRole("region", { name: region, exact: true }).getByRole("row").nth(row).getByRole("cell");
  await expect(cells("Jacobian", 1)).toHaveText(["32.0954", "−19.6154", "−3.9231"]);
  await expect(cells("Corrections", 3)).toHaveText(["1.00000", "−0.00342", "0.99658"]);

  await page.getByRole("button", { name: "Iteration 1", exact: true }).click();
  await expect(page.getByRole("heading", { name: "From iteration 1 to iteration 2" })).toBeVisible();
  const last = await cells("Jacobian", 3).nth(2).textContent();
  await page.getByRole("button", { name: "ΔV/V" }).click();
  await expect(cells("Jacobian", 3).nth(2)).not.toHaveText(last!);
  await page.getByRole("button", { name: "Iteration 3", exact: true }).click();
  await expect(page.getByText("so this is the answer")).toBeVisible();

  await page.getByRole("button", { name: "Gauss-Seidel" }).click();
  await page.getByRole("button", { name: "Sweep 1", exact: true }).click();
  await expect(cells("Steps of this sweep", 2).last()).toHaveText("0.99695 ∠ −1.7449°");
  await expect(cells("Buses", 3)).toHaveText(["0.99549", "−2.8159°", "−1.5000", "−0.6000"]);

  // More load than the lines can carry, and an input that is not complete.
  const buses = page.getByLabel("Buses, in per unit");
  await buses.fill("1 slack 1.04\n2 PV 0.8 1.02\n3 PQ -25 -10");
  await expect(page.getByRole("heading", { name: "No solution found" })).toBeVisible();
  await buses.fill("1 slack 1.04\n2 PV 0.8 1.02\n3 PQ -1.5");
  await expect(page.getByRole("alert").filter({ hasText: "Bus row 3: a PQ bus needs P and Q" })).toBeVisible();

  await page.getByRole("button", { name: "3-bus exercise" }).click();
  await page.getByRole("button", { name: "Open in the workbench" }).click();
  await expect(page.locator(".inspector").getByText("converged", { exact: true })).toBeVisible();
  await page.getByRole("tab", { name: "Buses" }).click();
  await expect(page.getByRole("tabpanel").getByRole("row").filter({ has: page.getByRole("button", { name: "Select bus 3", exact: true }) })).toContainText("0.9955");
  await page.getByRole("tab", { name: "Solver" }).click();
  await page.getByRole("button", { name: "Every step" }).click();
  await expect(page).toHaveURL(/\/engineer\/newton-raphson#network=/);
  await expect(buses).toHaveValue("1  slack  1.04\n2  PV  0.8  1.02\n3  PQ  -1.5  -0.6");
});
