import type { BranchResult, BusResult, NetworkDoc, Outage, OutageRow, PowerFlowResult, ScreeningResult } from "./types";

/** Outage screening ("openflux.screening-result"): which outages to run, how to split and order them. */

export type OutageDepth = 1 | 2;

/** What an N-1 screening takes out in turn. */
export const ELEMENTS = { branches: "Lines and transformers", generators: "Generators", all: "Both" } as const;
export type Elements = keyof typeof ELEMENTS;

const inService = (list: { in_service?: boolean }[]) => list.flatMap((e, i) => (e.in_service !== false ? [i + 1] : []));

/** Every in-service branch, generator or both in turn (N-1), or every pair of branches (N-2), by 1-based position. */
export function outageList(net: Pick<NetworkDoc, "branches" | "generators">, depth: OutageDepth, elements: Elements = "branches"): Outage[] {
  const on = inService(net.branches);
  if (depth === 1) {
    return [...(elements === "generators" ? [] : on.map((k) => [k])), ...(elements === "branches" ? [] : inService(net.generators).map((k) => ({ generators: [k] })))];
  }
  return on.flatMap((a, i) => on.slice(i + 1).map((b) => [a, b]));
}

/** Number of pairs of branches. */
export function pairCount(net: Pick<NetworkDoc, "branches">): number {
  const n = inService(net.branches).length;
  return (n * (n - 1)) / 2;
}

/** Whether a screening of single outages takes a moment: about 0.5 s on a desktop computer, a few seconds on a phone. */
export const isQuick = (net: Pick<NetworkDoc, "buses">, outages: number) => net.buses.length * outages <= 300_000;

/**
 * How to run a screening in the browser. Every chunk solves the base case
 * again, and every worker loads the engine again, so small studies use one
 * worker and few chunks; `chunk` is small enough to show progress.
 */
export function plan(buses: number, outages: number, processors: number): { workers: number; chunk: number } {
  const work = buses * outages;
  const workers = work < 200_000 ? 1 : Math.max(1, Math.min(processors - 1, 8, Math.ceil(work / 200_000)));
  return { workers, chunk: Math.max(1, Math.min(Math.ceil(outages / (workers * 8)), Math.ceil(400_000 / buses))) };
}

/** New and worse violations together. */
export const violations = (r: OutageRow) => r.new_overloads + r.worse_overloads + r.new_voltage_violations;

export type Outcome = "no solution" | "new violations" | "load lost" | "too little generation" | "secure";

/** The most serious thing that happens in an outage. */
export function outcome(r: OutageRow): Outcome {
  if (r.status !== "converged") return "no solution";
  if (violations(r)) return "new violations";
  if (r.lost_load_mw !== 0) return "load lost";
  return r.missing_generation_mw ? "too little generation" : "secure";
}

/** Most severe first, in the same order as `openflux screen`. */
export function bySeverity(a: OutageRow, b: OutageRow): number {
  return (
    Number(b.status !== "converged") - Number(a.status !== "converged") ||
    violations(b) - violations(a) ||
    b.lost_load_mw + b.missing_generation_mw - (a.lost_load_mw + a.missing_generation_mw) ||
    (b.max_loading_percent ?? 0) - (a.max_loading_percent ?? 0)
  );
}

export function summarize(rows: OutageRow[]): NonNullable<ScreeningResult["summary"]> {
  const count = (f: (r: OutageRow) => boolean) => rows.filter(f).length;
  return {
    outages: rows.length,
    secure: count((r) => r.secure),
    with_new_violations: count((r) => violations(r) > 0),
    with_lost_load: count((r) => r.lost_load_mw !== 0),
    with_missing_generation: count((r) => r.missing_generation_mw !== 0),
    without_solution: count((r) => r.status !== "converged"),
  };
}

/** An overload of the base case counts as worse if it grows by more than this, as in the engine. */
const WORSE_LOADING = 5;
const VOLTAGE_MARGIN = 1e-9;

export interface Violations {
  overloads: { branch: BranchResult; before: number | null }[];
  voltages: { bus: BusResult; before: number | null; limit: number }[];
}

/** Which branches and buses the counts of new violations are, worst first: `after` is the power flow with the outage. */
export function newViolations(net: NetworkDoc, before: PowerFlowResult, after: PowerFlowResult, overloadPercent: number): Violations {
  const loading = new Map((before.branches ?? []).map((b) => [b.index, b.loading_percent ?? null]));
  const voltage = new Map((before.buses ?? []).map((b) => [b.id, b.vm_pu]));
  const overloads = (after.branches ?? [])
    .map((branch) => ({ branch, before: loading.get(branch.index) ?? null }))
    .filter(({ branch, before: was }) => (branch.loading_percent ?? 0) > overloadPercent && ((was ?? 0) <= overloadPercent || branch.loading_percent! > was! + WORSE_LOADING))
    .sort((a, b) => b.branch.loading_percent! - a.branch.loading_percent!);
  const limits = new Map(net.buses.map((b) => [b.id, [b.vm_min_pu ?? -Infinity, b.vm_max_pu ?? Infinity]]));
  /** The limit that this voltage breaks. */
  const broken = (id: number, vm: number) => {
    const [low, high] = limits.get(id)!;
    return vm < low - VOLTAGE_MARGIN ? low : vm > high + VOLTAGE_MARGIN ? high : null;
  };
  const voltages = (after.buses ?? [])
    .flatMap((bus) => {
      const limit = broken(bus.id, bus.vm_pu);
      const was = voltage.get(bus.id) ?? null;
      return limit === null || (was !== null && broken(bus.id, was) !== null) ? [] : [{ bus, before: was, limit }];
    })
    .sort((a, b) => Math.abs(b.bus.vm_pu - b.limit) - Math.abs(a.bus.vm_pu - a.limit));
  return { overloads, voltages };
}
