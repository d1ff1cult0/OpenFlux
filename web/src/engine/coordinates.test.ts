import { expect, test } from "vitest";
import { layoutOnMap } from "./coordinates";

const net = (ids: number[], lines: [number, number][]) => ({
  buses: ids.map((id) => ({ id, kind: "pq" as const, base_kv: 20 })),
  branches: lines.map(([from, to]) => ({ from, to, r_pu: 0, x_pu: 0.1 })),
});

test("north is up, and a line of median length has the usual length", () => {
  const at = layoutOnMap(net([7, 8, 9], [[7, 8], [8, 9]]), [[5, 50], [5, 51], [6, 51]]);
  expect(at.get(7)).toEqual({ x: 0, y: 0 });
  expect(at.get(8)!.y).toBeCloseTo(-44);
  expect(at.get(9)!.x).toBeCloseTo(44);
});

test("buses at one place, as the two sides of a transformer, are both to be seen", () => {
  const ids = [1, 2, 3, 4, 5];
  const at = layoutOnMap(net(ids, [[1, 2], [2, 3], [3, 4], [4, 5]]), [[0, 0], [0, 0], [0, 0], [0, 0], [10, 0]]);
  for (const a of ids) for (const b of ids) if (a < b) expect(Math.hypot(at.get(a)!.x - at.get(b)!.x, at.get(a)!.y - at.get(b)!.y)).toBeGreaterThan(12);
});
