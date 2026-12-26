import { forceCenter, forceLink, forceManyBody, forceSimulation, forceX, forceY, type SimulationNodeDatum } from "d3-force";
import { conventionalLayout } from "./conventional";
import { stressLayout } from "./stressLayout";
import type { NetworkDoc } from "./types";

/** What the layout depends on. */
export type LayoutInput = Pick<NetworkDoc, "buses" | "branches">;
export type Layout = Map<number, { x: number; y: number }>;

/** Nodes are 0 to n - 1; at most one link between two of them. */
interface Graph {
  n: number;
  links: { a: number; b: number; distance: number }[];
}
type Point = { x: number; y: number };

/** Up to this size stress majorization gives fewer crossings than forces, and above it more. */
const SMALL = 200;
/** Between neighbours in a small network, about as far as the forces put them. */
const SPACING = 44;
/** A graph this small finds its shape from any start. */
const COARSEST = 60;

/** Joins nodes: `to[i]` is the new number of node i, below `n`. Links that become double or a loop go. */
function merge(links: Graph["links"], to: ArrayLike<number>, n: number): Graph {
  const seen = new Set<number>();
  const out: Graph["links"] = [];
  for (const l of links) {
    const a = Math.min(to[l.a], to[l.b]);
    const b = Math.max(to[l.a], to[l.b]);
    if (a === b || seen.has(a * n + b)) continue;
    seen.add(a * n + b);
    out.push({ a, b, distance: l.distance });
  }
  return { n, links: out };
}

function graphOf(net: LayoutInput): Graph {
  const index = new Map(net.buses.map((b, i) => [b.id, i]));
  const links = net.branches.flatMap((br) => {
    const a = index.get(br.from);
    const b = index.get(br.to);
    return a === undefined || b === undefined ? [] : [{ a, b, distance: br.kind === "transformer" ? 10 : 22 }];
  });
  return merge(
    links,
    net.buses.map((_, i) => i),
    net.buses.length,
  );
}

/** Joins every node with a neighbour, the lightest one that is still free. */
function coarsen(g: Graph, weight: number[]): { graph: Graph; weight: number[]; to: Int32Array } {
  const near: number[][] = Array.from({ length: g.n }, () => []);
  for (const l of g.links) {
    near[l.a].push(l.b);
    near[l.b].push(l.a);
  }
  const lightest = (nodes: number[]) => nodes.reduce((a, b) => (weight[b] < weight[a] ? b : a));
  const to = new Int32Array(g.n).fill(-1);
  let n = 0;
  // Ends of radial lines first: they have only one neighbour to join.
  const order = near.map((_, i) => i).sort((a, b) => near[a].length - near[b].length || a - b);
  for (const v of order) {
    if (to[v] >= 0) continue;
    const free = near[v].filter((u) => to[u] < 0);
    if (free.length) to[v] = to[lightest(free)] = n++;
    else to[v] = near[v].length ? to[lightest(near[v])] : n++;
  }
  const sum = new Array<number>(n).fill(0);
  weight.forEach((w, i) => (sum[to[i]] += w));
  return { graph: merge(g.links, to, n), weight: sum, to };
}

/** Force simulation of `ticks` steps, from `start` or else from d3's spiral; `alpha` is how far nodes may move at first. */
function simulate(g: Graph, charge: number, ticks: number, start?: Point[], alpha = 1): Point[] {
  const nodes: SimulationNodeDatum[] = Array.from({ length: g.n }, (_, i) => ({ ...start?.[i] }));
  const sim = forceSimulation(nodes)
    .force(
      "link",
      forceLink<SimulationNodeDatum, { source: number; target: number; distance: number }>(g.links.map((l) => ({ source: l.a, target: l.b, distance: l.distance })))
        .distance((l) => l.distance)
        .strength(0.9),
    )
    .force("charge", forceManyBody().strength(charge).theta(0.9).distanceMax(400))
    .force("x", forceX(0).strength(0.02))
    .force("y", forceY(0).strength(0.02))
    .force("center", forceCenter(0, 0))
    .stop();
  if (start) sim.alpha(alpha).alphaDecay(1 - Math.pow(sim.alphaMin() / alpha, 1 / ticks));
  for (let i = 0; i < ticks; i++) sim.tick();
  return nodes.map((d) => ({ x: d.x ?? 0, y: d.y ?? 0 }));
}

/**
 * The usual drawing of a well-known network, or else calculated places, the same every time. A small network gets those of
 * `stressLayout`; a large one a force-directed layout, for which it is first shrunk step by step, by joining neighbours. The smallest version is laid out, and every
 * larger one starts from the positions of the one before it.
 */
export function computeLayout(net: LayoutInput): Layout {
  const usual = conventionalLayout(net);
  if (usual) return usual;
  const g = graphOf(net);
  const charge = g.n > 1000 ? -18 : -60;
  let points: Point[];
  if (g.n <= SMALL) points = stressLayout(g.n, g.links).map(({ x, y }) => ({ x: SPACING * x, y: SPACING * y }));
  else {
    const levels = [g];
    const maps: Int32Array[] = [];
    let weight = new Array<number>(g.n).fill(1);
    for (let last = g; last.n > COARSEST; last = levels[levels.length - 1]) {
      const next = coarsen(last, weight);
      if (next.graph.n > 0.9 * last.n) break; // hardly any neighbours left to join
      levels.push(next.graph);
      maps.push(next.to);
      weight = next.weight;
    }
    // A joined node repels like the buses in it, up to a limit; otherwise the coarse shape stays folded.
    const chargeOf = (level: Graph) => charge * Math.min(30, g.n / level.n);
    points = simulate(levels[levels.length - 1], chargeOf(levels[levels.length - 1]), 300);
    const huge = g.n > 5000;
    for (let k = maps.length - 1; k >= 0; k--) {
      const grow = Math.sqrt(levels[k].n / levels[k + 1].n);
      // Joined nodes start next to each other, in directions that differ (the golden angle).
      const start = Array.from(maps[k], (to, i) => ({ x: points[to].x * grow + 4 * Math.cos(i * 2.399963), y: points[to].y * grow + 4 * Math.sin(i * 2.399963) }));
      const ticks = k === 0 ? (huge ? 30 : 50) : huge ? 50 : 80;
      points = simulate(levels[k], chargeOf(levels[k]), ticks, start, huge ? 0.3 : 0.6);
    }
  }
  return new Map(net.buses.map((b, i) => [b.id, points[i]]));
}
