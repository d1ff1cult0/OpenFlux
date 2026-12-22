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

test("the tool links of the security chapter show the numbers it quotes", async ({ page }) => {
  const chapter = "/learn/power-flow-fundamentals/security";
  await page.goto(chapter);
  await page.getByRole("link", { name: "Screen all 20 outages in the simulation lab" }).click();
  const worst = page.getByRole("row").filter({ hasText: "1–2" }).first();
  await expect(worst).toContainText("233");
  await expect(worst).toContainText("0.923");

  await page.goto(chapter);
  await page.getByRole("link", { name: "See the network without branch 1-2" }).click();
  await page.getByRole("tab", { name: "Branches" }).click();
  await expect(page.getByRole("tabpanel").getByRole("row").filter({ hasText: "1–5" })).toContainText("291.2");

  await page.goto(chapter);
  await page.getByRole("link", { name: "Trace the PV curves of the IEEE 14-bus network" }).click();
  await expect(page.locator("main")).toContainText(/943(\.\d+)? ?MW/);
});
