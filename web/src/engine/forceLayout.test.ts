import { describe, expect, it } from "vitest";
import { computeLayout, type Layout, type LayoutInput } from "./forceLayout";

type Line = [number, number];
const network = (ids: number[], lines: Line[]) => ({ buses: ids.map((id) => ({ id })), branches: lines.map(([from, to]) => ({ from, to })) }) as LayoutInput;

/** A square mesh, which can be drawn without any crossing. */
function mesh(side: number): { ids: number[]; lines: Line[] } {
  const id = (r: number, c: number) => 1000 + r * side + c;
  const ids: number[] = [];
  const lines: Line[] = [];
  for (let r = 0; r < side; r++)
    for (let c = 0; c < side; c++) {
      ids.push(id(r, c));
      if (c + 1 < side) lines.push([id(r, c), id(r, c + 1)]);
      if (r + 1 < side) lines.push([id(r + 1, c), id(r, c)]);
    }
  return { ids, lines };
}

function crossings(at: Layout, lines: Line[]): number {
  const side = (p: number, q: number, r: number) => {
    const [a, b, c] = [at.get(p)!, at.get(q)!, at.get(r)!];
    return Math.sign((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x));
  };
  let n = 0;
  lines.forEach(([p, q], i) => {
    for (const [r, s] of lines.slice(i + 1)) if (new Set([p, q, r, s]).size === 4 && side(p, q, r) !== side(p, q, s) && side(r, s, p) !== side(r, s, q)) n++;
  });
  return n;
}

const finite = (at: Layout) => [...at.values()].every((p) => Number.isFinite(p.x) && Number.isFinite(p.y));

describe("computeLayout", () => {
  it("unfolds a large mesh", () => {
    const { ids, lines } = mesh(25);
    const at = computeLayout(network(ids, lines));
    expect([...at.keys()]).toEqual(ids);
    expect(finite(at)).toBe(true);
    // One simulation from the spiral leaves 972.
    expect(crossings(at, lines)).toBe(0);
  });

  it("gives the same positions every time", () => {
    const { ids, lines } = mesh(16);
    expect(computeLayout(network(ids, lines))).toEqual(computeLayout(network(ids, lines)));
  });

  it("copes with stars, islands, buses alone, parallel lines, loops and unknown buses", () => {
    const ids = Array.from({ length: 900 }, (_, i) => i + 1);
    const star = ids.slice(1, 400).map((i): Line => [1, i]);
    const chain = ids.slice(401, 600).map((i): Line => [i, i + 1]);
    const at = computeLayout(network(ids, [...star, ...star.slice(0, 5), ...chain, [500, 500], [3, 99999]]));
    expect(at.size).toBe(900);
    expect(finite(at)).toBe(true);
    expect(new Set([...at.values()].map((p) => `${p.x.toFixed(3)},${p.y.toFixed(3)}`)).size).toBe(900);
    for (const few of [[], [7], [7, 8]]) expect(computeLayout(network(few, [])).size).toBe(few.length);
  });
});
