import type { ContinuationResult, NetworkDoc } from "./types";

/** A bus on the PV curve, with its place in the ranking of falling voltages. */
export interface CurveBus {
  id: number;
  /** Position in `buses[]` and in every `curve[].vm_pu`. */
  index: number;
  vmBase: number;
  vmNose: number;
  /** Voltage direction at the nose: -1 where the voltage falls fastest. */
  dvm: number;
}

/** Buses with a free voltage, the one that falls fastest at the nose first. */
export function rankBuses(r: ContinuationResult): CurveBus[] {
  return (r.buses ?? [])
    .map((b, index) => ({ id: b.id, index, vmBase: b.vm_base_pu, vmNose: b.vm_nose_pu, dvm: b.nose_dvm }))
    .filter((b) => b.dvm !== 0)
    .sort((a, b) => a.dvm - b.dvm);
}

/** Where on the curve a bus first leaves its voltage limits. */
export interface VoltageLimit {
  lambda: number;
  loadMw: number;
  bus: number;
  limit: "min" | "max";
}

/**
 * The first point of the PV curve at which a bus that was within its voltage
 * limits in the base case leaves them, interpolated linearly between curve
 * points; null if none does before the nose. Buses outside their limits from
 * the start are not counted (see `violatedAtBase`).
 */
export function firstVoltageViolation(net: NetworkDoc, r: ContinuationResult): VoltageLimit | null {
  const curve = r.curve ?? [];
  const limits = new Map(net.buses.map((b) => [b.id, b]));
  let first: VoltageLimit | null = null;
  (r.buses ?? []).forEach((b, i) => {
    if (b.kind === "isolated") return;
    const doc = limits.get(b.id);
    for (const [limit, value, sign] of [
      ["min", doc?.vm_min_pu, 1],
      ["max", doc?.vm_max_pu, -1],
    ] as const) {
      if (value == null) continue;
      // Distance inside the limit; negative means violated.
      const room = (k: number) => sign * (curve[k].vm_pu[i] - value);
      if (!curve.length || room(0) < -EPS) continue;
      const k = curve.findIndex((_, j) => room(j) < -EPS);
      if (k < 1) continue;
      const share = Math.min(1, Math.max(0, room(k - 1) / (room(k - 1) - room(k))));
      const between = (a: number, z: number) => a + share * (z - a);
      const lambda = between(curve[k - 1].lambda, curve[k].lambda);
      if (!first || lambda < first.lambda) first = { lambda, loadMw: between(curve[k - 1].load_mw, curve[k].load_mw), bus: b.id, limit };
    }
  });
  return first;
}

const EPS = 1e-9;

/** Number of buses outside their voltage limits in the base case. */
export function violatedAtBase(net: NetworkDoc, r: ContinuationResult): number {
  const limits = new Map(net.buses.map((b) => [b.id, b]));
  return (r.buses ?? []).filter((b) => {
    const doc = limits.get(b.id);
    return b.kind !== "isolated" && ((doc?.vm_min_pu != null && b.vm_base_pu < doc.vm_min_pu - EPS) || (doc?.vm_max_pu != null && b.vm_base_pu > doc.vm_max_pu + EPS));
  }).length;
}
