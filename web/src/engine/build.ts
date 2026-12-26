/**
 * Building a network in the Grid workbench: elements to add and remove. The functions
 * change the document that they get.
 */

import { addGenerator, addLoad } from "./gridLink";
import type { Layout } from "./layout";
import type { BranchDoc, NetworkDoc, PowerFlowResult } from "./types";

/** Two buses with a line: the smallest network that has something to solve. */
export function newNetwork(): NetworkDoc {
  const n: NetworkDoc = {
    format: "openflux.network",
    version: 0,
    name: "My network",
    base_mva: 100,
    buses: [{ id: 1, kind: "slack", base_kv: 110, vm_pu: 1, va_deg: 0, vm_min_pu: 0.9, vm_max_pu: 1.1 }],
    branches: [],
    generators: [],
    loads: [],
    shunts: [],
  };
  addGenerator(n, 1);
  Object.assign(n.generators[0], { p_mw: 0, q_min_mvar: null, q_max_mvar: null });
  addLoad(n, addBus(n, 1));
  Object.assign(n.loads[0], { p_mw: 50, q_mvar: 20 });
  return n;
}

/** Adds a bus with a line from `next`, on the same voltage level, and returns its number. */
export function addBus(n: NetworkDoc, next: number): number {
  const near = n.buses.find((b) => b.id === next)!;
  const id = n.buses.reduce((most, b) => Math.max(most, b.id), 0) + 1;
  n.buses.push({ id, kind: "pq", base_kv: near.base_kv, vm_pu: 1, va_deg: near.va_deg ?? 0, vm_min_pu: near.vm_min_pu ?? null, vm_max_pu: near.vm_max_pu ?? null });
  addBranch(n, next, id);
  return id;
}

/** Adds a line, or a transformer between two voltage levels, with values to change. */
export function addBranch(n: NetworkDoc, from: number, to: number): void {
  const kv = (id: number) => n.buses.find((b) => b.id === id)?.base_kv;
  const transformer = kv(from) !== kv(to);
  n.branches.push({ from, to, kind: transformer ? "transformer" : "line", r_pu: transformer ? 0 : 0.01, x_pu: 0.1, b_pu: 0, tap_ratio: 1, phase_shift_deg: 0, rate_a_mva: null, in_service: true });
}

/** Whether a branch still has the values that `addBranch` gave it. */
export const isExample = (b: BranchDoc) => b.x_pu === 0.1 && b.r_pu === (b.kind === "transformer" ? 0 : 0.01) && !b.b_pu && b.rate_a_mva == null;

export function addShunt(n: NetworkDoc, bus: number): void {
  n.shunts.push({ bus, g_mw: 0, b_mvar: 10, in_service: true });
}

/** Removes a generator; a bus that is left without one no longer holds its voltage. */
export function removeGenerator(n: NetworkDoc, index: number): void {
  const [{ bus }] = n.generators.splice(index, 1);
  const at = n.buses.find((b) => b.id === bus);
  if (at?.kind === "pv" && !n.generators.some((g) => g.bus === bus)) at.kind = "pq";
}

/** Removes a bus and everything at it. */
export function removeBus(n: NetworkDoc, id: number): void {
  n.buses = n.buses.filter((b) => b.id !== id);
  n.branches = n.branches.filter((b) => b.from !== id && b.to !== id);
  n.generators = n.generators.filter((g) => g.bus !== id);
  n.loads = n.loads.filter((l) => l.bus !== id);
  n.shunts = n.shunts.filter((s) => s.bus !== id);
}

/** Lets the generator at `id` cover what the others leave, instead of the one that did. */
export function makeSlack(n: NetworkDoc, id: number): void {
  for (const b of n.buses) {
    if (b.id === id) b.kind = "slack";
    else if (b.kind === "slack") b.kind = n.generators.some((g) => g.bus === b.id) ? "pv" : "pq";
  }
}

/** Whether a result has the elements of this network, so that positions mean the same in both. */
export function fits(result: PowerFlowResult, n: NetworkDoc): boolean {
  const { generators } = result;
  return comparable(result, n) && (!generators || (generators.length === n.generators.length && generators.every((g, i) => g.bus === n.generators[i].bus)));
}

/** Whether voltages and flows of a result can be compared with those of this network; its generators may be others. */
export function comparable(result: PowerFlowResult, n: NetworkDoc): boolean {
  const { buses, branches } = result;
  return (
    (!buses || (buses.length === n.buses.length && buses.every((b, i) => b.id === n.buses[i].id))) &&
    (!branches || (branches.length === n.branches.length && branches.every((b, i) => b.from === n.branches[i].from && b.to === n.branches[i].to)))
  );
}

/** Distance between a new bus and its neighbour, as in the layout of a whole network. */
const STEP = 22;

/** `layout` with a place for buses that it does not have: near a neighbour, away from the others. */
export function placeNew(layout: Layout, n: NetworkDoc): Layout {
  let missing = n.buses.filter((b) => !layout.has(b.id));
  if (!missing.length || !layout.size) return layout;
  const out: Layout = new Map(layout);
  while (missing.length) {
    const later: typeof missing = [];
    for (const { id } of missing) {
      const near = n.branches.flatMap((b) => (b.from === id ? [b.to] : b.to === id ? [b.from] : [])).find((other) => out.has(other));
      if (near === undefined) {
        later.push(missing.find((b) => b.id === id)!);
        continue;
      }
      const at = out.get(near)!;
      const taken = [...out.values()];
      let best = at;
      let room = -1;
      for (let k = 0; k < 16; k++) {
        const p = { x: at.x + STEP * Math.cos((k * Math.PI) / 8), y: at.y + STEP * Math.sin((k * Math.PI) / 8) };
        const free = Math.min(...taken.map((q) => Math.hypot(p.x - q.x, p.y - q.y)), 2 * STEP);
        if (free > room + 1e-9) [best, room] = [p, free];
      }
      out.set(id, best);
    }
    if (later.length === missing.length) {
      // Not connected to anything that has a place: a row below the rest.
      const bottom = Math.max(...[...out.values()].map((p) => p.y));
      later.forEach(({ id }, i) => out.set(id, { x: i * STEP, y: bottom + STEP }));
      break;
    }
    missing = later;
  }
  return out;
}
