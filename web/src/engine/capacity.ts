import type { CapacityResult, CapacityRow, NetworkDoc } from "./types";
import { refQuery, type NetworkRef } from "./current";
import { branchNames } from "./names";

/** Connection capacity ("openflux.capacity-result"): how to run it in the browser and how to show it. */

/** About the time in seconds on one processor: every answer takes some ten power flows, and one or two per outage. */
export function effort(net: Pick<NetworkDoc, "buses" | "branches">, buses: number, secure: boolean): number {
  return 6e-6 * net.buses.length * buses * (10 + (secure ? 1.5 * net.branches.length : 0));
}

/** More than this, in seconds on one processor, belongs in the command line. */
export const MAX_EFFORT = 900;

/**
 * How to split the buses. With outages every part first solves all of them without an
 * addition, so parts must not be small; without, a part costs one power flow extra.
 */
export function plan(net: Pick<NetworkDoc, "buses" | "branches">, count: number, secure: boolean, processors: number): { workers: number; chunk: number } {
  const seconds = effort(net, count, secure);
  const workers = seconds < 0.3 ? 1 : Math.max(1, Math.min(processors - 1, 8, Math.ceil(seconds / 0.3)));
  return { workers, chunk: Math.max(secure ? 4 : 2, Math.ceil(count / (workers * 6))) };
}

/** Numbers of the buses that something can be connected to. */
export const connectable = (net: Pick<NetworkDoc, "buses">) => net.buses.filter((b) => b.kind !== "isolated").map((b) => b.id);

/** "loading of 4–5", or "voltage at bus 9, 0.940 pu". */
export function limitText(names: string[], { limit }: Pick<CapacityRow, "limit">): string {
  switch (limit?.kind) {
    case "loading":
      return `loading of ${names[limit.branch - 1]}`;
    case "voltage":
      return `voltage at bus ${limit.bus}, ${limit.vm_pu.toFixed(3)} pu`;
    case "generation":
      return "limits of the generators";
    case "no_solution":
      return "no solution";
    default:
      return "none";
  }
}

/** The branch whose outage sets the limit, from 1. */
export function outageOf(result: Pick<CapacityResult, "outages">, row: CapacityRow): number | null {
  return row.outage === null ? null : (result.outages?.[row.outage - 1]?.branches[0] ?? null);
}

/** One sentence about a bus. */
export function explain(net: NetworkDoc, result: CapacityResult, row: CapacityRow): string {
  const names = branchNames(net);
  const what = result.direction === "load" ? "load" : "generation";
  const mw = `${row.max_mw.toFixed(row.max_mw < 10 ? 2 : 1)} MW`;
  if (!row.limit) return `Bus ${row.bus} takes ${mw} of ${what}, the most that was tried, and nothing goes beyond its limits.`;
  const out = outageOf(result, row);
  const when = out === null ? "" : ` when ${names[out - 1]} is out of service`;
  const { limit } = row;
  const more =
    limit.kind === "loading"
      ? `overloads ${names[limit.branch - 1]}`
      : limit.kind === "voltage"
        ? `brings the voltage at bus ${limit.bus} to ${limit.vm_pu.toFixed(3)} pu, outside its range`
        : limit.kind === "generation"
          ? "takes the generators beyond their limits"
          : "leaves the power flow without a solution";
  return `Bus ${row.bus} takes ${mw} of ${what}. More ${more}${when}.`;
}

/**
 * Up to `count` classes of about equal size with round bounds, for a map. The numbers are the
 * lower bounds of all classes but the first.
 */
export function classes(values: number[], count = 5): number[] {
  const sorted = [...values].sort((a, b) => a - b);
  const round = (v: number) => (v === 0 ? 0 : Number(v.toPrecision(v < 1 ? 1 : 2)));
  const bounds = Array.from({ length: count - 1 }, (_, i) => round(sorted[Math.floor(((i + 1) * sorted.length) / count)] ?? 0));
  // A class must have members: a bound above the smallest value, and each above the last.
  return [...new Set(bounds)].filter((b) => b > sorted[0] && b <= sorted[sorted.length - 1]);
}

export const classOf = (bounds: number[], value: number) => bounds.filter((b) => value >= b).length;

/** The workbench with this much connected at the bus, and with the outage that sets the limit. */
export function workbenchLink(ref: NetworkRef, net: NetworkDoc, result: CapacityResult, row: CapacityRow): string {
  const scale = ref.loadScale ?? 1;
  // Generation is a negative load here, as in the study: it does not hold the voltage of its bus.
  const mw = ((result.direction === "load" ? 1 : -1) * row.max_mw) / scale;
  const changed: NetworkRef = {
    ...ref,
    add: [ref.add, `l${row.bus}`].filter(Boolean).join(","),
    set: [ref.set, `l${net.loads.length + 1}p:${Number(mw.toFixed(4))}`].filter(Boolean).join(","),
  };
  const out = outageOf(result, row);
  return `/engineer/grid?${refQuery(changed, "load")}${out === null ? "" : `&out=${out}`}`;
}
