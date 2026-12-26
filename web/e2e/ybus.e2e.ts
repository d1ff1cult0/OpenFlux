import { expect, test } from "./fixtures";

test("the Y-bus calculator shows the matrix, what it is made of, and which row is wrong", async ({ page }) => {
  await page.goto("/engineer/y-bus");
  const matrix = page.getByRole("region", { name: "Bus admittance matrix" });
  const cell = (row: number, column: number) => matrix.getByRole("row").nth(row).getByRole("button").nth(column - 1);
  await expect(cell(2, 2)).toHaveText("6.7873 − j30.9955");
  await cell(2, 2).click();
  await expect(page.locator(".ybus-element")).toContainText("Row 2, column 2");
  await expect(page.locator(".ybus-element")).toContainText("y of 1–2");
  await expect(page.locator(".ybus-element .sum")).toContainText("6.7873 − j30.9955");
  await page.getByRole("button", { name: "Polar" }).click();
  await expect(cell(1, 2)).toHaveText("12.1268 ∠ 104.04°");
  await page.getByLabel("Copy the matrix for").selectOption("matlab");
  await expect(page.getByLabel("Code: the matrix")).toContainText("Y = [\n    4.864253-21.380090i,");

  const lines = page.getByLabel("Lines and transformers");
  await lines.fill("1 2 0,02 0,1");
  await expect(page.getByRole("alert").filter({ hasText: "Row 1" })).toContainText("use a point for decimals");
  await lines.fill("1 2 0 0.1\n2 3 0 0.2");
  await page.getByLabel("Shunts").fill("3 0 0.05");
  await page.getByRole("button", { name: "G + jB" }).click();
  await expect(cell(3, 3)).toHaveText("0.0000 − j4.9500");
  await cell(1, 3).click();
  await expect(page.locator(".ybus-element")).toContainText("No line connects bus 1 and bus 3");

  // On to a load flow with these lines, and from there back to the matrix.
  await page.getByRole("button", { name: "Use these lines in a load flow" }).click();
  await expect(page.getByRole("application", { name: "Network diagram with 3 buses and 2 branches" })).toBeVisible();
  await expect(page.locator(".inspector").getByText("converged", { exact: true })).toBeVisible();
  await page.getByRole("tab", { name: "Solver" }).click();
  await page.getByRole("button", { name: "Admittance matrix" }).click();
  await expect(page).toHaveURL(/\/engineer\/y-bus#network=/);
  await expect(cell(3, 3)).toHaveText("0.0000 − j4.9500");

  await page.getByRole("button", { name: "IEEE 14-bus system" }).click();
  await expect(matrix.getByRole("row")).toHaveCount(15);
});
