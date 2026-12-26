import { describe, expect, it } from "vitest";
import { addFittingGenerator, addFittingLoad, addGenerator, addLoad, applyChanges, changesOf, gridQuery, parseGridQuery } from "./gridLink";
import type { NetworkDoc } from "./types";

const net = (): NetworkDoc => ({
  format: "openflux.network",
  version: 0,
  name: "test",
  base_mva: 100,
  buses: [
    { id: 1, kind: "slack", base_kv: 110 },
    { id: 20, kind: "pq", base_kv: 110 },
  ],
  branches: [
    { from: 1, to: 20, r_pu: 0.01, x_pu: 0.1, rate_a_mva: 50 },
    { from: 1, to: 20, r_pu: 0.01, x_pu: 0.1, tap_ratio: 0.98, in_service: true },
  ],
  generators: [{ bus: 1, p_mw: 10, vm_setpoint_pu: 1 }],
  loads: [{ bus: 20, p_mw: 30 }],
  shunts: [],
});

const link = (edited: NetworkDoc, settings = {}) => {
  const changes = changesOf(net(), edited);
  return changes && gridQuery({ caseId: "x", ...changes, loadScale: 1, method: "ac", qLimits: false, ...settings });
};
const parse = (q: string) => {
  const p = new URLSearchParams(q);
  return parseGridQuery((name) => p.get(name) ?? undefined);
};

describe("workbench links", () => {
  it("rebuild every edit the workbench offers", () => {
    const edited = net();
    addGenerator(edited, 20);
    addLoad(edited, 20);
    addLoad(edited, 1);
    edited.branches[0] = { ...edited.branches[0], r_pu: 1e-7, x_pu: 1 / 3, rate_a_mva: null };
    edited.branches[1] = { ...edited.branches[1], tap_ratio: 1.025, phase_shift_deg: -5, in_service: false, rate_a_mva: 1e21, rate_b_mva: 70, rate_c_mva: 80 };
    Object.assign(edited.generators[0], { p_mw: -5.5, vm_setpoint_pu: 1.02 });
    Object.assign(edited.generators[1], { p_mw: 12, q_min_mvar: 4, q_max_mvar: null, p_max_mw: 60, in_service: false });
    Object.assign(edited.loads[0], { q_mvar: 4 });
    Object.assign(edited.loads[2], { p_mw: 7 });
    const q = link(edited, { loadScale: 1.1, method: "dc", qLimits: true })!;
    const parsed = parse(q);
    expect(parsed).toMatchObject({ caseId: "x", loadScale: 1.1, method: "dc", qLimits: true });
    const rebuilt = net();
    expect(applyChanges(rebuilt, parsed)).toBe(0);
    expect(rebuilt).toEqual(edited);
  });
  it("keep what the buttons add, which suits the size of the network", () => {
    const edited = net();
    edited.loads[0].p_mw = 3.7;
    addFittingGenerator(edited, 20);
    addFittingLoad(edited, 20);
    expect(edited.generators[1]).toMatchObject({ p_mw: 0.7, q_min_mvar: -0.7, q_max_mvar: 0.7 });
    expect(edited.loads[1].p_mw).toBe(0.7);
    const rebuilt = net();
    expect(applyChanges(rebuilt, changesOf(net(), edited)!)).toBe(0);
    expect(rebuilt).toEqual(edited);
    const large = net();
    large.loads[0].p_mw = 4000;
    addFittingGenerator(large, 20);
    addFittingLoad(large, 20);
    expect([large.generators[1].p_mw, large.loads[1].p_mw]).toEqual([50, 10]);
  });
  it("a generator on a feeder of medium voltage does not hold its voltage, elsewhere it does", () => {
    const kinds = [12.66, 110, 1].map((kv) => {
      const n = net();
      n.loads[0].p_mw = 3.7;
      for (const b of n.buses) b.base_kv = kv;
      const before = structuredClone(n);
      addFittingGenerator(n, 20);
      const rebuilt = structuredClone(before);
      expect(applyChanges(rebuilt, changesOf(before, n)!)).toBe(0);
      expect(rebuilt).toEqual(n);
      return n.buses.find((b) => b.id === 20)!.kind;
    });
    expect(kinds).toEqual(["pq", "pv", "pv"]);
  });
  it("keep whether a generator holds the voltage of its bus", () => {
    const edited = net();
    addGenerator(edited, 20);
    edited.buses[1].kind = "pq";
    edited.generators[1].q_mvar = -12;
    expect(changesOf(net(), edited)).toEqual({ add: "g20", set: "g2q:-12,n2k:1" });
    const rebuilt = net();
    expect(applyChanges(rebuilt, { add: "g20", set: "g2q:-12,n2k:1" })).toBe(0);
    expect(rebuilt).toEqual(edited);
    // The slack bus stays, and a number has to stand for a kind.
    for (const set of ["n1k:1", "n2k:3", "n2k:0", "n2k:none", "n9k:1"]) {
      const same = net();
      expect(applyChanges(same, { set })).toBe(1);
      expect(same).toEqual(net());
    }
  });
  it("are short and need no escaping", () => {
    const edited = net();
    edited.branches[1].in_service = false;
    edited.loads[0].p_mw = 50;
    expect(link(edited)).toBe("case=x&set=b2s:0,l1p:50");
    expect(link(net())).toBe("case=x");
  });
  it("are refused if they cannot rebuild the network", () => {
    const renumbered = net();
    renumbered.buses[1].base_kv = 220;
    expect(link(renumbered)).toBeNull();
    const removed = net();
    removed.loads = [];
    expect(link(removed)).toBeNull();
    const many = net();
    for (let i = 0; i < 2000; i++) addLoad(many, 20);
    expect(link(many)).toBeNull();
  });
  it("count edits that do not fit the network and apply the others", () => {
    const n = net();
    expect(applyChanges(n, { add: "l99,x1,l20", set: "b9s:0,b1z:1,l1p:none,l1p:1e999x,constructor,g1p:--1,l1p:8" })).toBe(8);
    expect(n.loads).toHaveLength(2);
    expect(n.loads[0].p_mw).toBe(8);
  });
  it("ignore invalid settings", () => {
    expect(parse("case=../x&out=0&balance=yes&load=9&method=up&qlimits=2")).toEqual({});
    expect(parse("case=a&out=3,17&balance=1")).toEqual({ caseId: "a", outages: [3, 17], balance: true });
  });
});
