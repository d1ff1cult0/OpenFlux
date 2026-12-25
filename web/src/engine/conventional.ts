import type { Layout, LayoutInput } from "./forceLayout";

/**
 * The IEEE 14-bus system as textbooks and papers draw it, without crossing lines.
 * Placed by hand, on a grid of 100 by 100 (x right, y down).
 */
export const IEEE_14: Record<number, [number, number]> = {
  1: [8, 60],
  2: [20, 90],
  3: [60, 92],
  4: [56, 62],
  5: [26, 54],
  6: [24, 30],
  7: [76, 50],
  8: [94, 50],
  9: [72, 34],
  10: [58, 22],
  11: [41, 18],
  12: [8, 8],
  13: [30, 6],
  14: [66, 6],
};
const LINES = "1-2 1-5 2-3 2-4 2-5 3-4 4-5 4-7 4-9 5-6 6-11 6-12 6-13 7-8 7-9 9-10 9-14 10-11 12-13 13-14";

/** Size of a unit of the grid: distances between buses are then like those of the force layout. */
const [X, Y] = [1.6, 1.05];

/** The usual drawing of a network that has one, recognised by its bus numbers and connections. */
export function conventionalLayout(net: LayoutInput): Layout | null {
  if (net.buses.length !== 14 || !net.buses.every((b) => b.id in IEEE_14)) return null;
  const lines = new Set(net.branches.map(({ from, to }) => `${Math.min(from, to)}-${Math.max(from, to)}`));
  const known = LINES.split(" ");
  if (lines.size !== known.length || !known.every((l) => lines.has(l))) return null;
  return new Map(net.buses.map(({ id }) => [id, { x: (IEEE_14[id][0] - 50) * X, y: (IEEE_14[id][1] - 50) * Y }]));
}
