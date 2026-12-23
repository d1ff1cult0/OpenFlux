import { expect, test } from "./fixtures";

test("the PTDF and LODF tables, a transfer with an outage, and a network from the workbench", async ({ page }) => {
  await page.goto("/engineer/ptdf-lodf");
  const cell = (table: string, row: number, column: number) => page.getByRole("region", { name: `${table} table` }).getByRole("row").nth(row).getByRole("button").nth(column - 1);
  await expect(cell("PTDF", 1, 1)).toHaveText("0.1939");
  await expect(page.getByText("the flow on line 1–2, counted from bus 1, changes by 0.1939 MW")).toBeVisible();
  // All 100 MW must arrive at bus 3, over 2-3 and 3-4, also after an outage.
  const flows = page.getByRole("region", { name: "Flows of the transfer" });
  await expect(flows.getByRole("row", { name: "2–3" })).toContainText("50.9");
  await expect(flows.getByRole("row", { name: "3–4" })).toContainText("−49.1");
  await page.getByLabel("and then lose line").selectOption("2–3");
  await expect(flows.getByRole("row", { name: "2–3" })).toContainText("out");
  await expect(flows.getByRole("row", { name: "3–4" })).toContainText("−100.0");

  await page.getByRole("button", { name: "3 buses of the lesson" }).click();
  await expect(cell("PTDF", 1, 2)).toHaveText("−0.7692");
  await page.getByLabel("Slack bus").selectOption("all buses equally");
  await expect(cell("PTDF", 1, 2)).not.toHaveText("−0.7692");
  await page.getByLabel("Lines and transformers").fill("1 2 0.1 0");
  await expect(page.getByRole("alert").filter({ hasText: "Line 1–2 has x = 0" })).toBeVisible();

  // The line to bus 8 is its only one.
  await page.goto("/engineer/grid?case=pglib_case14_ieee");
  await page.getByRole("tab", { name: "Solver" }).click();
  await page.getByRole("button", { name: "PTDF and LODF" }).click();
  await expect(page).toHaveURL(/\/engineer\/ptdf-lodf#network=/);
  await expect(page.getByLabel("Slack bus")).toHaveValue("1");
  await page.getByRole("button", { name: "LODF: outages" }).click();
  await expect(cell("LODF", 1, 14)).toHaveText("–");
  await cell("LODF", 1, 14).click();
  await expect(page.getByText("The outage of line 7–8 cuts the network in two.")).toBeVisible();
  await page.getByLabel("Copy the LODF table for").selectOption("csv");
  await expect(page.getByLabel("Code: the table")).toContainText("line,1-2,1-5,2-3");
});
