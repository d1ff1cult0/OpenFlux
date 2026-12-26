import type { Layout } from "./forceLayout";
import type { NetworkDoc } from "./types";

/** `[x, y]` for every bus in the order of the network, with y upwards, in any unit. */
export type Places = [number, number][];

/** What a line of median length gets in the drawing. */
const SPACING = 44;
/** Buses closer than this cannot be told apart. */
const CLOSEST = 14;
const ROUNDS = 40;

/**
 * The drawing with the buses at their coordinates. Buses that are at the same place or almost,
 * such as the two sides of a transformer, are moved apart just enough to see both.
 */
export function layoutOnMap(net: Pick<NetworkDoc, "buses" | "branches">, places: Places): Layout {
  const index = new Map(net.buses.map((b, i) => [b.id, i]));
  const lengths = net.branches
    .map(({ from, to }) => {
      const [a, b] = [places[index.get(from)!], places[index.get(to)!]];
      return Math.hypot(a[0] - b[0], a[1] - b[1]);
    })
    .filter((length) => length > 0)
    .sort((a, b) => a - b);
  const k = SPACING / (lengths[lengths.length >> 1] || 1);
  const [x0, y0] = places[0];
  const at = places.map(([x, y]) => ({ x: (x - x0) * k, y: (y0 - y) * k }));
  for (let round = 0; round < ROUNDS && separate(at); round++);
  return new Map(net.buses.map((b, i) => [b.id, at[i]]));
}

/** Moves every pair that is too close apart; false if there was none. */
function separate(at: { x: number; y: number }[]): boolean {
  const cells = new Map<string, number[]>();
  const cell = (v: number) => Math.floor(v / CLOSEST);
  at.forEach((p, i) => {
    const key = `${cell(p.x)} ${cell(p.y)}`;
    const here = cells.get(key);
    if (here) here.push(i);
    else cells.set(key, [i]);
  });
  let moved = false;
  at.forEach((p, i) => {
    const [cx, cy] = [cell(p.x), cell(p.y)];
    for (let x = cx - 1; x <= cx + 1; x++) {
      for (let y = cy - 1; y <= cy + 1; y++) {
        for (const j of cells.get(`${x} ${y}`) ?? []) {
          if (j <= i) continue;
          const q = at[j];
          let [dx, dy] = [q.x - p.x, q.y - p.y];
          let apart = Math.hypot(dx, dy);
          if (apart >= CLOSEST - 0.1) continue;
          moved = true;
          // At the same place: a direction that differs for every pair, the golden angle.
          if (apart < 1e-6) [dx, dy, apart] = [Math.cos(j * 2.399963), Math.sin(j * 2.399963), 1];
          const push = (CLOSEST - Math.hypot(q.x - p.x, q.y - p.y)) / 2 / apart;
          p.x -= dx * push;
          p.y -= dy * push;
          q.x += dx * push;
          q.y += dy * push;
        }
      }
    }
  });
  return moved;
}
