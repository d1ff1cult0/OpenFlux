import type { Placing } from "./placing";

/** Up to this many buses a diagram has numbers that can be read on a page of paper. */
export const PRINT_BUSES = 200;

const INK = "#16202a";
const LINE = "#6b7780";
const TRANSFORMER = "#8a5a00";
const GENERATOR = "#0b6e69";
const WIDTH = 900;
const MARGIN = 34;
/** The directions around a bus where its number and its load may go. */
const DIRECTIONS = Array.from({ length: 24 }, (_, i) => (i * Math.PI) / 12);

/** The direction that is farthest from all of `taken`; upwards if it does not matter. */
function freeDirection(taken: number[]): number {
  const apart = (a: number, b: number) => Math.abs(((((a - b) % (2 * Math.PI)) + 3 * Math.PI) % (2 * Math.PI)) - Math.PI);
  const room = (a: number) => Math.min(Math.PI, ...taken.map((t) => apart(a, t))) - 0.02 * apart(a, -Math.PI / 2);
  return DIRECTIONS.reduce((best, a) => (room(a) > room(best) ? a : best));
}

const r = (x: number) => Math.round(x * 10) / 10;

/** A diagram of a network for paper: the numbers of the buses, generators, transformers and an arrow for every load. */
export function networkDiagram({ buses, branches }: Placing, loads: ReadonlySet<number>): { svg: string; width: number; height: number } {
  const n = buses.length;
  const span = (f: (b: Placing["buses"][number]) => number) => buses.reduce((m, b) => Math.max(m, f(b)), 1);
  const [w, h] = [span((b) => b.x), span((b) => b.y)];
  const lengths = branches.map((l) => [buses.find((b) => b.id === l.from)!, buses.find((b) => b.id === l.to)!]).map(([p, q]) => Math.hypot(p.x - q.x, p.y - q.y)).sort((a, b) => a - b);
  // A small network does not need the whole page, and a long one gets it on its side.
  const scale = Math.min((WIDTH - 2 * MARGIN) / w, (WIDTH - 2 * MARGIN) / h, 130 / (lengths[lengths.length >> 1] || 1));
  const size = n <= 60 ? 1 : n <= 120 ? 0.8 : 0.65;
  const width = Math.ceil(Math.max(w * scale + 2 * MARGIN, 420));
  const height = Math.ceil(h * scale + 2 * MARGIN) + 26;
  const left = (width - w * scale) / 2;
  const at = new Map(buses.map((b) => [b.id, { x: left + b.x * scale, y: MARGIN + b.y * scale }]));
  const around = new Map<number, number[]>(buses.map((b) => [b.id, []]));
  const seen = new Map<string, number>();
  let lines = "";
  let marks = "";
  for (const l of branches) {
    const [p, q] = [at.get(l.from)!, at.get(l.to)!];
    const angle = Math.atan2(q.y - p.y, q.x - p.x);
    around.get(l.from)!.push(angle);
    around.get(l.to)!.push(angle + Math.PI);
    // Parallel branches lie next to each other.
    const pair = l.from < l.to ? `${l.from} ${l.to}` : `${l.to} ${l.from}`;
    const before = seen.get(pair) ?? 0;
    seen.set(pair, before + 1);
    const aside = (before % 2 ? -1 : 1) * Math.ceil(before / 2) * 4 * size;
    const upright = l.from < l.to ? 1 : -1;
    const [dx, dy] = [-Math.sin(angle) * aside * upright, Math.cos(angle) * aside * upright];
    const colour = l.transformer ? TRANSFORMER : LINE;
    lines += `<path d="M${r(p.x + dx)} ${r(p.y + dy)}L${r(q.x + dx)} ${r(q.y + dy)}" stroke="${colour}" stroke-width="${1.5 * size}"${l.on ? "" : ' stroke-dasharray="4 4"'}/>`;
    if (l.transformer) {
      for (const side of [-1, 1]) {
        const [x, y] = [(p.x + q.x) / 2 + dx + side * 2.8 * size * Math.cos(angle), (p.y + q.y) / 2 + dy + side * 2.8 * size * Math.sin(angle)];
        marks += `<circle cx="${r(x)}" cy="${r(y)}" r="${r(4.6 * size)}" fill="none" stroke="${colour}" stroke-width="${1.3 * size}"/>`;
      }
    }
  }
  let texts = "";
  for (const b of buses) {
    const { x, y } = at.get(b.id)!;
    const taken = around.get(b.id)!;
    const label = freeDirection(taken);
    if (loads.has(b.id)) {
      const a = freeDirection([...taken, label]);
      const point = (along: number, across: number) => `${r(x + along * size * Math.cos(a) - across * size * Math.sin(a))} ${r(y + along * size * Math.sin(a) + across * size * Math.cos(a))}`;
      marks += `<path d="M${point(4, 0)}L${point(14, 0)}" stroke="${INK}" stroke-width="${1.3 * size}"/><path d="M${point(20, 0)}L${point(13, 3.6)}L${point(13, -3.6)}Z" fill="${INK}"/>`;
    }
    const half = 6 * size;
    marks += b.generator
      ? `<rect x="${r(x - half)}" y="${r(y - half)}" width="${2 * half}" height="${2 * half}" fill="${GENERATOR}"/>`
      : `<circle cx="${r(x)}" cy="${r(y)}" r="${r(4.5 * size)}" fill="${INK}"/>`;
    const away = (12 + 1.5 * String(b.id).length) * size;
    texts += `<text x="${r(x + away * Math.cos(label))}" y="${r(y + away * Math.sin(label) + 4 * size)}">${b.id}</text>`;
  }
  const key = [
    [90, `<rect y="-10" width="11" height="11" fill="${GENERATOR}"/>`, "generator"],
    [74, `<path d="M0 -5h9" stroke="${INK}" stroke-width="1.3"/><path d="M15 -5l-7 -3.6v7.2Z" fill="${INK}"/>`, "load"],
    [110, `<g fill="none" stroke="${TRANSFORMER}" stroke-width="1.3"><circle cx="4.6" cy="-4.5" r="4.6"/><circle cx="10.2" cy="-4.5" r="4.6"/></g>`, "transformer"],
  ] as const;
  let along = 16;
  const legend = key.map(([wide, mark, name]) => {
    const g = `<g transform="translate(${along} ${height - 12})">${mark}<text x="20" style="text-anchor:start">${name}</text></g>`;
    along += wide;
    return g;
  });
  return {
    width,
    height,
    svg:
      `<svg><g fill="none">${lines}</g>${marks}` +
      `<g font-size="${r(12.5 * size)}" font-weight="600" fill="${INK}" stroke="#fff" stroke-width="3" paint-order="stroke" text-anchor="middle">${texts}</g>` +
      `<g font-size="12" fill="${INK}">${legend.join("")}</g></svg>`,
  };
}
