import { describe, expect, it } from "vitest";
import { bySeverity, exampleYear, finished, join, stepCount, summarize, type SeriesRun } from "./series";
import type { SeriesResult, SeriesStep } from "./types";

const step = (n: number, over: Partial<SeriesStep> = {}): SeriesStep => ({
  step: n,
  time: `h${n}`,
  status: "converged",
  iterations: 3,
  load_mw: 100 * n,
  generation_mw: 100 * n + 2,
  slack_mw: 2,
  branch_losses_mw: 2,
  max_loading_percent: 50,
  max_loading_branch: 1,
  overloads: 0,
  vm_min_pu: 0.98,
  vm_min_bus: 1,
  vm_max_pu: 1.02,
  vm_max_bus: 2,
  voltage_violations: 0,
  ...over,
});
const part = (steps: SeriesStep[], loading: [number | null, number | null, number], vm: [number | null, number | null, number]): SeriesResult => ({
  format: "openflux.series-result",
  version: 0,
  status: "completed",
  steps,
  branches: [{ index: 1, from: 1, to: 2, max_loading_percent: loading[0], max_loading_step: loading[1], steps_overloaded: loading[2] }],
  buses: [{ id: 1, vm_min_pu: vm[0], vm_min_step: vm[1], vm_max_pu: vm[0], vm_max_step: vm[1], steps_outside_limits: vm[2] }],
});

describe("a run in parts", () => {
  const parts = [part([step(1), step(2)], [90, 2, 0], [0.97, 1, 0]), part([step(3)], [110, 3, 1], [0.95, 3, 2]), part([step(4), step(5)], [110, 4, 2], [null, null, 0]), part([step(6)], [null, null, 0], [0.95, 6, 1])];
  it("is the same in any order", () => {
    const run = (order: number[]) => finished(order.reduce<SeriesRun | null>((r, i) => join(r, parts[i]), null)!);
    const a = run([0, 1, 2, 3]);
    expect(run([3, 2, 1, 0])).toEqual(a);
    expect(run([2, 0, 3, 1])).toEqual(a);
    expect(a.steps.map((s) => s.step)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(a.branches[0]).toMatchObject({ max_loading_percent: 110, max_loading_step: 3, steps_overloaded: 3 });
    expect(a.buses[0]).toEqual({ id: 1, vm_min_pu: 0.95, vm_min_step: 3, vm_max_pu: 0.97, vm_max_step: 1, steps_outside_limits: 3 });
  });
});

describe("steps", () => {
  const failed = step(2, { status: "diverged", max_loading_percent: null, voltage_violations: null, branch_losses_mw: null });
  const rows = [step(1), failed, step(3, { overloads: 1, voltage_violations: 1 }), step(4, { overloads: 1, max_loading_percent: 130 }), step(5, { max_loading_percent: 90 })];
  it("are ordered by severity", () => {
    expect([...rows].sort(bySeverity).map((r) => r.step)).toEqual([2, 3, 4, 5, 1]);
  });
  it("are counted, with losses over the solved ones", () => {
    expect(summarize(rows)).toEqual({
      steps: 5, within_limits: 2, with_overloads: 2, with_voltage_violations: 1, without_solution: 1, load_min_mw: 100, load_max_mw: 500, losses_percent_of_load: 800 / 1300,
    });
  });
});

describe("the example year", () => {
  it("has 8,760 hours of a leap-free year with a peak of 1", () => {
    const { csv } = exampleYear();
    expect(stepCount(csv)).toBe(8760);
    const rows = csv.trim().split("\n").slice(1).map((l) => l.split(","));
    expect(rows[0][0]).toBe("2030-01-01 00:00");
    expect(rows.at(-1)![0]).toBe("2030-12-31 23:00");
    const factors = rows.map((r) => Number(r[1]));
    expect(Math.max(...factors)).toBe(1);
    expect(Math.min(...factors)).toBeGreaterThan(0.3);
  });
  it("counts lines like the engine", () => {
    expect(stepCount("load\r\n1\r\n\r\n2")).toBe(2);
    expect(stepCount("")).toBe(0);
  });
});
