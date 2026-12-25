import { expect, test } from "./fixtures";
import { practiceSet } from "../src/learn/practice";

test("practice problems check answers, name a mistake, and give a class the same numbers", async ({ page }) => {
  const [line] = practiceSet(12);
  await page.goto("/learn/practice?set=12");
  await expect(page.getByRole("heading", { name: "Set 12" })).toBeVisible();
  const problem = page.locator("#per-unit");
  await expect(problem.getByText("Worked solution")).toBeVisible();
  const base = problem.getByLabel("Base impedance");
  // The form is there before its script.
  await expect(async () => {
    await base.fill(String(line.ask[0].value / Math.sqrt(3)));
    await problem.getByRole("button", { name: "Check" }).click();
    await expect(problem).toContainText("there is no √3", { timeout: 500 });
  }).toPass({ timeout: 15_000 });
  for (const a of line.ask) await problem.getByLabel(a.label).fill(a.value.toFixed(a.digits));
  await problem.getByRole("button", { name: "Check" }).click();
  await expect(problem.getByRole("status")).toHaveText("All right.");

  await page.getByRole("link", { name: "New numbers" }).click();
  await expect(page.getByRole("heading", { name: "Set 13" })).toBeVisible();
  await expect(base).toHaveValue("");
  await expect(page).toHaveURL(/set=13/);
  await page.getByLabel("Go to set").fill("12");
  await page.getByRole("button", { name: "Open" }).click();
  await expect(page.getByRole("heading", { name: "Set 12" })).toBeVisible();
});
