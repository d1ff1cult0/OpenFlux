import { describe, expect, it } from "vitest";
import { applyChanges } from "./gridLink";
import { generatorChanges, withOutage } from "./outage";
import type { NetworkDoc, PowerFlowResult } from "./types";

const net = {
  buses: [1, 2, 3, 4].map((id) => ({ id, kind: "pv" })),
  branches: [{ from: 1, to: 2 }, { from: 2, to: 3 }, { from: 3, to: 4 }],
  generators: [
    { bus: 1, p_mw: 0, p_max_mw: 200, p_min_mw: 0 },
    { bus: 2, p_mw: 60, p_max_mw: 100, p_min_mw: 0 },
    { bus: 3, p_mw: 40, p_max_mw: 80, p_min_mw: -30 },
    { bus: 4, p_mw: 10, p_max_mw: null },
  ],
  loads: [],
  shunts: [],
} as unknown as NetworkDoc;
/** The slack bus is 1 and produces 120 MW. */
const before = { generators: [120, 60, 40, 10].map((p_mw, i) => ({ index: i + 1, p_mw })) } as PowerFlowResult;
const outputs = (n: NetworkDoc) => n.generators.map((g) => g.p_mw);

describe("withOutage", () => {
  it("shares what a lost generator produced by the room of the others", () => {
    const three = structuredClone(net);
    three.generators[3].in_service = false;
    const out = withOutage(three, before, { branches: [], generators: [2] });
    expect(out.generators[1].in_service).toBe(false);
    // 60 MW over rooms of 200 - 120 and 80 - 40.
    expect(outputs(out)).toEqual([40, 60, 60, 10]);
    expect(outputs(three)).toEqual([0, 60, 40, 10]);
  });
  it("leaves what does not fit to generators without a limit", () => {
    // Rooms of 40 and 40 for the 120 MW of the slack bus; the rest goes to bus 4.
    expect(outputs(withOutage(net, before, { branches: [], generators: [1] }))).toEqual([0, 100, 80, 50]);
  });
  it("stays within the part of the network that lost it", () => {
    const out = withOutage(net, before, { branches: [2], generators: [1] });
    expect(outputs(out)).toEqual([0, 100, 40, 10]);
    expect(out.branches[1].in_service).toBe(false);
  });
  it("lowers the others when a consuming unit is lost", () => {
    const pump = { generators: [120, 60, -30, 10].map((p_mw, i) => ({ index: i + 1, p_mw })) } as PowerFlowResult;
    const three = structuredClone(net);
    three.generators[3].in_service = false;
    expect(outputs(withOutage(three, pump, { branches: [], generators: [3] }))).toEqual([-20, 50, 40, 10]);
  });
  it("fits in a link to the workbench", () => {
    const out = withOutage(net, before, { branches: [], generators: [1] });
    const set = generatorChanges(net, out)!;
    expect(set).toBe("g1s:0,g2p:100,g3p:80,g4p:50");
    const rebuilt = structuredClone(net);
    expect(applyChanges(rebuilt, { set })).toBe(0);
    expect(rebuilt).toEqual(out);
  });
});
