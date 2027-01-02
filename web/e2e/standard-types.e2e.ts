import { readFile } from "node:fs/promises";
import type { Page } from "playwright/test";
import { expect, readJson, ROOT, test } from "./fixtures";

const inspector = (page: Page) => page.getByRole("complementary", { name: "Inspector" });
const panel = (page: Page) => page.getByRole("tabpanel");
const field = (page: Page, name: string) => panel(page).getByRole("spinbutton", { name, exact: true });
const commit = async (page: Page, name: string, value: number) => {
  await field(page, name).fill(String(value));
  await field(page, name).blur();
};

async function start(page: Page) {
  await page.goto("/engineer/grid");
  // On a phone it is behind a button.
  const more = page.getByRole("button", { name: "More controls" });
  if (await more.isVisible()) await more.click();
  await page.getByRole("button", { name: "New", exact: true }).click();
  await expect(panel(page)).toContainText("Bus 2");
}

test("a network of standard types has the voltages of pandapower, and keeps them in a link and a file", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const { base_mva, buses, branches, vm_pu } = readJson(ROOT, "web/src/engine/standardTypes.reference.json").networks["from 110 kV to 0.4 kV"];
  expect(base_mva).toBe(100);
  await start(page);
  for (const [k, [from, to, name, km, count]] of branches.entries()) {
    const [kv, p, q] = buses[to - 1];
    if (k) {
      await panel(page).getByRole("button", { name: "Add load" }).waitFor();
      await page.getByRole("button", { name: "Add connected bus" }).first().click();
      await expect(panel(page)).toContainText(`Bus ${to}`);
      await commit(page, "Base voltage", kv);
      await panel(page).getByRole("button", { name: "Add load" }).click();
    }
    await commit(page, "P", p);
    await commit(page, "Q", q);
    await panel(page).getByRole("button", { name: `Branch ${from}–${to}` }).click();
    await panel(page).getByLabel("Type", { exact: true }).selectOption(name);
    if (km) await field(page, "Length, km").fill(String(km));
    await field(page, km ? "Parallel circuits" : "In parallel").fill(String(count));
    await expect(panel(page).getByRole("status")).toBeEmpty();
    await panel(page).getByRole("button", { name: "Fill in" }).click();
    await expect(panel(page).getByRole("status")).toHaveText("Filled in. Undo takes it back.");
    await expect(panel(page)).toContainText(`${km ? "line" : "transformer"} ${from} → ${to}`);
    await page.getByRole("tab", { name: "Buses" }).click();
    await page.getByRole("button", { name: `Select bus ${to}`, exact: true }).click();
    await page.getByRole("tab", { name: "Selection" }).click();
    await expect(panel(page).getByText("Still with example values")).toHaveCount(0);
  }
  await page.getByRole("tab", { name: "Buses" }).click();
  await page.getByRole("button", { name: "Select bus 1", exact: true }).click();
  await page.getByRole("tab", { name: "Selection" }).click();
  await commit(page, "V setpoint", 1.02);

  const same = async (p: Page) => {
    await expect(inspector(p).getByText("converged", { exact: true })).toBeVisible();
    await p.getByRole("tab", { name: "Buses" }).click();
    for (const [i, vm] of vm_pu.entries())
      await expect(panel(p).getByRole("row").filter({ has: p.getByRole("button", { name: `Select bus ${i + 1}`, exact: true }) })).toContainText(vm.toFixed(4));
  };
  await same(page);

  await page.getByRole("button", { name: "Copy link" }).click();
  await expect(page.getByText("Link copied, with the network in it")).toBeVisible();
  const other = await context.newPage();
  await other.goto(await page.evaluate(() => navigator.clipboard.readText()));
  await same(other);
  await other.close();

  await page.getByText("Export", { exact: true }).click();
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: /MATPOWER case/ }).click()]);
  // From, to, r, x, b and rating of the first line: 60 km with two circuits.
  const row = /mpc\.branch = \[\s*(?:%.*\s*)?1\s+2\s+(\S+)\s+(\S+)\s+(\S+)\s+(\S+)/.exec(await readFile(await download.path(), "utf8"))!;
  [0.0294545455, 0.0966942149, 0.0410543328, 245.777].forEach((x, i) => expect(Number(row[i + 1])).toBeCloseTo(x, i < 3 ? 6 : 2));
});

test("a type is offered only at its voltage, and Undo takes it back", async ({ page }) => {
  await start(page);
  await panel(page).getByRole("button", { name: "Branch 1–2" }).click();
  await panel(page).getByLabel("Type", { exact: true }).selectOption("N2XS(FL)2Y 1x240 RM/35 64/110 kV");
  await field(page, "Length, km").fill("0");
  await expect(panel(page).getByRole("alert")).toHaveText("The length must be a number above 0.");
  await expect(panel(page).getByRole("button", { name: "Fill in" })).toBeDisabled();
  await field(page, "Length, km").fill("10");
  await panel(page).getByRole("button", { name: "Fill in" }).click();
  await expect(field(page, "X")).toHaveValue("0.012314");
  // Passing through a field that shows a rounded value is no edit.
  await field(page, "X").focus();
  await field(page, "X").blur();
  await expect(panel(page).getByRole("status")).toHaveText("Filled in. Undo takes it back.");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(field(page, "X")).toHaveValue("0.1");
  await expect(field(page, "Rating A")).toHaveValue("0");
  await expect(panel(page).getByRole("status")).toBeEmpty();

  const setVoltage = async (bus: number, kv: number) => {
    await page.getByRole("tab", { name: "Buses" }).click();
    await page.getByRole("button", { name: `Select bus ${bus}`, exact: true }).click();
    await page.getByRole("tab", { name: "Selection" }).click();
    await commit(page, "Base voltage", kv);
  };
  await setVoltage(1, 150);
  await panel(page).getByRole("button", { name: "Branch 1–2" }).click();
  await expect(panel(page)).toContainText("this one is between 150 and 110 kV");
  await setVoltage(2, 150);
  await panel(page).getByRole("button", { name: "Branch 1–2" }).click();
  await expect(panel(page)).toContainText("The list has lines for 0.4, 10, 20, 110, 220 and 380 kV, and this one is at 150 kV.");
  await setVoltage(1, 400);
  await setVoltage(2, 400);
  await panel(page).getByRole("button", { name: "Branch 1–2" }).click();
  await panel(page).getByLabel("Type", { exact: true }).selectOption("679-AL1/86-ST1A 380.0");
  await expect(panel(page)).toContainText("This type is for 380 kV. The values are calculated with the 400 kV of the bus.");
  await expect(panel(page)).toContainText("A real line with 4 has about 1/4 of this resistance and 4 times the rating.");
});

test("a charging that was changed is in the link of a library case", async ({ page }) => {
  await page.goto("/engineer/grid?case=pglib_case14_ieee&set=b1y:0.2");
  await expect(inspector(page).getByText("converged", { exact: true })).toBeVisible();
  await expect(field(page, "B")).toHaveValue("0.2");
  // Its base voltage is 1 kV in the file; the choice is one closed line there.
  await expect(panel(page).getByText("Fill in from a standard line or cable")).toBeVisible();
  await expect(panel(page).getByText("The list has lines for")).toBeHidden();
});

test("the per-unit calculator starts from the same types", async ({ page }) => {
  await page.goto("/engineer/per-unit");
  const line = page.getByRole("group", { name: "Line: values" });
  await line.getByLabel("Standard type").selectOption({ label: "Overhead line 243-AL1/39-ST1A" });
  await expect(line.getByLabel("Nominal voltage")).toHaveValue("20");
  await line.getByLabel("Resistance").fill("0.2");
  await expect(line.getByLabel("Standard type").locator("option:checked")).toHaveText("Your own values");
  const transformer = page.getByRole("group", { name: "Transformer: values" });
  await transformer.getByLabel("Standard type").selectOption({ label: "40 MVA 110/20 kV" });
  await expect(transformer.getByRole("link", { name: "BSD 3-Clause" })).toBeVisible();
  // 16.2 % on 40 MVA, moved to 100 MVA.
  await expect(page.getByRole("group", { name: "Transformer: results" })).toContainText("0.40491 pu");
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true });
  test("a line is filled in without scrolling sideways", async ({ page }) => {
    await start(page);
    await panel(page).getByRole("button", { name: "Branch 1–2" }).tap();
    await panel(page).getByLabel("Type", { exact: true }).selectOption("243-AL1/39-ST1A 110.0");
    await panel(page).getByRole("button", { name: "Fill in" }).tap();
    await expect(panel(page).getByRole("status")).toHaveText("Filled in. Undo takes it back.");
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
    await expect(inspector(page).getByText("converged", { exact: true })).toBeVisible();
  });
});
