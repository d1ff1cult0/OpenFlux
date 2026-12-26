import { describe, expect, it } from "vitest";
import { addBranch, newNetwork } from "./build";
import { networkDiagram } from "./networkDiagram";
import { placeNetwork } from "./placing";

describe("networkDiagram", () => {
  it("has a mark and a number for every bus, and one line per branch", () => {
    const net = newNetwork();
    addBranch(net, 1, 2);
    const { svg, width, height } = networkDiagram(placeNetwork(net), new Set(net.loads.map((l) => l.bus)));
    for (const b of net.buses) expect(svg).toContain(`>${b.id}</text>`);
    const lines = svg.slice(0, svg.indexOf("</g>")).match(/<path d="[^"]+"/g)!;
    expect(lines).toHaveLength(net.branches.length);
    // Parallel branches do not cover each other.
    expect(new Set(lines).size).toBe(lines.length);
    expect(svg).not.toMatch(/NaN|Infinity/);
    expect(width).toBeGreaterThan(400);
    expect(height).toBeGreaterThan(60);
  });
});
