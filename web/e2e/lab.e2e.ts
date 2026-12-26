import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { expect, readJson, ROOT, test } from "./fixtures";

const CASE = "pglib_case14_ieee";
const CLI = path.join(ROOT, "target", "release", "openflux");

interface Row {
  branches: number[];
  status: string;
  max_loading_percent: number | null;
  overloads: number;
  vm_min_pu: number | null;
  lost_buses: number[];
}

test("screens N-1 contingencies and exports the experiment", async ({ page }, info) => {
  await page.goto("/engineer/lab");
  await page.locator(`#lab-case option[value="${CASE}"]`).waitFor({ state: "attached" });
  await page.selectOption("#lab-case", CASE);
  await page.getByRole("button", { name: "Run experiment" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Experiment finished: 20 of 20 runs completed." })).toBeAttached();
  await expect(page.locator(".reading").filter({ hasText: "Outages" })).toContainText("20");

  const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Export", exact: true }).click()]);
  expect(file.suggestedFilename()).toBe(`openflux-n-1-${CASE}.json`);
  const doc = readJson(await file.path());
  expect(doc).toMatchObject({
    format: "openflux.experiment/v0",
    experiment: "n-1-branch-contingency-screening",
    case: { id: CASE },
    parameters: { method: "ac" },
  });
  expect(doc.case.license).toBeTruthy();
  expect(doc.network_hash).toBeTruthy();
  const rows: Row[] = doc.results.outages;
  expect(doc.results.summary.outages).toBe(20);
  expect(rows.map((r) => r.branches[0]).sort((a, b) => a - b)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));

  // The native engine must find the same for every outage.
  const net = readJson(ROOT, "web/public/cases", `${CASE}.json`);
  for (const row of rows) {
    const [branch] = row.branches;
    const outage = structuredClone(net);
    outage.branches[branch - 1].in_service = false;
    const input = info.outputPath(`outage-${branch}.json`);
    const output = info.outputPath(`result-${branch}.json`);
    fs.writeFileSync(input, JSON.stringify(outage));
    try {
      execFileSync(CLI, ["solve", input, "--format", "json", "--output", output], { stdio: "pipe" });
    } catch (e) {
      // Exit codes above 0 are expected for outages without a solution.
      if (!fs.existsSync(output)) throw e;
    }
    const native = readJson(output);
    if (native.status === "invalid_network") {
      // The outage cuts buses off; the screening solves the rest.
      expect(row.lost_buses.length, `branch ${branch}`).toBeGreaterThan(0);
      continue;
    }
    expect(row.status, `branch ${branch}`).toBe(native.status);
    if (native.status !== "converged") continue;
    const loading = native.branches.map((b: { loading_percent?: number }) => b.loading_percent ?? 0);
    // The screening starts from the base solution and the command from the case data, so
    // the two agree to the solver tolerance (1e-8 pu), not to the last digit.
    expect(row.max_loading_percent).toBeCloseTo(Math.max(...loading), 5);
    expect(row.overloads).toBe(loading.filter((l: number) => l > 100).length);
    expect(row.vm_min_pu).toBeCloseTo(native.summary.vm_min_pu, 7);
  }
});

test("a link opens and runs an experiment, and an outage opens in the workbench", async ({ page }) => {
  await page.goto(`/engineer/lab?case=${CASE}&experiment=n-2&method=ac&run=1`);
  await expect(page.getByRole("status").filter({ hasText: "Experiment finished: 190 of 190 runs completed." })).toBeAttached();
  await expect(page.getByRole("button", { name: "N-2" })).toHaveAttribute("aria-pressed", "true");

  await page.getByRole("button", { name: "Copy link" }).click();
  await expect(page).toHaveURL(new RegExp(`case=${CASE}&experiment=n-2&method=ac&run=1$`));

  await page.getByRole("searchbox", { name: "Filter" }).fill("7–8 + 7–9");
  await page.getByRole("button", { name: "Outage 7–8 + 7–9" }).click();
  await page.getByRole("link", { name: "Open in the workbench" }).click();
  await expect(page).toHaveURL(/\/engineer\/grid\?case=pglib_case14_ieee&out=14,15$/);
  await expect(page.getByText("Modified: 1 edit(s)")).toBeVisible();
});

test("screens an imported network", async ({ page }) => {
  await page.goto("/engineer/lab");
  await page.getByLabel("Import a network file").setInputFiles(path.join(ROOT, "validation/cases/pglib/pglib_opf_case30_as.m"));
  await expect(page.locator("#lab-case")).toHaveValue("upload:pglib_opf_case30_as.m");
  await expect(page.getByRole("button", { name: "Copy link" })).toBeDisabled();
  await page.getByRole("button", { name: "Run experiment" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Experiment finished: 41 of 41 runs completed." })).toBeAttached();
});

test("screens a case that only has a solution with balanced generation", async ({ page }) => {
  await page.goto("/engineer/lab?case=pglib_case39_epri&experiment=n-1&method=ac&run=1");
  await expect(page.getByRole("alert").filter({ hasText: "the base case has no solution" })).toBeVisible();
  await expect(page.getByText(/Experiment finished/)).toHaveCount(0);
  await page.getByRole("button", { name: "Balance generation and run" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Experiment finished: 46 of 46 runs completed." })).toBeAttached();
  await expect(page.getByRole("checkbox", { name: "Balance generation" })).toBeChecked();
  await page.getByRole("button", { name: "Copy link" }).click();
  await expect(page).toHaveURL(/case=pglib_case39_epri&experiment=n-1&method=ac&balance=1&run=1$/);
  await page.getByRole("button", { name: /^Outage / }).first().click();
  await page.getByRole("link", { name: "Open in the workbench" }).click();
  await expect(page).toHaveURL(/&balance=1$/);
  await expect(page.getByText("Modified: 2 edit(s)")).toBeVisible();
});

test("solves an imported load profile like the command, and opens a step in the workbench", async ({ page }, info) => {
  const lines = Array.from({ length: 300 }, (_, i) => `h${i};${(0.6 + 0.5 * Math.sin(i / 20) ** 2).toFixed(4).replace(".", ",")};${i % 40}`);
  const profile = info.outputPath("profile.csv");
  fs.writeFileSync(profile, `time;load;generation (MW)@2\n${lines.join("\n")}\n`);
  const native = info.outputPath("native.json");
  execFileSync(CLI, ["series", path.join(ROOT, "web/public/cases", `${CASE}.json`), profile, "--format", "json", "--output", native], { stdio: "pipe" });
  const expected = readJson(native);

  await page.goto(`/engineer/lab?case=${CASE}&experiment=load-profile`);
  await page.getByLabel("Import a load profile").setInputFiles(profile);
  await expect(page.getByLabel("Profile", { exact: true })).toHaveValue("file");
  await expect(page.getByRole("button", { name: "Copy link" })).toBeDisabled();
  await page.getByRole("button", { name: "Run experiment" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Experiment finished: 300 of 300 runs completed." })).toBeAttached();

  const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Export", exact: true }).click()]);
  const doc = readJson(await file.path());
  expect(doc.parameters).toMatchObject({ profile: "profile.csv", profile_status: "imported", solver_options: { generation_follows_load: true } });
  expect(doc.parameters.solver_options.profile_hash).toBe(expected.reproducibility.options.profile_hash);
  expect(doc.results.steps).toHaveLength(300);
  for (const [i, row] of doc.results.steps.entries()) {
    expect(row.time).toBe(expected.steps[i].time);
    for (const field of ["load_mw", "slack_mw", "max_loading_percent", "vm_min_pu"]) expect(row[field], `${field} of ${row.time}`).toBeCloseTo(expected.steps[i][field], 6);
  }
  for (const [i, row] of doc.results.branches.entries()) expect(row.max_loading_step).toBe(expected.branches[i].max_loading_step);

  await page.getByRole("searchbox", { name: "Filter steps" }).fill("h31");
  await page.getByRole("button", { name: "Step h31", exact: true }).click();
  await page.getByRole("button", { name: "Open this step in the workbench" }).click();
  await expect(page).toHaveURL(/\/engineer\/grid\?from=[a-z0-9]+$/);
  await expect(page.locator(".inspector")).toContainText("pglib_opf_case14_ieee, h31");
  await expect(page.locator(".reading").filter({ hasText: "Load" }).first()).toContainText(expected.steps[31].load_mw.toFixed(0));
});

test("a mistake in a load profile is named with its line", async ({ page }) => {
  await page.goto(`/engineer/lab?case=${CASE}&experiment=load-profile`);
  await page.getByLabel("Import a load profile").setInputFiles({ name: "p.csv", mimeType: "text/csv", buffer: Buffer.from("time,load\na,1\nb,-\n") });
  await page.getByRole("button", { name: "Run experiment" }).click();
  await expect(page.getByRole("alert").filter({ hasText: 'line 3: "load": "-" is no number' })).toBeVisible();
});

test("a link runs the measured load of a country and says where it comes from", async ({ page }) => {
  // A fixed response: the test must not depend on the upstream service.
  await page.route("**/api/v1/generation?country=be&start=2026-02-01&end=2026-02-28", (route) =>
    route.fulfill({
      json: {
        timestamps: ["2026-02-01T00:00:00Z", "2026-02-01T01:00:00Z", "2026-02-01T02:00:00Z"],
        series: [{ key: "Load", values: [6000, null, 12000] }],
        licence: { name: "CC BY 4.0", url: "https://creativecommons.org/licenses/by/4.0/", attribution: ["Energy-Charts.info (CC BY 4.0)"], changes: "None." },
        provenance: [{ retrieved_at: "2026-03-01T00:00:00Z" }],
      },
    }),
  );
  await page.goto(`/engineer/lab?case=${CASE}&experiment=load-profile&load=be&month=2026-02&run=1`);
  await expect(page.getByRole("status").filter({ hasText: "Experiment finished: 2 of 2 runs completed." })).toBeAttached();
  await expect(page.getByText("Energy-Charts.info (CC BY 4.0)")).toBeVisible();
  await expect(page.getByText("1 interval(s) without data left out.")).toBeVisible();
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Export", exact: true }).click()]);
  const doc = readJson(await file.path());
  expect(doc.parameters).toMatchObject({ profile: "load of Belgium, February 2026", profile_status: "measured", profile_source: { licence: "CC BY 4.0", missing_intervals: 1 } });
  expect(doc.results.steps.map((s: { load_mw: number }) => s.load_mw)).toEqual([129.5, 259]);
});

test("a link runs the example year", async ({ page }) => {
  await page.goto("/engineer/lab?case=pglib_case39_epri&experiment=load-profile&generation=follows&balance=1&run=1");
  await expect(page.getByRole("status").filter({ hasText: "Experiment finished: 8760 of 8760 runs completed." })).toBeAttached({ timeout: 30_000 });
  await expect(page.locator(".reading").filter({ hasText: "With overloads" })).toContainText("5,641");
  await page.getByRole("button", { name: "Copy link" }).click();
  await expect(page).toHaveURL(/experiment=load-profile&generation=follows&balance=1&run=1$/);
});

test("saves a chart as SVG and PNG", async ({ page }) => {
  await page.goto(`/engineer/lab?case=${CASE}&experiment=maximum-loading&direction=load_and_generation&run=1`);
  const save = page.getByRole("group", { name: /^Save figure: Voltage of the weakest buses/ });
  const [svg] = await Promise.all([page.waitForEvent("download"), save.getByRole("button", { name: "SVG" }).click()]);
  const text = fs.readFileSync(await svg.path(), "utf8");
  expect(text).toContain("total load (MW)");
  expect(text).toContain("Figure: OpenFlux, openflux.eu");
  const [png] = await Promise.all([page.waitForEvent("download"), save.getByRole("button", { name: "PNG" }).click()]);
  expect(fs.readFileSync(await png.path()).subarray(1, 4).toString()).toBe("PNG");
});

test("screens the network of the workbench as it is, and names what an outage violates", async ({ page }) => {
  await page.goto(`/engineer/grid?case=${CASE}&set=b3s:0&load=1.1`);
  await expect(page.locator(".inspector")).toContainText("Load285MW");
  await page.getByRole("button", { name: "Screen outages" }).click();
  await expect(page.locator("#lab-case option:checked")).toHaveText(/14.* \(changed\)$/);
  // Branch 3 is out already.
  await expect(page.locator(".reading").filter({ hasText: "Outages" })).toContainText("19");

  await page.getByRole("button", { name: "Outage 2–4", exact: true }).click();
  const list = page.getByRole("table").filter({ hasText: "New violations" }).filter({ hasText: "With the outage" });
  await expect(list.getByRole("row", { name: "Loading of 1–5" })).toContainText("126 %100 %");
  // As many as the row counts.
  const row = page.getByRole("row").filter({ has: page.getByRole("button", { name: "Outage 2–4", exact: true }) });
  const [overloads, voltages] = [await row.getByRole("cell").nth(4).textContent(), await row.getByRole("cell").nth(6).textContent()];
  await expect(list.locator("tbody tr")).toHaveCount(Number(overloads) + Number(voltages));

  await page.getByRole("status").getByRole("link", { name: "Open in the workbench" }).click();
  await expect(page).toHaveURL(/\/engineer\/grid\?case=pglib_case14_ieee&set=b3s:0&load=1\.1&out=4$/);
  await expect(page.getByLabel("Branch 4 in service")).not.toBeChecked();
  await expect(page.locator(".inspector")).toContainText("Load285MW");
});

test("a higher overload limit is in the link and leaves fewer violations", async ({ page }) => {
  await page.goto("/engineer/lab?case=pglib_case118_ieee&experiment=n-1&method=ac&run=1");
  const secure = page.locator(".reading").filter({ hasText: "Secure" }).locator(".v");
  await expect(page.getByRole("status").filter({ hasText: "Experiment finished" })).toBeAttached();
  await expect(secure).toHaveText("131");
  await page.getByLabel("Overload above").fill("120");
  await page.getByRole("button", { name: "Run experiment" }).click();
  await expect(secure).not.toHaveText("131");
  await expect.poll(async () => Number(await secure.textContent())).toBeGreaterThan(131);
  await page.getByRole("button", { name: "Copy link" }).click();
  await expect(page).toHaveURL(/overload=120/);
});

test("takes out generators, and shows such an outage with the output shared over the others", async ({ page }) => {
  await page.goto("/engineer/lab?case=pglib_case118_ieee&experiment=n-1&method=ac&elements=generators&balance=1&run=1");
  await expect(page.getByLabel("Take out")).toHaveValue("generators");
  await expect(page.locator(".reading").filter({ hasText: "Outages" }).locator(".v")).toHaveText("54");
  await expect(page.locator(".reading").filter({ hasText: "No solution" }).locator(".v")).toHaveText("0");

  // The slack bus is 69; the engine and the link must agree on what the others take over.
  await page.getByLabel("Filter").fill("at 69");
  const row = page.getByRole("row").filter({ has: page.getByRole("button", { name: "Outage Generator at 69", exact: true }) });
  await page.getByRole("button", { name: "Outage Generator at 69", exact: true }).click();
  await expect(page.getByText(/the other generators take over [\d.,]+ MW/)).toBeVisible();
  const lowest = (await row.getByRole("cell").nth(5).textContent())!;
  const [loading, branch] = (await row.getByRole("cell").nth(3).textContent())!.split(" % on ");
  await page.getByRole("button", { name: "Open in the workbench" }).click();
  await expect(page).toHaveURL(/case=pglib_case118_ieee&set=.*g\d+s:0.*&balance=1/);
  const inspector = page.locator(".inspector");
  await expect(inspector).toContainText(`${lowest}`);
  await expect(inspector).toContainText(branch!);
  await expect(inspector).toContainText(`${loading}`);
});

test("finds the connection capacity of every bus, and shows it in the workbench", async ({ page }, info) => {
  await page.goto(`/engineer/lab?case=${CASE}&experiment=capacity&connect=load&secure=1&run=1`);
  await expect(page.getByRole("status").filter({ hasText: "Experiment finished: 14 of 14 runs completed." })).toBeAttached();
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Export", exact: true }).click()]);
  const doc = readJson(await file.path());
  expect(doc).toMatchObject({ experiment: "connection-capacity", parameters: { direction: "load" } });

  // The same as the native engine.
  const output = info.outputPath("native.json");
  execFileSync(CLI, ["capacity", path.join(ROOT, "web/public/cases", `${CASE}.json`), "--load", "--n-1", "--format", "json", "--output", output]);
  const native = new Map(readJson(output).buses.map((b: { bus: number }) => [b.bus, b]));
  expect(doc.results.buses).toHaveLength(14);
  for (const b of doc.results.buses) {
    const n = native.get(b.bus) as typeof b;
    expect(Math.abs(b.max_mw - n.max_mw), `bus ${b.bus}`).toBeLessThanOrEqual(1e-6 + 2e-3 * n.max_mw);
    expect(b.limit.kind).toBe(n.limit.kind);
  }

  const mw: number = doc.results.buses.find((b: { bus: number }) => b.bus === 9).max_mw;
  await page.getByRole("button", { name: "Show bus 9" }).click();
  await expect(page.locator(".capacity-text")).toContainText(`Bus 9 takes ${mw.toFixed(2)} MW of load.`);
  await page.getByRole("link", { name: "See it in the workbench" }).click();
  await expect(page).toHaveURL(new RegExp(`add=l9&set=l12p:${Number(mw.toFixed(4))}&out=1`));
  // Bus 4 sets the limit, and is just above its lowest voltage of 0.94 there.
  await page.getByRole("tab", { name: "Buses" }).click();
  await expect(page.getByRole("row").filter({ has: page.getByRole("button", { name: /\b4$/ }) }).first()).toContainText(/0\.940/);
});

test("judges outages by rating B, in networks that have one", async ({ page }) => {
  await page.goto("/engineer/lab?case=pglib_case24_ieee_rts&experiment=n-1&run=1");
  const secure = page.locator(".reading").filter({ hasText: "Secure" }).locator(".v");
  await expect(secure).toHaveText("22");
  await page.getByLabel("Rating", { exact: true }).selectOption("b");
  await page.getByRole("button", { name: "Run experiment" }).click();
  await expect(secure).toHaveText("27");
  await page.getByRole("button", { name: "Copy link" }).click();
  await expect(page).toHaveURL(/rating=b/);
  await page.selectOption("#lab-case", CASE);
  await expect(page.getByLabel("Rating", { exact: true })).toHaveCount(0);
});

test("a network chosen while the last one is still on its way is the one that opens", async ({ page }) => {
  await page.goto(`/engineer/lab?case=${CASE}`);
  await expect.poll(() => page.evaluate(() => JSON.stringify(sessionStorage))).toContain(CASE);
  await page.route(/engineer\/lab\?.*_rsc/, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    await route.continue().catch(() => {});
  });
  // The first is the one that the list shows before anything is chosen.
  for (const [id, branches] of [["pglib_case118_ieee", 186], ["pglib_case30_ieee", 41]] as const) {
    await page.goto("/engineer/lab");
    await page.locator(`#lab-case option[value="${id}"]`).waitFor({ state: "attached" });
    await page.selectOption("#lab-case", id);
    await page.getByRole("button", { name: "Run experiment" }).click();
    await expect(page.locator(".reading").filter({ hasText: "Outages" })).toContainText(String(branches));
    await page.evaluate((last) => sessionStorage.setItem("openflux.current", JSON.stringify({ caseId: last })), CASE);
  }
});

test("the lab says that the engine is loading, and can be stopped", async ({ page }) => {
  let deliver = () => {};
  const held = new Promise<void>((done) => (deliver = done));
  await page.route(/openflux_wasm_bg\.wasm/, async (route) => {
    await held;
    await route.continue();
  });
  await page.goto("/engineer/lab?case=pglib_case14_ieee&experiment=n-1&method=ac&run=1");
  const loading = page.getByText("Loading the calculation engine…");
  await expect(loading).toBeVisible();
  await expect(page.getByRole("button", { name: "Run experiment" })).toHaveCount(0);
  await page.getByRole("button", { name: "Cancel" }).click();
  deliver();
  await expect(loading).toHaveCount(0);
  await expect(page.getByText("Press Run experiment to take out every line and transformer in turn: 20 power flows.")).toBeVisible();
  await page.getByRole("button", { name: "Run experiment" }).click();
  await expect(page.getByRole("row").filter({ hasText: "1–2" }).first()).toContainText("233");
});

test("a first visit starts with a finished study, and another network starts afresh", async ({ page }) => {
  await page.goto("/engineer/lab");
  await expect(page.getByRole("status").filter({ hasText: "Experiment finished: 186 of 186 runs completed." })).toBeAttached();
  await expect(page.getByLabel("Balance generation")).toBeChecked();
  await page.selectOption("#lab-case", CASE);
  await expect(page.getByLabel("Balance generation")).not.toBeChecked();
  await expect(page.getByText("Press Run experiment")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Outages" })).toHaveCount(0);
});

test("a plain link to the lab shows a finished study of the network that is open, if that is quick", async ({ page }) => {
  await page.goto("/engineer/grid?case=pglib_case30_ieee");
  await expect(page.getByText("converged", { exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem("openflux.current"))).toContain("case30");
  await page.goto("/engineer/lab");
  await expect(page.getByRole("status").filter({ hasText: "Experiment finished: 41 of 41 runs completed." })).toBeAttached();
  await expect(page).toHaveURL(/case=pglib_case30_ieee&.*run=1$/);
  // As it is: the numbers are those of the workbench.
  await expect(page.getByLabel("Balance generation")).not.toBeChecked();

  await page.evaluate(() => sessionStorage.setItem("openflux.current", JSON.stringify({ caseId: "pglib_case1354_pegase" })));
  await page.goto("/engineer/lab");
  await expect(page.getByText("Press Run experiment to take out every line and transformer in turn: 1,991 power flows.")).toBeVisible();
  await expect(page).not.toHaveURL(/run=/);
});

test("the figures of the lab do not move while the first study comes", async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as { shift: number };
    w.shift = 0;
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) w.shift += (e as unknown as { value: number }).value;
    }).observe({ type: "layout-shift", buffered: true });
  });
  await page.goto("/engineer/lab");
  await expect(page.getByRole("status").filter({ hasText: "Experiment finished: 186 of 186 runs completed." })).toBeAttached();
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => (window as unknown as { shift: number }).shift)).toBeLessThan(0.1);
});
