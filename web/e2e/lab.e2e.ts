import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { expect, readJson, ROOT, test } from "./fixtures";

const CASE = "pglib_case14_ieee";
const CLI = path.join(ROOT, "target", "release", "openflux");

interface Row {
  branch: number;
  status: string;
  maxLoading: number | null;
  overloads: number;
  vmMin: number | null;
}

test("screens N-1 contingencies and exports the experiment", async ({ page }, info) => {
  await page.goto("/engineer/lab");
  await page.locator(`#lab-case option[value="${CASE}"]`).waitFor({ state: "attached" });
  await page.selectOption("#lab-case", CASE);
  await page.getByRole("button", { name: "Run experiment" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Experiment finished: 20 of 20 runs completed." })).toBeAttached();
  await expect(page.locator(".reading").filter({ hasText: "Contingencies" })).toContainText("20");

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
  const rows: Row[] = doc.results;
  expect(rows.map((r) => r.branch).sort((a, b) => a - b)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));

  // The native engine must find the same for every outage.
  const net = readJson(ROOT, "web/public/cases", `${CASE}.json`);
  for (const row of rows) {
    const outage = structuredClone(net);
    outage.branches[row.branch - 1].in_service = false;
    const input = info.outputPath(`outage-${row.branch}.json`);
    const output = info.outputPath(`result-${row.branch}.json`);
    fs.writeFileSync(input, JSON.stringify(outage));
    try {
      execFileSync(CLI, ["solve", input, "--format", "json", "--output", output], { stdio: "pipe" });
    } catch (e) {
      // Exit codes above 0 are expected for outages without a solution.
      if (!fs.existsSync(output)) throw e;
    }
    const native = readJson(output);
    expect(row.status, `branch ${row.branch}`).toBe(native.status);
    if (native.status !== "converged") continue;
    const loading = native.branches.map((b: { loading_percent?: number }) => b.loading_percent ?? 0);
    expect(row.maxLoading).toBeCloseTo(Math.max(...loading), 6);
    expect(row.overloads).toBe(loading.filter((l: number) => l > 100).length);
    expect(row.vmMin).toBeCloseTo(native.summary.vm_min_pu, 9);
  }
});
