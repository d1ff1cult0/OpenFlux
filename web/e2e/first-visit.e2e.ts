import { expect, test } from "./fixtures";

/** What a first-time visitor runs into on the way to an answer. */

test("a link to the lab opens at the top of the page", async ({ page }) => {
  await page.goto("/");
  for (const name of ["Lose any two lines at once", "Does a solar park fit on a feeder?", "Screen N-1 and N-2 outages"]) {
    await page.getByRole("link", { name, exact: true }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Simulation lab" })).toBeInViewport();
    expect(await page.evaluate(() => scrollY), name).toBe(0);
    await page.goto("/");
  }
});

test("the room for generation can be calculated again with a low load, and says that ratings are missing", async ({ page }) => {
  await page.goto("/engineer/lab?case=case33bw&experiment=capacity&connect=generation&run=1");
  const least = page.locator(".reading").filter({ hasText: "Least room" });
  await expect(least).toContainText("3.1MW at bus 18");
  await expect(page.getByText("This network has no line ratings")).toBeVisible();
  await page.getByRole("link", { name: "Calculate this again at 25 % load" }).click();
  await expect(page).toHaveURL(/scale=0\.25/);
  await expect(least).toContainText(/2\.\dMW at bus 18/);
  await expect(page.getByText("With 25 % of the load.")).toBeVisible();
  await expect(page.locator(".reading").filter({ hasText: "No limit up to 3.7 MW" })).toBeVisible();
  await expect(page.getByRole("link", { name: /Calculate this again/ })).toHaveCount(0);

  await page.goto("/engineer/lab?case=cigre_mv&experiment=capacity&connect=generation&run=1");
  await expect(least).toContainText("MW at bus 7");
  await expect(page.getByText(/no line ratings|have no rating/)).toHaveCount(0);
});

test("a generator added to a small feeder suits it, and a bus chosen in the table leads to its values", async ({ page }) => {
  await page.goto("/engineer/grid?case=case33bw");
  await expect(page.getByText("converged", { exact: true })).toBeVisible();
  await page.getByRole("tab", { name: "Buses" }).click();
  await page.getByRole("button", { name: "Select bus 18", exact: true }).click();
  await page.locator(".canvas-note").getByRole("link", { name: "Details" }).click();
  await page.getByRole("button", { name: "Add generator" }).click();
  await expect(page.getByLabel("P setpoint")).toHaveValue("0.7");
  await expect(page.getByText("converged", { exact: true })).toBeVisible();
  await expect(page.locator(".canvas-note").getByRole("link", { name: "Details" })).toBeHidden();
});

test("a file that cannot be read says how to get one that can", async ({ page }) => {
  await page.goto("/engineer/grid?case=pglib_case14_ieee");
  await expect(page.getByText("converged", { exact: true })).toBeVisible();
  const input = page.getByLabel("Import a network file");
  await input.setInputFiles({ name: "net.xlsx", mimeType: "application/octet-stream", buffer: Buffer.from("PK") });
  await expect(page.getByText('pandapower.to_json(net, "net.json")')).toBeVisible();
  await input.setInputFiles({ name: "case.mat", mimeType: "application/octet-stream", buffer: Buffer.from("MATLAB") });
  await expect(page.getByText('savecase("case.m", mpc)')).toBeVisible();
  await input.setInputFiles({ name: "grid.sav", mimeType: "application/octet-stream", buffer: Buffer.from([0, 255, 1, 254]) });
  await expect(page.getByText("Save the case there as a RAW file")).toBeVisible();
});

test("an exercise in per unit is found from the workbench, and a load typed as such is explained", async ({ page }) => {
  await page.goto("/engineer/grid");
  await page.getByRole("link", { name: "Type in an exercise as a table" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Load flow, step by step" })).toBeVisible();
  await page.getByRole("link", { name: "Voltages, flows and losses" }).click();
  await expect(page.getByRole("heading", { name: "The answer" })).toBeInViewport();
  await page.getByLabel("Buses, in per unit").fill("1 slack 1.05\n2 load 2.566 1.102");
  await expect(page.getByText("A load is a PQ bus with a negative P and Q")).toBeVisible();
});

test("a search without a full match shows the nearest pages", async ({ page }) => {
  await page.goto("/about");
  await page.getByRole("button", { name: "Search" }).click();
  const dialog = page.getByRole("dialog", { name: "Search this site" });
  await dialog.getByRole("searchbox").fill("2 MW windmill on my feeder");
  await expect(dialog.getByRole("status")).toHaveText("No page has all these words. These have some of them:");
  await expect(dialog.getByRole("link").first()).toContainText("Simulation lab");
});

test("on a phone, a file that does not open says so in view", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/engineer/grid?case=pglib_case14_ieee");
  await expect(page.getByText("converged", { exact: true }).first()).toBeAttached();
  await page.getByLabel("Import a network file").setInputFiles({ name: "net.xlsx", mimeType: "application/octet-stream", buffer: Buffer.from("PK") });
  await expect(page.getByRole("alert").filter({ hasText: "pandapower.to_json" })).toBeInViewport({ ratio: 1 });
});
