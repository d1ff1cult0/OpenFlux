import { describe, expect, it } from "vitest";
import { firstVoltageViolation, rankBuses, violatedAtBase } from "./pvcurve";
import type { ContinuationResult, NetworkDoc } from "./types";

const net = {
  buses: [
    { id: 1, kind: "slack", base_kv: 110, vm_min_pu: 0.9, vm_max_pu: 1.1 },
    { id: 7, kind: "pq", base_kv: 110, vm_min_pu: 0.9, vm_max_pu: 1.1 },
    { id: 5, kind: "pq", base_kv: 110, vm_min_pu: 0.95, vm_max_pu: null },
    { id: 9, kind: "isolated", base_kv: 110, vm_min_pu: 0.9, vm_max_pu: 1.1 },
  ],
} as unknown as NetworkDoc;

const row = (id: number, kind: string, vm_base_pu: number, vm_nose_pu: number, nose_dvm: number) => ({ id, kind, vm_base_pu, vm_nose_pu, nose_dvm });
const result = {
  buses: [row(1, "slack", 1, 1, 0), row(7, "pq", 1, 0.6, -0.8), row(5, "pq", 0.94, 0.5, -1), row(9, "isolated", 0, 0, 0)],
  curve: [
    { lambda: 0, load_mw: 100, vm_pu: [1, 1, 0.94, 0] },
    { lambda: 1, load_mw: 200, vm_pu: [1, 0.8, 0.7, 0] },
    { lambda: 1.2, load_mw: 220, vm_pu: [1, 0.6, 0.5, 0] },
  ],
} as unknown as ContinuationResult;

describe("PV curve helpers", () => {
  it("ranks buses by how fast their voltage falls at the nose", () => {
    expect(rankBuses(result).map((b) => [b.id, b.index])).toEqual([[5, 2], [7, 1]]);
  });

  it("interpolates the first new voltage violation and skips base-case ones", () => {
    const v = firstVoltageViolation(net, result);
    expect(v).toMatchObject({ bus: 7, limit: "min" });
    expect(v!.lambda).toBeCloseTo(0.5, 12);
    expect(v!.loadMw).toBeCloseTo(150, 9);
    expect(violatedAtBase(net, result)).toBe(1);
  });

  it("reports no violation when every bus stays within its limits", () => {
    const wide = { buses: net.buses.map((b) => ({ ...b, vm_min_pu: null, vm_max_pu: null })) } as unknown as NetworkDoc;
    expect(firstVoltageViolation(wide, result)).toBeNull();
    expect(violatedAtBase(wide, result)).toBe(0);
  });

  it("copes with a failed result", () => {
    const failed = { status: "continuation_failed" } as unknown as ContinuationResult;
    expect(rankBuses(failed)).toEqual([]);
    expect(firstVoltageViolation(net, failed)).toBeNull();
  });
});
