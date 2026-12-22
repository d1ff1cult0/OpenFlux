import { forceCenter, forceLink, forceManyBody, forceSimulation, forceX, forceY, type SimulationNodeDatum } from "d3-force";
import type { NetworkDoc } from "./types";

/** What the layout depends on. */
export type LayoutInput = Pick<NetworkDoc, "buses" | "branches">;

interface Node extends SimulationNodeDatum {
  id: number;
}
export type Layout = Map<number, { x: number; y: number }>;

/** Deterministic force-directed layout (d3-force seeds positions on a phyllotaxis spiral). */
export function computeLayout(net: LayoutInput): Layout {
  const nodes: Node[] = net.buses.map((b) => ({ id: b.id }));
  const ids = new Set(nodes.map((n) => n.id));
  const seen = new Set<string>();
  const links = net.branches
    .filter((b) => ids.has(b.from) && ids.has(b.to) && b.from !== b.to)
    .filter((b) => {
      const k = b.from < b.to ? `${b.from}-${b.to}` : `${b.to}-${b.from}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .map((b) => ({ source: b.from, target: b.to, transformer: b.kind === "transformer" }));
  const n = nodes.length;
  const sim = forceSimulation(nodes)
    .force(
      "link",
      forceLink<Node, { source: number; target: number; transformer: boolean }>(links)
        .id((d) => d.id)
        .distance((l) => (l.transformer ? 10 : 22))
        .strength(0.9),
    )
    .force("charge", forceManyBody().strength(n > 1000 ? -18 : -60).theta(0.9).distanceMax(400))
    .force("x", forceX(0).strength(0.02))
    .force("y", forceY(0).strength(0.02))
    .force("center", forceCenter(0, 0))
    .stop();
  const ticks = n > 1500 ? 160 : n > 300 ? 260 : 400;
  for (let i = 0; i < ticks; i++) sim.tick();
  return new Map(nodes.map((d) => [d.id, { x: d.x ?? 0, y: d.y ?? 0 }]));
}
