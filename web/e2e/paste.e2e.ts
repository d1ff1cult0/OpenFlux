import { expect, test } from "./fixtures";

// What students type and paste. A wrong number without a word would be the worst answer.
test("a decimal comma in a number field is a decimal point", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "beforeinput of a paste differs");
  await page.goto("/engineer/transmission-line");
  const field = page.getByLabel("Resistance");
  await field.click();
  await page.keyboard.press("Control+A");
  await page.keyboard.type("0,12");
  await expect(field).toHaveValue("0.12");
  await field.selectText();
  await page.evaluate(() => {
    const area = document.createElement("textarea");
    area.value = "0,25";
    document.body.append(area);
    area.select();
    document.execCommand("copy");
    area.remove();
  });
  await field.selectText();
  await page.keyboard.press("Control+V");
  await expect(field).toHaveValue("0.25");
});

test("a number in a lesson figure can be cleared, and can be negative", async ({ page }) => {
  await page.goto("/learn/power-flow-fundamentals/power-flow");
  const figure = page.locator("figure.interactive");
  const load = figure.getByRole("group", { name: /Load at bus 3/ }).getByLabel("Q");
  const status = figure.locator(".pf-status");
  await expect(status).toContainText("Losses 0.858 MW");
  await load.click();
  await page.keyboard.press("Control+A");
  await page.keyboard.press("Backspace");
  await expect(load).toHaveValue("");
  await page.keyboard.type("-40");
  await expect(load).toHaveValue("-40");
  await expect(figure.getByRole("row", { name: /^3 PQ/ })).toContainText("40.00");
  await expect(figure.getByRole("row", { name: /^3 PQ/ })).not.toContainText("-40.00");
  // Left empty, it shows what the figure calculates with.
  await load.fill("");
  await load.blur();
  await expect(load).toHaveValue("-40");
});

test("line data in the forms of books, spreadsheets and MATLAB", async ({ page }) => {
  await page.goto("/engineer/y-bus");
  const lines = page.getByRole("textbox", { name: "Lines and transformers" });
  const first = page.getByRole("region", { name: "Bus admittance matrix" }).getByRole("row").nth(1).getByRole("cell").first();
  const value = "4.8643 − j21.3801";
  await expect(first).toHaveText(value);
  await lines.fill("[1 2 0.02 0.08; 1 3 0.02 0.10; 2 3 0.01 0.05]");
  await expect(first).toHaveText(value);
  await lines.fill("1\t2\t0,02\t0,08\n1\t3\t0,02\t0,10\n2\t3\t0,01\t0,05");
  await expect(first).toHaveText(value);
  await lines.fill("1\t2\t0.02\t0.08\n1\t3\t\t0.10\n2\t3\t0.01\t0.05");
  await expect(page.getByRole("alert").filter({ hasText: "Row 2: column 3 is empty" })).toBeVisible();

  await lines.fill("1 2 0.0192 0.0575 0.0264");
  await expect(first).toHaveText("5.2246 − j15.6335");
  await page.getByLabel("b is the charging at each end").check();
  await expect(first).toHaveText("5.2246 − j15.6203");
  await lines.fill("1 2 0 -40");
  await page.getByLabel("Admittances").check();
  await expect(first).toHaveText("0.0000 − j40.0000");
  // An example has the usual form.
  await page.getByRole("button", { name: "3-bus example" }).click();
  await expect(page.getByLabel("Admittances")).not.toBeChecked();
  await expect(first).toHaveText(value);
});

test("a load flow in kV, or with too much acceleration, says what to do", async ({ page }) => {
  await page.goto("/engineer/newton-raphson");
  const buses = page.getByLabel("Buses, in per unit");
  const lines = page.getByRole("textbox", { name: "Lines and transformers, in per unit" });
  await buses.fill("1 slack 110\n2 PQ -50 -20");
  await lines.fill("1 2 12 45");
  await expect(page.getByRole("alert").filter({ hasText: "divide kV by the base voltage" })).toBeVisible();
  await buses.fill("1 slack 1\n2 PQ \u22121 \u22120.5");
  await lines.fill("1 2 0.12 0.16");
  await page.getByRole("button", { name: "Gauss-Seidel" }).click();
  await expect(page.getByRole("region", { name: "Buses", exact: true }).getByRole("row").nth(2)).toContainText("0.70711");
  await page.getByLabel("Acceleration α").fill("1,6");
  await expect(page.getByRole("alert").filter({ hasText: "Try a smaller α" })).toBeVisible();
});
