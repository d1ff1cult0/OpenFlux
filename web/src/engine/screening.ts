import type { NetworkDoc, OutageRow, ScreeningResult } from "./types";

/** Outage screening ("openflux.screening-result"): which outages to run, how to split and order them. */

export type OutageDepth = 1 | 2;

/** Every in-service branch (N-1) or pair of them (N-2), by 1-based position. */
export function outageList(net: Pick<NetworkDoc, "branches">, depth: OutageDepth): number[][] {
  const on = net.branches.flatMap((b, i) => (b.in_service !== false ? [i + 1] : []));
  if (depth === 1) return on.map((k) => [k]);
  return on.flatMap((a, i) => on.slice(i + 1).map((b) => [a, b]));
}

/** Number of outages `outageList` returns. */
export function outageCount(net: Pick<NetworkDoc, "branches">, depth: OutageDepth): number {
  const n = net.branches.filter((b) => b.in_service !== false).length;
  return depth === 1 ? n : (n * (n - 1)) / 2;
}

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

export const hasNewViolation = (r: OutageRow) => r.new_overloads + r.new_voltage_violations > 0;

export type Outcome = "no solution" | "new violations" | "load lost" | "secure";

/** The most serious thing that happens in an outage. */
export function outcome(r: OutageRow): Outcome {
  if (r.status !== "converged") return "no solution";
  if (hasNewViolation(r)) return "new violations";
  return r.lost_load_mw !== 0 ? "load lost" : "secure";
}

/** Most severe first, in the same order as `openflux screen`. */
export function bySeverity(a: OutageRow, b: OutageRow): number {
  return (
    Number(b.status !== "converged") - Number(a.status !== "converged") ||
    b.new_overloads + b.new_voltage_violations - (a.new_overloads + a.new_voltage_violations) ||
    b.lost_load_mw - a.lost_load_mw ||
    (b.max_loading_percent ?? 0) - (a.max_loading_percent ?? 0)
  );
}

export function summarize(rows: OutageRow[]): NonNullable<ScreeningResult["summary"]> {
  const count = (f: (r: OutageRow) => boolean) => rows.filter(f).length;
  return {
    outages: rows.length,
    secure: count((r) => r.secure),
    with_new_violations: count(hasNewViolation),
    with_lost_load: count((r) => r.lost_load_mw !== 0),
    without_solution: count((r) => r.status !== "converged"),
  };
}
