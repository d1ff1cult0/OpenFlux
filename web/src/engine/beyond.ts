import type { NetworkDoc, PowerFlowResult } from "./types";

/** An output beyond a limit of the generator, in MW or MVAr. */
export interface Beyond {
  bus: number;
  output: number;
  limit: number;
}

/** Differences that rounding can explain. */
const MARGIN = 1e-4;

/**
 * The bus that took over as slack bus, because the generators at the slack bus of the network
 * reached a reactive limit and no longer hold its voltage; null if none did.
 */
export function movedSlack(net: NetworkDoc, result: PowerFlowResult): number | null {
  const own = new Set(net.buses.filter((b) => b.kind === "slack").map((b) => b.id));
  const moved = (result.generators ?? []).find((r) => r.in_service && !own.has(r.bus) && Math.abs(r.p_mw - (net.generators[r.index - 1]?.p_mw ?? 0)) > MARGIN);
  return moved?.bus ?? null;
}

/**
 * Generators whose calculated output is beyond their limits. Reactive power is only
 * limited if the power flow enforces it; active power only leaves the limits at the
 * slack bus, which covers whatever the set points leave over.
 */
export function beyondLimits(net: NetworkDoc, result: PowerFlowResult): { active: Beyond[]; reactive: Beyond[] } {
  const active: Beyond[] = [];
  const reactive: Beyond[] = [];
  for (const r of result.generators ?? []) {
    const g = net.generators[r.index - 1];
    if (!g || !r.in_service) continue;
    const check = (list: Beyond[], output: number, min: number | null | undefined, max: number | null | undefined) => {
      if (max != null && output > max + MARGIN) list.push({ bus: r.bus, output, limit: max });
      else if (min != null && output < min - MARGIN) list.push({ bus: r.bus, output, limit: min });
    };
    // A set point beyond the limits is in the case itself; only the slack bus moves away from it.
    if (Math.abs(r.p_mw - (g.p_mw ?? 0)) > MARGIN) check(active, r.p_mw, g.p_min_mw, g.p_max_mw);
    if (result.method !== "dc") check(reactive, r.q_mvar, g.q_min_mvar, g.q_max_mvar);
  }
  const worst = (a: Beyond, b: Beyond) => Math.abs(b.output - b.limit) - Math.abs(a.output - a.limit);
  return { active: active.sort(worst), reactive: reactive.sort(worst) };
}
