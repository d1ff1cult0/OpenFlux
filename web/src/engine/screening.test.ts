import { describe, expect, it } from "vitest";
import { bySeverity, isQuick, newViolations, outageList, pairCount, outcome, plan, summarize } from "./screening";
import type { NetworkDoc, OutageRow, PowerFlowResult } from "./types";

const net = { branches: [{}, { in_service: false }, {}, { in_service: true }], generators: [{ in_service: false }, {}] } as unknown as NetworkDoc;
const row = (over: Partial<OutageRow>): OutageRow => ({
  branches: [1],
  status: "converged",
  iterations: 3,
  max_loading_percent: 80,
  max_loading_branch: 2,
  overloads: 0,
  new_overloads: 0,
  worse_overloads: 0,
  affected_branches: [],
  vm_min_pu: 0.98,
  vm_min_bus: 4,
  vm_max_pu: 1.02,
  vm_max_bus: 5,
  voltage_violations: 0,
  new_voltage_violations: 0,
  islands: 1,
  lost_buses: [],
  lost_load_mw: 0,
  missing_generation_mw: 0,
  secure: true,
  ...over,
});

describe("outageList", () => {
  it("lists in-service branches by 1-based position, alone or in pairs", () => {
    expect(outageList(net, 1)).toEqual([[1], [3], [4]]);
    expect(outageList(net, 2)).toEqual([[1, 3], [1, 4], [3, 4]]);
    expect(pairCount(net)).toBe(3);
  });
  it("lists in-service generators, alone or after the branches", () => {
    expect(outageList(net, 1, "generators")).toEqual([{ generators: [2] }]);
    expect(outageList(net, 1, "all")).toEqual([[1], [3], [4], { generators: [2] }]);
  });
});

describe("plan", () => {
  it("uses one worker for small studies and leaves a processor free for large ones", () => {
    expect(plan(118, 186, 8).workers).toBe(1);
    expect(plan(2383, 2896, 6).workers).toBe(5);
    expect(plan(2383, 2896, 1).workers).toBe(1);
    expect(plan(2383, 2896, 64).workers).toBe(8);
  });
  it("never has an empty or oversized chunk", () => {
    for (const [buses, outages] of [[2, 1], [14, 190], [118, 17205], [2383, 2896], [1e6, 3], [14, 0]]) {
      const { chunk } = plan(buses, outages, 8);
      expect(chunk).toBeGreaterThanOrEqual(1);
      expect(chunk).toBeLessThanOrEqual(Math.max(1, outages));
    }
  });
});

describe("severity", () => {
  const failed = row({ status: "diverged", max_loading_percent: null, secure: false });
  const violations = row({ new_overloads: 1, new_voltage_violations: 1, secure: false });
  const dark = row({ lost_load_mw: 12, lost_buses: [7], secure: false });
  const short = row({ missing_generation_mw: 9, secure: false });
  const loaded = row({ max_loading_percent: 95 });
  it("ranks failures, then violations, then load without supply, then loading", () => {
    expect([row({}), loaded, short, dark, violations, failed].sort(bySeverity)).toEqual([failed, violations, dark, short, loaded, row({})]);
    expect(bySeverity(row({ worse_overloads: 1 }), row({}))).toBeLessThan(0);
  });
  it("names and counts the outcomes", () => {
    expect([failed, violations, dark, short, loaded].map(outcome)).toEqual(["no solution", "new violations", "load lost", "too little generation", "secure"]);
    expect(summarize([failed, violations, dark, short, loaded, row({})])).toEqual({
      outages: 6,
      secure: 2,
      with_new_violations: 1,
      with_lost_load: 1,
      with_missing_generation: 1,
      without_solution: 1,
    });
  });
});

describe("newViolations", () => {
  const limited = { buses: [1, 2, 3].map((id) => ({ id, vm_min_pu: 0.95, vm_max_pu: 1.05 })) } as unknown as NetworkDoc;
  const result = (loadings: (number | null)[], volts: number[]) =>
    ({ branches: loadings.map((loading_percent, i) => ({ index: i + 1, loading_percent })), buses: volts.map((vm_pu, i) => ({ id: i + 1, vm_pu })) }) as unknown as PowerFlowResult;
  const before = result([80, 110, 110, 90, null], [1, 0.94, 1]);
  const after = result([130, 114, 116, 105, null], [0.9, 0.93, 1.06]);

  it("leaves out what the base case has already, unless it is clearly worse", () => {
    const v = newViolations(limited, before, after, 100);
    expect(v.overloads.map((o) => [o.branch.index, o.before])).toEqual([[1, 80], [3, 110], [4, 90]]);
    expect(v.voltages.map((x) => [x.bus.id, x.limit])).toEqual([[1, 0.95], [3, 1.05]]);
  });
  it("uses the overload limit", () => {
    expect(newViolations(limited, before, after, 120).overloads.map((o) => o.branch.index)).toEqual([1]);
  });
});

describe("isQuick", () => {
  it("lets a small or medium network be screened unasked, and not a large one", () => {
    const of = (buses: number) => ({ buses: Array.from({ length: buses }, (_, i) => ({ id: i + 1 })) }) as unknown as NetworkDoc;
    expect(isQuick(of(300), 411)).toBe(true);
    expect(isQuick(of(1354), 1991)).toBe(false);
  });
});
