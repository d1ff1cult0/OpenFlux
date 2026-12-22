import { expect, test } from "./fixtures";

test("the PV curve follows the sliders and has no solution beyond the nose", async ({ page }) => {
  await page.goto("/learn/power-flow-fundamentals/security");
  const figure = page.locator("figure.interactive");
  await expect(figure).toContainText("0.949 pu (low solution 0.316 pu)");
  await expect(figure).toContainText("5.00 pu at 0.707 pu");
  await figure.getByRole("slider", { name: "Reactance x" }).fill("0.2");
  await expect(figure).toContainText("no solution");
  await expect(figure).toContainText("exceeded by 0.50 pu");
  await figure.getByRole("button", { name: "Power factor 0.95 leading" }).click();
  await expect(figure).toContainText("3.45 pu at 0.853 pu");
});
