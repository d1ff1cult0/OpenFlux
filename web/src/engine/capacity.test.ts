import { describe, expect, it } from "vitest";
import { classes, classOf, connectable, effort, explain, limitText, MAX_EFFORT, plan, workbenchLink } from "./capacity";
import { applyChanges, parseGridQuery, scaleLoads } from "./gridLink";
import type { CapacityResult, CapacityRow, NetworkDoc } from "./types";

const net = {
  buses: [{ id: 1, kind: "slack" }, { id: 2, kind: "pq" }, { id: 7, kind: "isolated" }],
  branches: [{ from: 1, to: 2 }, { from: 1, to: 2 }],
  generators: [],
  loads: [{ bus: 2, p_mw: 30 }],
  shunts: [],
} as unknown as NetworkDoc;
const row = (over: Partial<CapacityRow> = {}): CapacityRow => ({ bus: 2, max_mw: 12.5, limit: { kind: "loading", branch: 2 }, outage: 1, ...over });
const result = (over: Partial<CapacityResult> = {}) => ({ direction: "load", buses: [row()], outages: [{ branches: [1], generators: [] }], ...over }) as CapacityResult;

describe("plan", () => {
  const size = (buses: number, branches: number) => ({ buses: Array(buses).fill({}), branches: Array(branches).fill({}) }) as unknown as NetworkDoc;
  it("uses one worker for a small network and leaves a processor free for a large one", () => {
    expect(plan(size(14, 20), 14, true, 8).workers).toBe(1);
    expect(plan(size(2000, 3000), 2000, false, 6).workers).toBe(5);
    expect(plan(size(118, 186), 118, true, 1).workers).toBe(1);
  });
  it("refuses N-1 on large networks only", () => {
    expect(effort(size(118, 186), 118, true)).toBeLessThan(MAX_EFFORT);
    expect(effort(size(2853, 3921), 2853, false)).toBeLessThan(MAX_EFFORT);
    expect(effort(size(2853, 3921), 2853, true)).toBeGreaterThan(MAX_EFFORT);
  });
});

describe("classes", () => {
  it("have round bounds and about equal sizes", () => {
    const values = Array.from({ length: 100 }, (_, i) => i + 1.23);
    expect(classes(values)).toEqual([21, 41, 61, 81]);
    expect(values.filter((v) => classOf([21, 41, 61, 81], v) === 0)).toHaveLength(20);
  });
  it("become fewer if many values are equal", () => {
    expect(classes([5, 5, 5, 5, 5])).toEqual([]);
    expect(classes([0, 0, 0, 0, 40, 40])).toEqual([40]);
    expect(classes([1, 259, 259, 259, 259, 259])).toEqual([]);
  });
});

describe("words", () => {
  it("say what limits a bus", () => {
    expect(limitText(["1–2 #1", "1–2 #2"], row())).toBe("loading of 1–2 #2");
    expect(explain(net, result(), row())).toBe("Bus 2 takes 12.5 MW of load. More overloads 1–2 #2 when 1–2 #1 is out of service.");
    expect(explain(net, result({ direction: "generation" }), row({ limit: null, outage: null }))).toContain("the most that was tried");
    expect(explain(net, result(), row({ limit: { kind: "voltage", bus: 2, vm_pu: 0.89999 }, outage: null }))).toBe("Bus 2 takes 12.5 MW of load. More brings the voltage at bus 2 to 0.900 pu, outside its range.");
  });
  it("leave out isolated buses", () => expect(connectable(net)).toEqual([1, 2]));
});

describe("workbenchLink", () => {
  it("rebuilds the network with the addition, whatever the changes", () => {
    for (const [direction, sign] of [["load", 1], ["generation", -1]] as const) {
      // As the lab does it: the changes, and then the scale.
      const ref = { caseId: "x", add: "l2", set: "l2p:5", loadScale: 1.25 };
      const studied = structuredClone(net);
      applyChanges(studied, ref);
      scaleLoads(studied, ref.loadScale);
      const link = parseGridQuery((name) => new URLSearchParams(workbenchLink(ref, studied, result({ direction }), row()).split("?")[1]).get(name) ?? undefined);
      const opened = structuredClone(net);
      expect(applyChanges(opened, link)).toBe(0);
      scaleLoads(opened, link.loadScale!);
      expect(opened.loads.map((l) => l.p_mw)).toEqual([37.5, 6.25, sign * 12.5]);
      expect(link.outages).toEqual([1]);
    }
  });
});
