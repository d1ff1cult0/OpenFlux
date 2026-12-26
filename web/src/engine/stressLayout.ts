/**
 * Places for the nodes of a graph by stress majorization (Gansner, Koren and North, 2004): the
 * distance between two nodes in the drawing follows the number of links between them. The Python
 * package draws in the same way, in crates/openflux-python/python/openflux/_drawing.py.
 */

type Point = { x: number; y: number };

/** The angle by which the directions of successive nodes differ: they never repeat. */
const GOLDEN = 2.399963;

/** The number of links from node `start` to every other; -1 where there is no way. */
function hops(start: number, near: number[][], out: Int32Array | Float64Array): number[] {
  out.fill(-1);
  out[start] = 0;
  const reached = [start];
  for (const a of reached) {
    for (const b of near[a]) {
      if (out[b] >= 0) continue;
      out[b] = out[a] + 1;
      reached.push(b);
    }
  }
  return reached;
}

/** Classical scaling: the two main directions of the distances, by power iteration. */
function scaling(d: Float32Array, n: number): Point[] {
  const mean = new Float64Array(n);
  let all = 0;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) mean[i] += d[i * n + j] ** 2 / n;
    all += mean[i] / n;
  }
  const times = (v: Float64Array) => {
    let sum = 0;
    let weighted = 0;
    for (let j = 0; j < n; j++) {
      sum += v[j];
      weighted += mean[j] * v[j];
    }
    return Float64Array.from(v, (_, i) => {
      let s = 0;
      for (let j = 0; j < n; j++) s += d[i * n + j] ** 2 * v[j];
      return -0.5 * (s - weighted - mean[i] * sum + all * sum);
    });
  };
  const dot = (a: Float64Array, b: Float64Array) => a.reduce((s, x, i) => s + x * b[i], 0);
  const unit = (v: Float64Array) => {
    const size = Math.sqrt(dot(v, v)) || 1;
    return v.map((x) => x / size);
  };
  let u = unit(Float64Array.from({ length: n }, (_, i) => Math.cos(i * GOLDEN)));
  let v = unit(Float64Array.from({ length: n }, (_, i) => Math.sin(i * GOLDEN)));
  for (let k = 0; k < 40; k++) {
    u = unit(times(u));
    const w = times(v);
    const along = dot(u, w);
    v = unit(w.map((x, i) => x - along * u[i]));
  }
  const [p, q] = [u, v].map((w) => Math.sqrt(Math.abs(dot(w, times(w)))));
  // Ends of lines from the same bus would start at the same place, and could not leave it.
  return Array.from(u, (x, i) => ({ x: p * x + 0.05 * Math.cos(i * GOLDEN), y: q * v[i] + 0.05 * Math.sin(i * GOLDEN) }));
}

/** A line without branches, longer than this, goes to and fro: straight it would be too thin to see. */
const LONGEST = 24;

/** The places of a chain in rows, or null if the nodes are not a long chain. */
function chain(nodes: number[], near: number[][]): Point[] | null {
  const n = nodes.length;
  if (n <= LONGEST || nodes.some((v) => near[v].length > 2)) return null;
  const start = nodes.find((v) => near[v].length === 1);
  if (start === undefined) return null; // a ring
  const order = hops(start, near, new Int32Array(near.length));
  const row = Math.ceil(Math.sqrt(2 * n));
  const at = new Map(order.map((v, i) => [v, { x: Math.floor(i / row) % 2 ? row - 1 - (i % row) : i % row, y: Math.floor(i / row) }]));
  return nodes.map((v) => at.get(v)!);
}

/** Connected nodes, from (0, 0) to the lower right, with the longer side horizontal. */
function island(nodes: number[], near: number[][]): Point[] {
  const n = nodes.length;
  if (n === 1) return [{ x: 0, y: 0 }];
  const d = new Float32Array(n * n);
  const row = new Int32Array(near.length);
  nodes.forEach((v, i) => (row[v] = i));
  const all = new Int32Array(near.length);
  nodes.forEach((v, i) => {
    for (const w of hops(v, near, all)) d[i * n + row[w]] = all[w];
  });
  const at = scaling(d, n);
  const x = Float64Array.from(at, (p) => p.x);
  const y = Float64Array.from(at, (p) => p.y);
  // Every node in turn goes to where the others want it, on average.
  for (let sweep = 0, last = Infinity; sweep < 200; sweep++) {
    let stress = 0;
    for (let i = 0; i < n; i++) {
      let [sx, sy, sw] = [0, 0, 0];
      for (let j = 0; j < n; j++) {
        if (j === i) continue;
        const wanted = d[i * n + j];
        const weight = 1 / (wanted * wanted);
        const dx = x[i] - x[j];
        const dy = y[i] - y[j];
        const apart = Math.sqrt(dx * dx + dy * dy) || 1e-6;
        const pull = wanted / apart;
        sx += weight * (x[j] + dx * pull);
        sy += weight * (y[j] + dy * pull);
        sw += weight;
        stress += weight * (apart - wanted) ** 2;
      }
      x[i] = sx / sw;
      y[i] = sy / sw;
    }
    if (last - stress < 1e-4 * stress) break;
    last = stress;
  }

  const mean = (v: Float64Array) => v.reduce((s, a) => s + a, 0) / n;
  const [mx, my] = [mean(x), mean(y)];
  let [xx, xy, yy] = [0, 0, 0];
  for (let i = 0; i < n; i++) {
    xx += (x[i] - mx) ** 2;
    xy += (x[i] - mx) * (y[i] - my);
    yy += (y[i] - my) ** 2;
  }
  const angle = Math.atan2(2 * xy, xx - yy) / 2;
  const [c, s] = [Math.cos(angle), Math.sin(angle)];
  const turned = Array.from(x, (_, i) => ({ x: c * (x[i] - mx) + s * (y[i] - my), y: c * (y[i] - my) - s * (x[i] - mx) }));
  // The first node is at the upper left.
  const [fx, fy] = [turned[0].x > 0 ? -1 : 1, turned[0].y > 0 ? -1 : 1];
  const left = turned.reduce((m, p) => Math.min(m, p.x * fx), Infinity);
  const top = turned.reduce((m, p) => Math.min(m, p.y * fy), Infinity);
  return turned.map((p) => ({ x: p.x * fx - left, y: p.y * fy - top }));
}

/** Places with about 1 between neighbours, y downwards. The time grows with the square of `n`. */
export function stressLayout(n: number, links: { a: number; b: number }[]): Point[] {
  const near: number[][] = Array.from({ length: n }, () => []);
  for (const { a, b } of links) {
    near[a].push(b);
    near[b].push(a);
  }
  const seen = new Uint8Array(n);
  const reach = new Int32Array(n);
  const islands: number[][] = [];
  for (let v = 0; v < n; v++) {
    if (seen[v]) continue;
    const nodes = hops(v, near, reach).sort((a, b) => a - b);
    for (const w of nodes) seen[w] = 1;
    islands.push(nodes);
  }
  islands.sort((a, b) => b.length - a.length);
  const boxes = islands.map((nodes) => {
    const at = chain(nodes, near) ?? island(nodes, near);
    return { nodes, at, w: at.reduce((m, p) => Math.max(m, p.x), 0), h: at.reduce((m, p) => Math.max(m, p.y), 0) };
  });
  // Islands go next to each other, in rows.
  const wide = Math.max(boxes[0]?.w ?? 0, 1.6 * Math.sqrt(boxes.reduce((s, b) => s + (b.w + 1) * (b.h + 1), 0)));
  const out = new Array<Point>(n);
  let [x, y, tall] = [0, 0, 0];
  for (const { nodes, at, w, h } of boxes) {
    if (x > 0 && x + w > wide) [x, y, tall] = [0, y + tall + 1, 0];
    nodes.forEach((v, i) => (out[v] = { x: x + at[i].x, y: y + at[i].y }));
    x += w + 1;
    tall = Math.max(tall, h);
  }
  return out;
}
