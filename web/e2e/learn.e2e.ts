import { expect, test } from "./fixtures";

test("the PV curve follows the sliders and has no solution beyond the nose", async ({ page }) => {
  await page.goto("/learn/power-flow-fundamentals/security");
  const figure = page.locator("figure.interactive");
  await expect(figure).toContainText("0.949 pu (low solution 0.316 pu)");
  await expect(figure).toContainText("5.00 pu at 0.707 pu");
  // The figure is there before its script: a slider moved in between is not heard.
  await expect(async () => {
    await figure.getByRole("slider", { name: "Reactance x" }).fill("0.1");
    await figure.getByRole("slider", { name: "Reactance x" }).fill("0.2");
    await expect(figure).toContainText("no solution", { timeout: 500 });
  }).toPass({ timeout: 15_000 });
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

test("the load-flow fractal shows where a start ends, zooms, and has a link to a spot", async ({ page, context }) => {
  await page.goto("/learn/guides/load-flow-fractal");
  const map = page.locator("figure.interactive");
  await expect(map.getByText("0.885 pu at -12.7° in 4 iterations, the high solution")).toBeVisible();
  // As above: a slider moved before the script is there is not heard.
  await expect(async () => {
    await map.getByRole("slider", { name: "Start angle" }).fill("-55");
    await map.getByRole("slider", { name: "Start angle" }).fill("-60");
    await expect(map.getByText("-60°", { exact: true })).toBeVisible({ timeout: 500 });
  }).toPass({ timeout: 15_000 });
  await map.getByRole("slider", { name: "Start magnitude" }).fill("0.4");
  await expect(map.getByText("0.237 pu at -54.9° in 5 iterations, the low solution")).toBeVisible();

  // The colour under the start agrees: more red than green for the low solution.
  const colour = () =>
    map.locator("canvas").evaluate((c: HTMLCanvasElement) => [...c.getContext("2d")!.getImageData(c.width / 3, c.height * 0.75, 1, 1).data]);
  const [red, green] = await colour();
  expect(red).toBeGreaterThan(green);

  const area = map.locator(".newton-map-hit");
  const { width, height } = (await area.boundingBox())!;
  await area.click({ position: { x: width / 2, y: height * 0.375 } });
  await expect(map.getByText(/in 4 iterations, the high solution/)).toBeVisible();
  await map.getByRole("button", { name: "Zoom in on the start" }).click();
  await expect(map.getByRole("img", { name: /angle from -4[45] to 4[45] degrees/ })).toBeVisible();
  await map.getByRole("button", { name: "Whole map" }).click();
  await map.getByRole("slider", { name: "Load P" }).fill("3");
  await expect(map.getByText("no convergence")).toBeVisible();

  // A double click zooms in on that point, and a link keeps the spot.
  await map.getByRole("slider", { name: "Load P" }).fill("1");
  await area.dblclick({ position: { x: width * 0.75, y: height * 0.5 } });
  const spot = map.getByRole("img", { name: /angle from 4[45] to 13[45] degrees/ });
  await expect(spot).toBeVisible();
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await map.getByRole("button", { name: "Copy link" }).click();
  await expect(map.getByText("Link copied")).toBeVisible();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  const picture = page.waitForEvent("download");
  await map.getByRole("button", { name: "Save picture" }).click();
  expect((await picture).suggestedFilename()).toBe("load-flow-fractal.png");
  await map.getByRole("button", { name: "Zoom out" }).click();
  await expect(spot).toBeHidden();
  await page.goto("/learn/guides");
  await page.goto(link);
  await expect(spot).toBeVisible();
});

test("mixes wind and solar on one connection", async ({ page }) => {
  await page.goto("/learn/guides/flexible-connection");
  const figure = page.locator("figure.interactive");
  // As in the text of the guide: 30 MW of wind alone loses 1.1 %.
  await figure.getByRole("slider", { name: "Solar plant" }).fill("0");
  await expect(figure).toContainText("75.9 of 76.7 GWh");
  await expect(figure).toContainText("1.1 %");
  const week = figure.getByRole("img", { name: /^The week of/ });
  await expect(week).toHaveAccessibleName(/Production is curtailed in \d+ hours/);
  await figure.getByRole("slider", { name: "Wind farm" }).fill("15");
  await expect(figure).toContainText("0.0 %");
  await expect(week).toHaveAccessibleName(/Nothing is curtailed/);
  await figure.getByRole("slider", { name: /^Week of/ }).fill("2");
  await expect(week).toHaveAccessibleName(/^The week of 8 Jan to 14 Jan/);
});

test("a lesson prints without the navigation", async ({ page }) => {
  await page.goto("/learn/power-flow-fundamentals/formulas");
  await expect(page.locator(".topbar")).toBeVisible();
  await page.emulateMedia({ media: "print" });
  await expect(page.getByRole("heading", { name: "Formula sheet" })).toBeVisible();
  for (const part of [".topbar", ".subnav", ".reader-toc-side", ".lesson-pager", ".site-footer"]) await expect(page.locator(part)).toBeHidden();
  await expect(page.locator(".lesson-licence")).toBeVisible();
});

test("a guide is found by the words in its title and summary", async ({ page }) => {
  await page.goto("/learn/guides");
  const list = page.locator(".collection li");
  const all = await list.count();
  await expect(async () => {
    await page.getByLabel("Find a guide").fill("gauss seidel");
    expect(await list.count()).toBeLessThan(5);
  }).toPass({ timeout: 15_000 });
  await expect(page.getByRole("link", { name: "Gauss-Seidel load flow in Python" })).toBeVisible();
  await page.getByLabel("Find a guide").fill("no such words");
  await expect(page.getByRole("status").filter({ hasText: "No guide has these words" })).toBeVisible();
  await page.getByLabel("Find a guide").fill("");
  await expect(list).toHaveCount(all);
});

test("the list of guides has links to its parts", async ({ page }) => {
  await page.goto("/learn/guides");
  await page.getByRole("navigation", { name: "Parts" }).getByRole("link", { name: /^Prices and markets/ }).click();
  await expect(page.getByRole("heading", { name: "Prices and markets" })).toBeInViewport();
});
