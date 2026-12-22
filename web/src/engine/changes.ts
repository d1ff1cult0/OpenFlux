import type { PowerFlowResult } from "./types";

export interface Changes {
  /** Loadings in percent; null where the branch is out of service. */
  branches: { index: number; from: number; to: number; before: number | null; now: number | null }[];
  buses: { id: number; before: number; now: number }[];
  /** Before and now. */
  overloads: [number, number];
  losses: [number, number];
}

/** The branches and buses that changed most between two power flows of the same network. */
export function biggestChanges(before: PowerFlowResult, now: PowerFlowResult, count = 6): Changes {
  const old = new Map((before.branches ?? []).map((b) => [b.index, b]));
  const branches = (now.branches ?? [])
    .flatMap((b) => {
      const o = old.get(b.index);
      // Without a rating there is no loading to compare.
      if (!o || (o.in_service && o.loading_percent == null) || (b.in_service && b.loading_percent == null)) return [];
      return [{ index: b.index, from: b.from, to: b.to, before: o.in_service ? o.loading_percent : null, now: b.in_service ? b.loading_percent : null }];
    })
    .map((b) => ({ b, size: Math.abs((b.now ?? 0) - (b.before ?? 0)) }))
    .filter((x) => x.size >= 0.5)
    .sort((x, y) => y.size - x.size)
    .slice(0, count)
    .map((x) => x.b);
  const volts = new Map((before.buses ?? []).map((b) => [b.id, b.vm_pu]));
  const buses = (now.buses ?? [])
    .flatMap((b) => (volts.has(b.id) ? [{ id: b.id, before: volts.get(b.id)!, now: b.vm_pu }] : []))
    .filter((b) => Math.abs(b.now - b.before) >= 5e-4)
    .sort((x, y) => Math.abs(y.now - y.before) - Math.abs(x.now - x.before))
    .slice(0, Math.ceil(count / 2));
  const overloads = (r: PowerFlowResult) => (r.branches ?? []).filter((b) => (b.loading_percent ?? 0) > 100).length;
  return { branches, buses, overloads: [overloads(before), overloads(now)], losses: [before.summary?.branch_losses_mw ?? NaN, now.summary?.branch_losses_mw ?? NaN] };
}
