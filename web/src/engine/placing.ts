import { computeLayout, type Layout } from "./forceLayout";
import type { NetworkDoc } from "./types";

/** A drawing of a network: whole numbers, about 1,000 units along the longer side. */
export interface Placing {
  viewBox: string;
  /** Diameter of a bus; other sizes follow from it. */
  dot: number;
  buses: { id: number; x: number; y: number; generator: boolean }[];
  /** In the order of the network, so the position is the number of the branch minus one. */
  branches: { from: number; to: number; transformer: boolean; on: boolean }[];
}

const SIZE = 1000;

/** Up to this many buses a network is drawn to play with, and can be embedded. */
export const PLAY_BUSES = 300;

export function placeNetwork(net: NetworkDoc, layout: Layout = computeLayout(net)): Placing {
  const xy = [...layout.values()];
  const min = (f: (p: { x: number; y: number }) => number) => xy.reduce((a, p) => Math.min(a, f(p)), Infinity);
  const [x0, y0, x1, y1] = [min((p) => p.x), min((p) => p.y), -min((p) => -p.x), -min((p) => -p.y)];
  const k = SIZE / Math.max(x1 - x0, y1 - y0, 1);
  const generators = new Set(net.generators.filter((g) => g.in_service !== false).map((g) => g.bus));
  const buses = net.buses.map(({ id }) => {
    const p = layout.get(id) ?? { x: x0, y: y0 };
    return { id, x: Math.round((p.x - x0) * k), y: Math.round((p.y - y0) * k), generator: generators.has(id) };
  });
  const dot = Math.max(5, Math.min(26, 260 / Math.sqrt(buses.length)));
  // Room for the numbers of the buses around a small network.
  const pad = Math.round(2 * dot + (buses.length <= 40 ? 24 : 0));
  return {
    viewBox: `${-pad} ${-pad} ${Math.round((x1 - x0) * k + 2 * pad)} ${Math.round((y1 - y0) * k + 2 * pad)}`,
    dot,
    buses,
    branches: net.branches.map((b) => ({ from: b.from, to: b.to, transformer: b.kind === "transformer", on: b.in_service !== false })),
  };
}
