import { readFile } from "node:fs/promises";
import path from "node:path";
import { expect, ROOT, test } from "./fixtures";

/** One network across the workbench, the lab and the Back button. */

const FILE = path.join(ROOT, "validation/cases/pglib/pglib_opf_case30_as.m");

test("an imported network with edits stays open in the other tools", async ({ page }) => {
  await page.goto("/engineer/grid");
  await page.getByLabel("Import a network file").setInputFiles(FILE);
  await expect(page.locator(".inspector")).toContainText("pglib_opf_case30_as");
  await page.locator("#scale").fill("1.1");
  await page.getByRole("tab", { name: "Branches" }).click();
  await page.getByRole("button", { name: "Select branch 3 (2–4)" }).click();
  await page.getByRole("button", { name: "Take out of service" }).first().click();
  await expect(page).toHaveURL(/from=[a-z0-9]+&load=1\.1$/);

  await page.getByRole("navigation").getByRole("link", { name: "Simulation lab" }).first().click();
  await expect(page.locator("#lab-case option:checked")).toHaveText("pglib_opf_case30_as (changed)");
  await page.getByRole("button", { name: "Run experiment" }).click();
  // Branch 3 is out already.
  await expect(page.getByRole("status").filter({ hasText: "Experiment finished: 40 of 40 runs completed." })).toBeAttached();

  await page.getByRole("navigation").getByRole("link", { name: "Grid workbench" }).first().click();
  await expect(page.locator(".inspector")).toContainText("pglib_opf_case30_as");
  await expect(page.locator("#scale")).toHaveValue("1.1");
  await page.getByRole("button", { name: "Reset" }).click();
  await expect(page.locator(".inspector")).not.toContainText("Modified");
  await expect(page.locator(".inspector")).not.toContainText("Generation 2");

  // A reload keeps it too.
  await expect(page).toHaveURL(/from=[a-z0-9]+$/);
  await page.reload();
  await expect(page.locator(".inspector")).toContainText("pglib_opf_case30_as");
});

test("an edit right before a link is followed does not stop the navigation, and is kept", async ({ page }) => {
  await page.goto("/engineer/grid?case=pglib_case14_ieee");
  await page.getByRole("tab", { name: "Branches" }).click();
  // Slow enough that the pause after the edit ends before the next page is there.
  await page.route(/\/engineer\/lab/, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 800));
    await route.continue();
  });
  await page.getByRole("button", { name: "Select branch 3 (2–3)" }).click();
  await page.getByRole("button", { name: "Take out of service" }).first().click();
  await page.getByRole("navigation").getByRole("link", { name: "Simulation lab" }).first().click();
  await expect(page.locator("#lab-case option:checked")).toHaveText(/14-bus.*changed/);
});

test("the address of a network of another tab says so, and shows no result of another network", async ({ page }) => {
  await page.goto("/engineer/grid?from=abc123&out=9");
  await expect(page.getByRole("alert").filter({ hasText: "only that tab has it" })).toBeVisible();
  await expect(page.locator(".inspector")).toContainText("converged");
  await expect(page.locator(".inspector")).not.toContainText("Modified");
  await expect(page.locator(".inspector")).not.toContainText("Generation 2");
  await page.goto("/engineer/lab?from=abc123&experiment=n-1&run=1");
  await expect(page.getByRole("alert").filter({ hasText: "only that tab has it" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Run experiment" })).toBeEnabled();
  await expect(page.getByText(/Experiment finished/)).toHaveCount(0);
});

test("Back from an opened outage returns to the experiment", async ({ page }) => {
  await page.goto("/engineer/lab?case=pglib_case14_ieee");
  await page.getByLabel("Take out").selectOption("all");
  await page.getByRole("button", { name: "Run experiment" }).click();
  await page.getByRole("button", { name: "Outage Generator at 1", exact: true }).click();
  await expect(page.getByText(/the remaining generators are 1?\d\d[\d.]* MW short/)).toBeVisible();
  await page.getByRole("button", { name: "Open in the workbench" }).click();
  await expect(page.locator(".inspector")).toContainText("has to produce more or less than its generators can");
  await page.goBack();
  await expect(page.getByLabel("Take out")).toHaveValue("all");
  await expect(page.getByRole("status").filter({ hasText: "Experiment finished: 25 of 25 runs completed." })).toBeAttached();
});

test("the lab runs a library case with changes, and the original set points of an IEEE case", async ({ page }) => {
  await page.goto("/engineer/lab?case=pglib_case14_ieee&experiment=maximum-loading&direction=load_and_generation&run=1");
  const load = page.locator(".reading").filter({ hasText: "Maximum load" });
  await expect(load).toContainText("943");
  await page.getByRole("button", { name: "Use the original set points" }).click();
  await page.getByRole("button", { name: "Run experiment" }).click();
  await expect(load).toContainText("1,052");
  await page.getByRole("button", { name: "Copy link" }).click();
  await page.goto(page.url());
  await expect(load).toContainText("1,052");
  await expect(page.getByText("With the set points of the original IEEE case.")).toBeVisible();
});

test("undoes edits one by one, and compares with the set points chosen", async ({ page }) => {
  await page.goto("/engineer/grid?case=pglib_case14_ieee");
  const inspector = page.locator(".inspector");
  await expect(inspector).toContainText("converged");
  await page.getByRole("button", { name: "Use the original set points" }).click();
  await expect(inspector).toContainText("Losses13.4MW");
  await expect(inspector).not.toContainText("Compared with the baseline");
  await page.getByRole("tab", { name: "Branches" }).click();
  await page.getByRole("button", { name: "Select branch 3 (2–3)" }).click();
  await page.getByRole("button", { name: "Take out of service" }).first().click();
  await expect(inspector).toContainText("was 13.4");
  await page.keyboard.press("Control+z");
  await expect(inspector).toContainText("Modified: 1 edit(s)");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(inspector).not.toContainText("Modified");
  await expect(page.getByRole("button", { name: "Undo" })).toBeDisabled();
});

test("draws the PV curve of a bus that is chosen in the table", async ({ page }) => {
  await page.goto("/engineer/lab?case=pglib_case14_ieee&experiment=maximum-loading&direction=load_and_generation&run=1");
  await page.getByRole("button", { name: "Draw bus 13", exact: true }).click();
  await expect(page.getByText("falls fastest at the limit, and bus 13")).toBeVisible();
  const [svg] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "SVG" }).click()]);
  expect(await readFile(await svg.path(), "utf8")).toContain("bus 13");
});

test("the workbench starts with the network of the home page, and the lab still with its own study", async ({ page }) => {
  await page.goto("/engineer/grid");
  await expect(page.locator(".inspector strong").first()).toHaveText("IEEE 14-bus system");
  await expect(page.locator(".inspector").getByText("converged", { exact: true })).toBeVisible();
  // As in textbooks, which is not a change that somebody made.
  await expect(page.locator(".inspector")).toContainText("Losses13.4MW");
  await expect(page.locator(".inspector")).not.toContainText("Modified");
  await expect(page.locator(".inspector")).not.toContainText("Generation 2");
  await expect(page.getByRole("button", { name: "Reset" })).toBeDisabled();
  // Longer than the pause after which the open network is kept for other tools.
  await page.waitForTimeout(600);
  await page.getByRole("navigation").getByRole("link", { name: "Simulation lab" }).first().click();
  await expect(page.locator("#lab-case")).toHaveValue("pglib_case118_ieee");

  // Once it is changed, the lab follows.
  await page.goto("/engineer/grid?case=pglib_case14_ieee");
  await page.locator("#scale").fill("1.1");
  await page.getByRole("navigation").getByRole("link", { name: "Simulation lab" }).first().click();
  await expect(page.locator("#lab-case")).toHaveValue("pglib_case14_ieee");
});

test("Reset and a reload keep the set points that the workbench started with", async ({ page }) => {
  await page.goto("/engineer/grid");
  const inspector = page.locator(".inspector");
  await expect(inspector).toContainText("Losses13.4MW");
  await page.locator("#scale").fill("1.1");
  await expect(inspector).toContainText("was 13.4");
  await expect(page).toHaveURL(/set=.*g1v:1\.06.*load=1\.1/);
  await page.reload();
  await expect(inspector).toContainText("Modified: loads × 1.10");
  await page.getByRole("button", { name: "Reset" }).click();
  await expect(inspector).toContainText("Losses13.4MW");
  await expect(inspector).not.toContainText("Modified");
  await expect(inspector).toContainText("as in textbooks");
});

test("the 14-bus case has the set points of textbooks from the list too, and those of the library on request", async ({ page }) => {
  await page.goto("/engineer/grid?case=pglib_case5_pjm");
  const inspector = page.locator(".inspector");
  await expect(inspector.locator("strong").first()).toHaveText("PJM 5-bus system");
  await page.selectOption("#case", "pglib_case14_ieee");
  await expect(inspector).toContainText("Losses13.4MW");
  await page.getByText("About this network").click();
  await page.getByRole("link", { name: "open it with those" }).click();
  await expect(inspector).toContainText("Losses16.7MW");
});

test("the diagram of the home page starts from what the engine computes", async ({ page }) => {
  await page.goto("/");
  const readout = page.locator(".live-readout");
  const before = await readout.locator("dd").allTextContents();
  await page.getByLabel("System load").focus();
  await expect(readout).toContainText("iterations in");
  expect((await readout.locator("dd").allTextContents()).slice(0, 3)).toEqual(before.slice(0, 3));
});
