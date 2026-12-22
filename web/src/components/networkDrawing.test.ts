import { describe, expect, it } from "vitest";
import { drawNetwork, legendSvg, SvgPen, type Scene } from "./networkDrawing";
import type { NetworkDoc } from "@/engine/types";

const net = {
  buses: [{ id: 1, kind: "slack" }, { id: 2, kind: "pq" }, { id: 3, kind: "pq" }],
  branches: [{ from: 1, to: 2 }, { from: 2, to: 3, in_service: false }],
  generators: [{ bus: 1 }],
  loads: [{ bus: 3, p_mw: 1 }],
} as unknown as NetworkDoc;

const scene: Scene = {
  net,
  layout: new Map([[1, { x: 10, y: 10 }], [2, { x: 50, y: 10 }], [3, { x: 50, y: 40 }]]),
  result: null,
  busRes: new Map(),
  baseRes: new Map(),
  colorMode: "kind",
  selection: null,
  transform: { x: 0, y: 0, k: 3 },
  genBuses: new Set([1]),
  loadBuses: new Set([3]),
  values: true,
};

describe("network diagram as SVG", () => {
  it("draws every branch and bus, with numbers when zoomed in", () => {
    const pen = new SvgPen();
    drawNetwork(pen, scene, 300, 200);
    const svg = pen.toString();
    expect(svg).toContain('d="M30 30L150 30"');
    expect(svg).toMatch(/d="M150 30L150 120"[^>]*stroke-dasharray="3 3"/);
    expect(svg.match(/<text/g)).toHaveLength(3);
    expect(svg).not.toMatch(/NaN|undefined/);
  });

  it("explains the colours in use", () => {
    expect(legendSvg("kind", 0)).toContain("generator");
    expect(legendSvg("voltage", 0)).toContain("1.06 pu");
    expect(legendSvg("delta", 0)).toContain("voltage change");
  });
});
