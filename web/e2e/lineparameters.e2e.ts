import { expect, test } from "./fixtures";

test("line parameters follow the geometry and say what is wrong", async ({ page }) => {
  await page.goto("/engineer/line-parameters");
  const results = page.getByRole("group", { name: "Line: results" });
  await page.getByRole("button", { name: "IEEE 13-node feeder, line 601" }).click();
  await expect(page.getByRole("spinbutton", { name: "Phase c, sideways, m" })).toHaveValue("2.1336");
  // 0.3465 + j1.0179 ohm per mile.
  await results.getByText("Between the phases").click();
  await expect(results.getByRole("cell", { name: "0.2153 + j0.6325" })).toBeVisible();

  const zero = results.getByRole("row", { name: /^Reactance/ }).getByRole("cell").last();
  const before = await zero.textContent();
  await page.getByRole("group", { name: "Earth wires" }).getByRole("button", { name: "None" }).click();
  await expect(zero).not.toHaveText(before!);
  await expect(page.getByRole("spinbutton", { name: /Earth wire/ })).toHaveCount(0);

  // A link brings back the positions, without earth wires, and the conductor.
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  const shown = await zero.textContent();
  await page.getByRole("button", { name: "Copy link" }).click();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  await page.goto("about:blank");
  await page.goto(link);
  await expect(page.getByRole("spinbutton", { name: "Phase c, sideways, m" })).toHaveValue("2.1336");
  await expect(zero).toHaveText(shown!);
  await page.goto("about:blank");
  await page.goto("/engineer/line-parameters#line=at=nonsense");
  await expect(page.getByRole("spinbutton", { name: "Phase c, sideways, m" })).toHaveValue("-2.6");

  await page.getByRole("button", { name: "IEEE 13-node feeder, line 601" }).click();
  await page.getByRole("spinbutton", { name: "Phase a, sideways, m" }).fill("0");
  await expect(results.getByRole("alert")).toHaveText("Phase a and phase b touch.");
});

test("the table of typical values has every voltage, with bundles for the high ones", async ({ page }) => {
  await page.goto("/engineer/line-parameters");
  const table = page.getByRole("region", { name: "Typical line parameters by voltage" });
  // 380 kV in pandapower's standard types: 0.25 to 0.253 ohm/km, and four conductors of 0.042 to 0.059 ohm/km.
  await expect(table.getByRole("row", { name: /^380 / })).toHaveText(/^3804(0\.011–0\.015)0\.2511–15230–270530–620$/);
  await expect(table.getByRole("row")).toHaveCount(7);
});
