import { describe, expect, it } from "vitest";
import { bySeverity, outageCount, outageList, outcome, plan, summarize } from "./screening";
import type { NetworkDoc, OutageRow } from "./types";

const net = { branches: [{}, { in_service: false }, {}, { in_service: true }] } as unknown as NetworkDoc;
const row = (over: Partial<OutageRow>): OutageRow => ({
  branches: [1],
  status: "converged",
  iterations: 3,
  max_loading_percent: 80,
  max_loading_branch: 2,
  overloads: 0,
  new_overloads: 0,
  vm_min_pu: 0.98,
  vm_min_bus: 4,
  vm_max_pu: 1.02,
  vm_max_bus: 5,
  voltage_violations: 0,
  new_voltage_violations: 0,
  islands: 1,
  lost_buses: [],
  lost_load_mw: 0,
  secure: true,
  ...over,
});

describe("outageList", () => {
  it("lists in-service branches by 1-based position, alone or in pairs", () => {
    expect(outageList(net, 1)).toEqual([[1], [3], [4]]);
    expect(outageList(net, 2)).toEqual([[1, 3], [1, 4], [3, 4]]);
    for (const depth of [1, 2] as const) expect(outageCount(net, depth)).toBe(outageList(net, depth).length);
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
  const loaded = row({ max_loading_percent: 95 });
  it("ranks failures, then violations, then lost load, then loading", () => {
    expect([row({}), loaded, dark, violations, failed].sort(bySeverity)).toEqual([failed, violations, dark, loaded, row({})]);
  });
  it("names and counts the outcomes", () => {
    expect([failed, violations, dark, loaded].map(outcome)).toEqual(["no solution", "new violations", "load lost", "secure"]);
    expect(summarize([failed, violations, dark, loaded, row({})])).toEqual({
      outages: 5,
      secure: 2,
      with_new_violations: 1,
      with_lost_load: 1,
      without_solution: 1,
    });
  });
});
