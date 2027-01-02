import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { Page } from "playwright/test";
import { expect, readJson, ROOT, test } from "./fixtures";

const inspector = (page: Page) => page.getByRole("complementary", { name: "Inspector" });

async function open(page: Page, id: string) {
  // The 14-bus case has the set points of textbooks when it is chosen in the list, and those of the library by its address.
  const library = id === "pglib_case14_ieee";
  await page.goto(library ? `/engineer/grid?case=${id}` : "/engineer/grid");
  await page.locator(`#case option[value="${id}"]`).waitFor({ state: "attached" });
  if (!library) await page.selectOption("#case", id);
  // The name of the network that is shown, not of the one that is still on its way.
  const { cases } = readJson(ROOT, "web/public/cases/index.json") as { cases: { id: string; name: string; description?: string }[] };
  const { name, description } = cases.find((c) => c.id === id)!;
  await expect(inspector(page).locator("strong").first()).toHaveText(description ?? name);
  await expect(inspector(page).getByText("converged", { exact: true })).toBeVisible();
}

/** Voltage of a bus as the Buses tab shows it; a network with bus names has a column more. */
const voltage = (page: Page, bus: number, named = false) =>
  page.getByRole("tabpanel").getByRole("row").filter({ has: page.getByRole("button", { name: `Select bus ${bus}`, exact: true }) }).getByRole("cell").nth(named ? 3 : 2);

test("solves a case in the browser with the reference voltages", async ({ page }) => {
  const calls: string[] = [];
  page.on("request", (r) => r.url().includes("/api/") && calls.push(r.url()));
  await open(page, "pglib_case14_ieee");
  await expect(inspector(page)).toContainText("ms in your browser");
  await page.getByRole("tab", { name: "Buses" }).click();
  const { bus } = readJson(ROOT, "validation/references/pglib_case14_ieee.json").ac;
  expect(bus.id).toHaveLength(14);
  for (const [i, id] of bus.id.entries()) await expect(voltage(page, id)).toHaveText(bus.vm_pu[i].toFixed(4));
  expect(calls.filter((u) => /powerflow|engine/.test(u))).toEqual([]);
});

/** |V2| behind r + jx = 0.01 + j0.1 pu from a 1 pu source, load p + jq (closed form). */
function closedForm(p: number, q: number) {
  const [r, x] = [0.01, 0.1];
  const b = 2 * (p * r + q * x) - 1;
  return Math.sqrt((-b + Math.sqrt(b * b - 4 * (r * r + x * x) * (p * p + q * q))) / 2);
}

test("solves again after an edit, and reverts it", async ({ page }) => {
  await open(page, "of_2bus");
  await page.getByRole("tab", { name: "Buses" }).click();
  await expect(voltage(page, 2)).toHaveText(closedForm(0.5, 0.2).toFixed(4));

  await page.getByRole("button", { name: "Select bus 2", exact: true }).click();
  await page.getByRole("tab", { name: "Selection" }).click();
  const p = page.getByRole("spinbutton", { name: "P", exact: true });
  await expect(p).toHaveValue("50");
  await p.fill("120");
  await p.press("Enter");
  await expect(inspector(page)).toContainText("Modified: 1 edit(s)");
  await page.getByRole("tab", { name: "Buses" }).click();
  await expect(voltage(page, 2)).toHaveText(closedForm(1.2, 0.2).toFixed(4));

  // Far beyond the maximum loading there is no solution, and none may be shown.
  await page.getByRole("tab", { name: "Selection" }).click();
  await p.fill("5000");
  await p.press("Enter");
  await expect(inspector(page).getByRole("alert")).toBeVisible();
  await page.getByRole("tab", { name: "Buses" }).click();
  await expect(page.getByRole("button", { name: "Select bus 2", exact: true })).toHaveCount(0);

  await page.getByRole("button", { name: "Reset" }).click();
  await expect(voltage(page, 2)).toHaveText(closedForm(0.5, 0.2).toFixed(4));
  await expect(inspector(page)).not.toContainText("Modified");
});

test("a load can depend on the voltage, also in a copied link", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await open(page, "of_2bus");
  await page.getByRole("tab", { name: "Buses" }).click();
  await page.getByRole("button", { name: "Select bus 2", exact: true }).click();
  await page.getByRole("tab", { name: "Selection" }).click();
  await page.getByLabel("Model", { exact: true }).selectOption("Constant impedance");
  await page.getByRole("tab", { name: "Buses" }).click();
  // The voltage divider 1 / (1 + Z Y) with Z = 0.01 + j0.1 and Y = 0.5 - j0.2.
  const divider = (1 / Math.hypot(1 + 0.01 * 0.5 + 0.1 * 0.2, 0.1 * 0.5 - 0.01 * 0.2)).toFixed(4);
  expect(divider).not.toBe(closedForm(0.5, 0.2).toFixed(4));
  await expect(voltage(page, 2)).toHaveText(divider);

  await page.getByRole("button", { name: "Copy link" }).click();
  await expect(page.getByText(/Link copied/)).toBeVisible();
  const other = await context.newPage();
  await other.goto(await page.evaluate(() => navigator.clipboard.readText()));
  await other.getByRole("tab", { name: "Buses" }).click();
  await expect(voltage(other, 2)).toHaveText(divider);
  await other.close();

  // The parts of a mixed load.
  await page.getByRole("tab", { name: "Selection" }).click();
  await page.getByLabel("Model", { exact: true }).selectOption("Mixed (ZIP)");
  const impedance = page.getByRole("spinbutton", { name: "P: impedance", exact: true });
  await expect(impedance).toHaveValue("40");
  await expect(page.getByRole("spinbutton", { name: "Q: current", exact: true })).toHaveValue("30");
  await impedance.fill("100");
  await impedance.press("Enter");
  // Fitted models can have a negative part.
  await expect(inspector(page)).toContainText("P: power-30.0 %");
  await expect(inspector(page).getByText("converged", { exact: true })).toBeVisible();
});

test("a slow answer for the previous case does not replace the chosen one", async ({ page }) => {
  let release = () => {};
  const held = new Promise<void>((r) => (release = r));
  await page.route("**/cases/pglib_case14_ieee.json", async (route) => {
    await held;
    // The page may have cancelled the request by now.
    await route.continue().catch(() => {});
  });
  // The workbench starts with the 14-bus case; its answer is held back.
  await open(page, "of_2bus");
  const late = page.waitForEvent("requestfinished", { predicate: (r) => r.url().includes("case14"), timeout: 1500 }).catch(() => null);
  release();
  await late;
  await expect(inspector(page).locator("strong").first()).toHaveText(/^Two buses with a closed-form solution/);
  await page.getByRole("tab", { name: "Buses" }).click();
  await expect(page.getByRole("tabpanel")).toContainText("2 of 2 rows");
});

test("a network chosen while the last one is still on its way is the one that opens", async ({ page }) => {
  await page.goto("/engineer/grid?case=pglib_case14_ieee");
  const name = inspector(page).locator("strong").first();
  await expect(name).toHaveText("IEEE 14-bus system");
  // The address keeps it for the next visit after a moment.
  await expect.poll(() => page.evaluate(() => JSON.stringify(sessionStorage))).toContain("pglib_case14_ieee");
  await page.route(/engineer\/grid\?.*_rsc/, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    await route.continue().catch(() => {});
  });

  await open(page, "pglib_case118_ieee");
  await expect(page).toHaveURL(/case=pglib_case118_ieee/);
  await page.goto("/engineer/grid");
  await page.getByRole("button", { name: "New", exact: true }).click();
  await expect(page.getByRole("tabpanel")).toContainText("Bus 2");
  // Also after the time in which the last network would have come.
  await page.waitForTimeout(1500);
  await expect(page.getByRole("tabpanel")).toContainText("Bus 2");
  await expect(name).not.toContainText("118");
});

test("imports a PSS/E file and says what it approximates", async ({ page }) => {
  await page.goto("/engineer/grid");
  await page.getByLabel("Import a network file").setInputFiles(path.join(ROOT, "crates/openflux-io/tests/data/powermodels/three_winding_mag_test.raw"));
  await expect(page.locator("#case")).toHaveValue("upload:three_winding_mag_test.raw");
  await expect(inspector(page).getByText("converged", { exact: true })).toBeVisible();
  await page.getByText("What the import changed or left out (2 notes)").click();
  await expect(page.getByText(/three-winding transformers become three branches/)).toBeVisible();
  await page.getByRole("tab", { name: "Buses" }).click();
  await expect(voltage(page, 1001, true)).toHaveText("1.0965");
  // A case from the library has no notes.
  await page.selectOption("#case", "pglib_case14_ieee");
  await expect(page.getByText("What the import changed")).toHaveCount(0);
});

test("finds a solution for IEEE 300 by balancing its generation", async ({ page }) => {
  await page.goto("/engineer/grid?case=pglib_case300_ieee");
  await expect(inspector(page).getByText(/Newton-Raphson diverged/)).toBeVisible();
  await expect(inspector(page)).toContainText(/The generators are set to 1803[89] MW for a load of 23526 MW, .* it converges\./);
  await inspector(page).getByRole("button", { name: "Balance generation" }).click();
  await expect(inspector(page).getByText("converged", { exact: true })).toBeVisible();
  await expect(inspector(page)).toContainText("Modified: 1 edit(s)");
  await expect(inspector(page).getByText("The generators are set to")).toHaveCount(0);
  await page.getByRole("button", { name: "Reset" }).click();
  await expect(inspector(page).getByText(/Newton-Raphson diverged/)).toBeVisible();
});

test("says why a power flow has no solution", async ({ page }) => {
  await open(page, "pglib_case14_ieee");
  await page.getByLabel("Load in percent").fill("200");
  const why = inspector(page).getByRole("region", { name: "Why it does not converge" });
  await expect(why).toHaveCount(0);
  await page.goto("/engineer/grid?case=pglib_case14_ieee&set=l3p:7600");
  await expect(why).toContainText("The network cannot carry this load and generation.");
  await expect(why).toContainText("Suspicion. Load that stands out: 7600 MVA at bus 4.");
  await why.getByRole("button", { name: "Show bus 4" }).click();
  await expect(inspector(page)).toContainText("Bus 4");
  await page.getByRole("button", { name: "Reset" }).click();
  await expect(why).toHaveCount(0);
});

test("downloads all columns of the branch table as CSV", async ({ page }) => {
  await open(page, "pglib_case14_ieee");
  await page.getByRole("tab", { name: "Branches" }).click();
  const waiting = page.waitForEvent("download");
  await page.getByRole("button", { name: "CSV" }).click();
  const file = await waiting;
  expect(file.suggestedFilename()).toBe("pglib_opf_case14_ieee-branches.csv");
  const lines = (await readFile(await file.path(), "utf8")).trim().split("\r\n");
  expect(lines).toHaveLength(21);
  expect(lines[0]).toBe("index,from,to,in_service,p_from_mw,q_from_mvar,p_to_mw,q_to_mvar,p_loss_mw,q_loss_mvar,loading_percent");
});

test("exports the edited network as a MATPOWER case that imports again", async ({ page }) => {
  await open(page, "pglib_case14_ieee");
  await page.locator("#scale").fill("1.1");
  const menu = page.locator(".export-menu");
  await menu.locator("summary").click();
  await page.keyboard.press("Escape");
  await expect(menu.getByRole("button").first()).toBeHidden();
  await menu.locator("summary").click();
  const waiting = page.waitForEvent("download");
  await menu.getByRole("button", { name: "MATPOWER case" }).click();
  const file = await waiting;
  expect(file.suggestedFilename()).toBe("pglib_opf_case14_ieee.m");
  const text = await readFile(await file.path(), "utf8");
  expect(text).toMatch(/^function mpc = pglib_opf_case14_ieee\n/);
  expect(text).toContain("% Licence: CC-BY-4.0\n% Changed in OpenFlux: loads scaled to 110%\n");
  await page.getByLabel("Import a network file").setInputFiles({ name: "again.m", mimeType: "text/plain", buffer: Buffer.from(text) });
  // The case has 259 MW; the file holds the scaled 284.9 MW, so the slider is back at 100%.
  await expect(page.locator("#scale")).toHaveValue("1");
  await expect(page.locator(".inspector")).toContainText("Load285MW");
});

test("a link rebuilds the case with its edits, against the intact case as baseline", async ({ page }) => {
  await open(page, "pglib_case14_ieee");
  await page.getByRole("tab", { name: "Branches" }).click();
  await page.getByRole("button", { name: "Select branch 3 (2–3)" }).click();
  await page.getByRole("tab", { name: "Selection" }).click();
  await page.getByLabel("Branch 3 in service").uncheck();
  await page.locator("#scale").fill("1.1");
  await expect(inspector(page)).toContainText("Load285MW");
  await page.getByRole("tab", { name: "Buses" }).click();
  await expect(voltage(page, 14)).not.toHaveText("");
  const shown = await voltage(page, 14).textContent();
  await page.getByRole("button", { name: "Copy link" }).click();
  await expect(page).toHaveURL(/\/engineer\/grid\?case=pglib_case14_ieee&set=b3s:0&load=1\.1$/);

  await page.goto(page.url());
  await expect(inspector(page)).toContainText("Load285MW");
  await expect(page.getByLabel("Branch 3 in service")).not.toBeChecked();
  await expect(page.locator("#scale")).toHaveValue("1.1");
  await page.getByRole("tab", { name: "Buses" }).click();
  await expect(voltage(page, 14)).toHaveText(shown!);
  await page.getByRole("button", { name: "Reset" }).click();
  await expect(inspector(page)).toContainText("Load259MW");
});

test("a link says when its edits do not fit, and an import is not in the address", async ({ page }) => {
  await page.goto("/engineer/grid?case=pglib_case14_ieee&set=b3s:0,b99s:0");
  await expect(page.getByText("1 change(s) of this link do not fit this network")).toBeVisible();
  await page.getByLabel("Import a network file").setInputFiles(path.join(ROOT, "validation/cases/openflux/of_2bus.m"));
  await expect(page).toHaveURL(/\/engineer\/grid\?from=[a-z0-9]+$/);
});

test("the address names the case that was chosen", async ({ page }) => {
  await open(page, "pglib_case14_ieee");
  await page.locator("#case").selectOption("pglib_case39_epri");
  await expect(page.locator(".inspector")).toContainText("pglib_opf_case39_epri");
  await expect(page).toHaveURL(/\/engineer\/grid\?case=pglib_case39_epri$/);
});

test("a large network is solved before its diagram is arranged, in a worker", async ({ page }) => {
  const workers: string[] = [];
  page.on("worker", (w) => workers.push(w.url()));
  await open(page, "pglib_case1354_pegase");
  await expect(page.getByRole("application", { name: "Network diagram with 1354 buses" })).toBeVisible();
  // One for the engine, one for the layout.
  expect(new Set(workers).size).toBe(2);
  await page.getByRole("tab", { name: "Branches" }).click();
  await expect(page.getByText("1991 of 1991 rows, first 500 listed")).toBeVisible();
});

test("shows and finds buses by name", async ({ page }) => {
  await open(page, "pglib_case14_ieee");
  const net = readJson(ROOT, "web/public/cases/pglib_case14_ieee.json");
  Object.assign(net.buses[1], { name: "WEST 400" });
  Object.assign(net.buses[2], { name: "EAST 400" });
  await page.getByLabel("Import a network file").setInputFiles({ name: "named.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(net)) });
  // The tabs move for a moment while the network changes, and a click then lands beside them.
  await expect(page.locator("#case")).toHaveValue("upload:named.json");
  await expect(inspector(page).getByText("converged", { exact: true })).toBeVisible();
  await page.getByRole("tab", { name: "Buses" }).click();
  await page.getByRole("searchbox", { name: "Filter buses" }).fill("west");
  await expect(page.getByText("1 of 14 rows")).toBeVisible();
  await page.getByRole("tab", { name: "Branches" }).click();
  await page.getByRole("searchbox", { name: "Filter branches" }).fill("west 400 – east");
  await page.getByRole("button", { name: "Select branch 3 (2–3)" }).click();
  const waiting = page.waitForEvent("download");
  await page.getByRole("button", { name: "CSV" }).click();
  expect(await readFile(await (await waiting).path(), "utf8")).toContain(",WEST 400,EAST 400\r\n");
  await page.getByRole("tab", { name: "Selection" }).click();
  await expect(page.getByRole("tabpanel")).toContainText("WEST 400 – EAST 400");
});

test("fits the diagram again after zooming, and shows a bus chosen in the table", async ({ page }) => {
  await open(page, "pglib_case118_ieee");
  const canvas = page.locator("canvas");
  const drawing = () => canvas.evaluate((el) => (el as HTMLCanvasElement).toDataURL());
  await expect(page.getByText("converged", { exact: true })).toBeVisible();
  const fitted = await drawing();
  await canvas.hover({ position: { x: 30, y: 30 } });
  for (let i = 0; i < 8; i++) await page.mouse.wheel(0, -400);
  await expect.poll(drawing).not.toBe(fitted);

  // The corner that is now in view holds no buses: the diagram has to move.
  await page.getByRole("tab", { name: "Buses" }).click();
  await page.getByRole("button", { name: "Select bus 69", exact: true }).click();
  const box = (await canvas.boundingBox())!;
  await canvas.hover({ position: { x: box.width / 2, y: box.height / 2 } });
  await expect(page.getByText(/^Bus 69 · /)).toBeVisible();

  await page.getByRole("tab", { name: "Buses" }).click();
  await page.getByRole("button", { name: "fit", exact: true }).click();
  await canvas.hover({ position: { x: 5, y: 5 } });
  await canvas.click({ position: { x: 5, y: 5 } });
  await expect.poll(drawing).toBe(fitted);
});

test("the files of the engine are asked for by version, so that a cache cannot mix two builds", async ({ page }) => {
  const asked: string[] = [];
  page.on("request", (r) => r.url().includes("/engine/") && asked.push(r.url().split("/engine/")[1]));
  await page.goto("/engineer/grid?case=pglib_case14_ieee");
  await expect(page.locator(".inspector")).toContainText("converged");
  const version = asked[0].split("?v=")[1];
  expect(version).toMatch(/^[0-9a-f]{12}$/);
  expect(new Set(asked)).toEqual(new Set(["worker.js", "openflux_wasm.js", "openflux_wasm_bg.wasm"].map((f) => `${f}?v=${version}`)));
});

test("saves the diagram as a vector drawing with its source", async ({ page }) => {
  await open(page, "pglib_case14_ieee");
  await expect(page.getByText("converged", { exact: true })).toBeVisible();
  const waiting = page.waitForEvent("download");
  await page.locator(".export-menu summary").click();
  await page.getByRole("button", { name: "Diagram (.svg)" }).click();
  const file = await waiting;
  expect(file.suggestedFilename()).toBe("pglib_opf_case14_ieee-diagram.svg");
  const svg = await readFile(await file.path(), "utf8");
  // 20 branches, 14 buses and the legend.
  expect(svg.match(/<path/g)!.length).toBeGreaterThan(34);
  expect(svg).toContain("CC-BY-4.0");
  expect(svg).not.toMatch(/NaN|undefined/);
});

test("takes a line out of service from the diagram, and compares with before", async ({ page }) => {
  await open(page, "pglib_case14_ieee");
  await page.getByRole("tab", { name: "Branches" }).click();
  await page.getByRole("button", { name: "Select branch 1 (1–2)" }).click();
  // Beside the diagram, and above the table of branches.
  const buttons = page.getByRole("button", { name: "Take out of service" });
  await expect(buttons).toHaveCount(2);
  await buttons.first().click();
  await expect(page.getByText("Branch 1 (1–2) · out of service")).toBeVisible();
  await expect(inspector(page)).toContainText("Overloads1was 0");
  await page.getByRole("tab", { name: "Selection" }).click();
  const table = page.getByRole("table").filter({ hasText: "Largest changes" });
  await expect(table.getByRole("row", { name: "Loading 1–5" })).toContainText("60233");
  await expect(table.getByRole("row", { name: "Loading 1–2" })).toContainText("out");
  await table.getByRole("button", { name: "Loading 1–5" }).click();
  await expect(inspector(page)).toContainText("Branch 2 · line 1 → 5");
  await page.getByRole("button", { name: "Reset" }).click();
  await expect(table).toHaveCount(0);
});

test("writes the flows in the diagram, and leaves them out on request", async ({ page }) => {
  await open(page, "pglib_case14_ieee");
  const svg = async () => {
    const waiting = page.waitForEvent("download");
    await page.locator(".export-menu summary").click();
    await page.getByRole("button", { name: "Diagram (.svg)" }).click();
    return readFile(await (await waiting).path(), "utf8");
  };
  expect(await svg()).toMatch(/>77 MW 60%</);
  await page.getByLabel("Values").uncheck();
  expect(await svg()).not.toContain(" MW ");
});

test("solves the IEEE 14-bus case with the set points of textbooks", async ({ page }) => {
  await page.goto("/engineer/networks/pglib_case14_ieee");
  await expect(page.getByText("losses of 13.39 MW")).toBeVisible();
  await page.getByRole("link", { name: "with the original set points" }).click();
  await expect(inspector(page)).toContainText("Losses13.4MW");
  // The published solution, as in every table of this case.
  const published = [1.06, 1.045, 1.01, 1.018, 1.02, 1.07, 1.062, 1.09, 1.056, 1.051, 1.057, 1.055, 1.05, 1.036];
  await page.getByRole("tab", { name: "Buses" }).click();
  for (const [i, v] of published.entries()) expect(Math.abs(Number(await voltage(page, i + 1).textContent()) - v)).toBeLessThan(6e-4);

  await open(page, "pglib_case118_ieee");
  await page.getByRole("button", { name: "Use the original set points" }).click();
  await expect(inspector(page)).toContainText("Losses132.9MW");
});

test("builds a network from nothing, and shares it in a link", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const requests: string[] = [];
  page.on("request", (r) => requests.push(r.url() + (r.postData() ?? "")));
  await page.goto("/engineer/grid");
  await page.getByRole("button", { name: "New", exact: true }).click();
  const panel = page.getByRole("tabpanel");
  await expect(panel).toContainText("Bus 2");
  await expect(inspector(page).getByText("converged", { exact: true })).toBeVisible();

  // A third bus with 80 MW and a capacitor of 10 MVAr, in a ring of which one line has twice the reactance.
  await page.getByRole("button", { name: "Add connected bus" }).click();
  await expect(panel).toContainText("Bus 3");
  await panel.getByRole("textbox", { name: "Name" }).fill("Harbour");
  await panel.getByRole("button", { name: "Add load" }).click();
  await panel.getByRole("spinbutton", { name: "P", exact: true }).fill("80");
  await panel.getByRole("button", { name: "Add shunt" }).click();
  await expect(panel.getByRole("spinbutton", { name: "Reactive power at 1 pu" })).toHaveValue("10");
  await panel.getByRole("spinbutton", { name: "Line to bus" }).fill("1");
  await panel.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(panel).toContainText("line 3 → 1");
  await panel.getByRole("spinbutton", { name: "X", exact: true }).fill("0.2");
  await page.getByRole("tab", { name: "Buses" }).click();
  // From pandapower, for the same network.
  await expect(voltage(page, 2, true)).toHaveText("0.9788");
  await expect(voltage(page, 3, true)).toHaveText("0.9866");

  // A bus that is removed comes back with Undo, with everything at it.
  await page.getByRole("button", { name: "Select bus 3", exact: true }).click();
  await page.getByRole("tab", { name: "Selection" }).click();
  await panel.getByRole("button", { name: "Remove bus" }).click();
  await expect(page.getByRole("application", { name: "Network diagram with 2 buses and 1 branches" })).toBeVisible();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByRole("application", { name: "Network diagram with 3 buses and 3 branches" })).toBeVisible();

  await page.getByRole("button", { name: "Copy link" }).click();
  await expect(page.getByText("Link copied, with the network in it")).toBeVisible();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  expect(link).toContain("/engineer/grid#network=");
  const other = await context.newPage();
  await other.goto(link);
  await expect(other.getByRole("application", { name: "Network diagram with 3 buses and 3 branches" })).toBeVisible();
  await other.getByRole("tab", { name: "Buses" }).click();
  await expect(voltage(other, 3, true)).toHaveText("0.9866");
  await expect(other.getByRole("tabpanel")).toContainText("Harbour");
  expect(requests.filter((r) => r.includes("Harbour") || r.includes("network="))).toEqual([]);
  await other.close();

  // A damaged link says so and opens the usual network.
  await page.goto("/about");
  await page.goto("/engineer/grid#network=AAAA");
  await expect(inspector(page).getByText("converged", { exact: true })).toBeVisible();
  await expect(page.getByRole("alert").filter({ hasText: "The network in this link cannot be read" })).toBeVisible();
  // A good link after it, in the same tab.
  await page.goto(link);
  await expect(page.getByRole("application", { name: "Network diagram with 3 buses and 3 branches" })).toBeVisible();
  await expect(page.getByText("cannot be read")).toHaveCount(0);
});

test("the 3-bus exercise of the guide opens from its link, with the solution of the guide", async ({ page }) => {
  await page.goto("/learn/guides/three-bus-load-flow");
  const [text] = readFileSync(path.join(ROOT, "content/learn/guides/chapters/three-bus-load-flow.md"), "utf8").match(/\[1\.04 +1\.02 +(\d\.\d+)\s*\]/)!.slice(1);
  await page.getByRole("link", { name: "Open this 3-bus problem in the workbench" }).click();
  await expect(page.getByRole("application", { name: "Network diagram with 3 buses and 3 branches" })).toBeVisible();
  await page.getByRole("tab", { name: "Buses" }).click();
  await expect(voltage(page, 3)).toHaveText(Number(text).toFixed(4));
  // Back to the guide and forward again.
  await page.goBack();
  await expect(page.getByRole("heading", { name: "A 3-bus load flow problem, solved step by step" })).toBeVisible();
  await page.goForward();
  await expect(page.getByRole("application", { name: "Network diagram with 3 buses and 3 branches" })).toBeVisible();
});

test("buses can be moved, and a link keeps their places", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  /** Where the "Diagram (.svg)" export draws a bus, by the text of its number. */
  const place = async (p: Page, bus: number) => {
    await p.locator(".export-menu > summary").click();
    const [file] = await Promise.all([p.waitForEvent("download"), p.getByText("Diagram (.svg)").click()]);
    const svg = readFileSync(await file.path(), "utf8");
    const m = [...svg.matchAll(/<text[^>]*? x="([-\d.]+)" y="([-\d.]+)"[^>]*>([^<]*)<\/text>/g)].find((t) => t[3] === String(bus))!;
    return { x: Number(m[1]), y: Number(m[2]) };
  };
  const drag = async (p: Page, from: { x: number; y: number }, dx: number, dy: number) => {
    const box = (await p.locator(".canvas-area canvas").boundingBox())!;
    // The number is up and to the right of its bus.
    const [x, y] = [box.x + from.x - 11, box.y + from.y + 11];
    await p.mouse.move(x, y);
    await p.mouse.down();
    await p.mouse.move(x + dx / 2, y + dy / 2);
    await p.mouse.move(x + dx, y + dy);
    await p.mouse.up();
  };
  await page.goto("/engineer/grid?case=pglib_case14_ieee");
  await expect(inspector(page).getByText("converged", { exact: true })).toBeVisible();
  const [one, two] = [await place(page, 1), await place(page, 2)];
  await drag(page, one, 60, 40);
  await expect(inspector(page)).not.toContainText("Modified");
  const moved = await place(page, 1);
  expect(Math.abs(moved.x - one.x - 60)).toBeLessThan(1.5);
  expect(Math.abs(moved.y - one.y - 40)).toBeLessThan(1.5);
  expect(await place(page, 2)).toEqual(two);

  // The address has it, for a reload and for a link.
  await expect(page).toHaveURL(/case=pglib_case14_ieee.*#at=[-\d_]+$/);
  const between = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.atan2(b.y - a.y, b.x - a.x);
  const angle = between(moved, two);
  expect(Math.abs(angle - between(one, two))).toBeGreaterThan(0.1);
  await page.reload();
  await expect(inspector(page).getByText("converged", { exact: true })).toBeVisible();
  expect(between(await place(page, 1), await place(page, 2))).toBeCloseTo(angle, 1);
  await page.getByRole("button", { name: "Copy link" }).click();
  await expect(page.getByText("Link copied")).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain("#at=");

  // "arrange" gives the usual places back.
  await page.getByRole("button", { name: "arrange" }).click();
  await expect(page).toHaveURL(/case=pglib_case14_ieee$/);
  const again = await place(page, 1);
  expect(Math.hypot(again.x - one.x, again.y - one.y)).toBeLessThan(1);

  // A network of your own keeps them in the link and in the tab.
  await page.getByRole("button", { name: "New", exact: true }).click();
  await expect(page.getByRole("application", { name: "Network diagram with 2 buses" })).toBeVisible();
  await expect(inspector(page).getByText("converged", { exact: true })).toBeVisible();
  await drag(page, await place(page, 2), 150, -90);
  const own = between(await place(page, 1), await place(page, 2));
  await page.getByRole("button", { name: "Copy link" }).click();
  await expect(page.getByText("Link copied, with the network in it")).toBeVisible();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  const other = await context.newPage();
  await other.goto(link);
  await expect(inspector(other).getByText("converged", { exact: true })).toBeVisible();
  expect(between(await place(other, 1), await place(other, 2))).toBeCloseTo(own, 1);
  await expect(other).toHaveURL(/from=/);
  await other.reload();
  await expect(inspector(other).getByText("converged", { exact: true })).toBeVisible();
  expect(between(await place(other, 1), await place(other, 2))).toBeCloseTo(own, 1);
});

test("a network of your own is never sent to the server, also not when the browser cannot solve it", async ({ page }) => {
  const sent: string[] = [];
  await page.route("**/engine/worker.js*", (r) => r.fulfill({ contentType: "text/javascript", body: "throw new Error('no engine');" }));
  await page.route("**/api/engine/**", (r) => {
    sent.push(r.request().postDataJSON().network.name);
    return r.fulfill({ json: { status: "diverged", buses: [], branches: [] } });
  });
  await page.goto("/engineer/grid?case=pglib_case14_ieee");
  await expect.poll(() => sent.length).toBe(1);
  await page.getByRole("button", { name: "New", exact: true }).click();
  await expect(page.getByText("a network of your own is not sent to the server")).toBeVisible();
  await page.getByRole("button", { name: "Add connected bus" }).click();
  await expect(page.getByRole("application", { name: "Network diagram with 3 buses" })).toBeVisible();
  await page.waitForTimeout(500);
  expect(sent).toHaveLength(1);
});

test("the results come as tables for LaTeX", async ({ page }) => {
  await open(page, "pglib_case14_ieee");
  await page.locator(".export-menu > summary").click();
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByText("Results for LaTeX (.tex)").click()]);
  expect(file.suggestedFilename()).toMatch(/case14_ieee-results\.tex$/);
  const text = readFileSync(await file.path(), "utf8");
  const { bus } = readJson(ROOT, "validation/references/pglib_case14_ieee.json").ac;
  for (const [i, id] of bus.id.entries()) expect(text).toContain(`    ${id} & ${bus.vm_pu[i].toFixed(4)} & `);
  expect(text).toContain("AC power flow, solved with OpenFlux");
});

test("exports the solved voltages, and the limits that were changed", async ({ page }) => {
  await open(page, "of_2bus");
  await page.getByRole("tab", { name: "Buses" }).click();
  await page.getByRole("button", { name: "Select bus 1", exact: true }).click();
  await page.getByRole("tab", { name: "Selection" }).click();
  const limit = page.getByRole("spinbutton", { name: "Highest Q", exact: true });
  await limit.fill("33");
  await limit.press("Enter");
  await expect(inspector(page)).toContainText("Modified: 1 edit(s)");
  await expect(inspector(page).getByText("converged", { exact: true })).toBeVisible();
  await page.locator(".export-menu > summary").click();
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: /^PSS\/E file/ }).click()]);
  const text = await readFile(await file.path(), "utf8");
  const records = text.split("\n").map((line) => line.split(",").map((s) => s.trim()));
  expect(Number(records[4][7])).toBeCloseTo(closedForm(0.5, 0.2), 8);
  const generator = records[records.findIndex((r) => r[0].includes("BEGIN GENERATOR DATA") || r.join().includes("BEGIN GENERATOR DATA")) + 1];
  expect(Number(generator[4])).toBe(33);
});

test("a generator can have a fixed reactive power instead of holding its voltage", async ({ page }) => {
  const panel = page.getByRole("tabpanel");
  const voltages = async () => {
    await page.getByRole("tab", { name: "Buses" }).click();
    return Promise.all([4, 9, 14].map((bus) => voltage(page, bus).textContent()));
  };
  // The same as a negative load.
  await page.goto("/engineer/grid?case=pglib_case14_ieee&add=l9&set=l12p:-50,l12q:15");
  await expect(inspector(page).getByText("converged", { exact: true })).toBeVisible();
  // The case itself is solved first, as the baseline, and then the changes in the link.
  await expect.poll(async () => (await voltages())[1]).toBe("0.9800");
  const expected = await voltages();

  await page.goto("/engineer/grid?case=pglib_case14_ieee&add=g9");
  await expect(inspector(page).getByText("converged", { exact: true })).toBeVisible();
  await page.getByRole("tab", { name: "Buses" }).click();
  await page.getByRole("button", { name: "Select bus 9", exact: true }).click();
  await page.getByRole("tab", { name: "Selection" }).click();
  await panel.getByLabel("Voltage control").selectOption("pq");
  const q = panel.getByRole("spinbutton", { name: "Q setpoint" });
  await q.fill("-15");
  await q.blur();
  await expect(panel).toContainText("-15.00 MVAr");
  // Against the network without it: what the plant does to its bus.
  const [now, before] = [Number(expected[1]), 0.98486];
  const change = async () => Number(/ΔV vs baseline\s*([+-][\d.]+)/.exec((await panel.textContent())!)?.[1]);
  await expect.poll(change).toBeCloseTo(now - before, 3);
  await expect.poll(voltages).toEqual(expected);
  // The address has the setting.
  await expect(page).toHaveURL(/n9k:1/);
  await page.reload();
  await expect.poll(voltages).toEqual(expected);
});

test("on a phone the diagram is on the first screen, and the other controls behind a button", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/engineer/grid?case=pglib_case14_ieee");
  await expect(inspector(page).getByText("converged", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Type", exact: true })).toBeHidden();
  expect((await page.locator(".canvas-area").boundingBox())!.y).toBeLessThan(300);
  await page.getByRole("button", { name: "More controls" }).click();
  await page.getByRole("button", { name: "Type", exact: true }).click();
  await expect(page.getByRole("button", { name: "Type", exact: true })).toHaveAttribute("aria-pressed", "true");
});

test("the 33-bus feeder can be reconfigured from its page, with the losses of the literature", async ({ page }) => {
  await page.goto("/engineer/networks/case33bw");
  await expect(page.locator(".network-play")).toContainText("0.203 MW");
  await page.getByRole("link", { name: "Reconfigure it" }).click();
  await expect(page.locator(".reading", { hasText: "Losses" })).toContainText("0.140");
  await expect(page.locator(".reading", { hasText: "V min" })).toContainText("0.938");
});

test("the place of the results stays when the network changes, without the numbers of the last one", async ({ page }) => {
  await page.goto("/engineer/grid?case=pglib_case118_ieee");
  await expect(page.getByText("converged", { exact: true })).toBeVisible();
  // Every frame: which network, which load, and where the tabs are.
  await page.evaluate(() => {
    const seen: [string, string, number][] = ((window as unknown as { seen: unknown }).seen = []);
    const look = () => {
      const at = document.querySelector(".inspector")!;
      seen.push([at.querySelector("strong")!.textContent!, at.querySelector(".reading .v")!.textContent!, Math.round(at.querySelector("[role=tablist]")!.getBoundingClientRect().top)]);
      requestAnimationFrame(look);
    };
    look();
  });
  await page.selectOption("#case", "cigre_mv");
  await expect(page.locator(".inspector strong").first()).toContainText("CIGRE");
  await expect(page.getByText("converged", { exact: true })).toBeVisible();
  const seen = await page.evaluate(() => (window as unknown as { seen: [string, string, number][] }).seen);
  const first = seen[0];
  const last = seen.at(-1)!;
  const allowed = new Set([[first[0], first[1]], [last[0], "–MW"], [last[0], last[1]]].map(String));
  expect(seen.map(([name, load]) => String([name, load])).filter((s) => !allowed.has(s))).toEqual([]);
  // One step from the old place to the new one, and nothing in between.
  expect([...new Set(seen.map((s) => s[2]))].filter((y) => y !== first[2] && y !== last[2])).toEqual([]);
});
