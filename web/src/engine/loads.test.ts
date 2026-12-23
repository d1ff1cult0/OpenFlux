import { describe, expect, it } from "vitest";
import { modelOf, setModel, withoutVoltageDependence } from "./loads";
import { newton, parseBuses, problem, textOf } from "./steps";
import type { LoadDoc, NetworkDoc } from "./types";
import { parseLines, parseShunts } from "./ybus";

const load = (extra: Partial<LoadDoc> = {}): LoadDoc => ({ bus: 2, p_mw: 80, q_mvar: 30, ...extra });
const feeder = (l: LoadDoc): NetworkDoc => ({
  format: "openflux.network",
  version: 0,
  base_mva: 100,
  buses: [
    { id: 1, kind: "slack", base_kv: 110 },
    { id: 2, kind: "pq", base_kv: 110 },
  ],
  branches: [{ from: 1, to: 2, r_pu: 0.03, x_pu: 0.15 }],
  generators: [{ bus: 1, p_mw: 0, vm_setpoint_pu: 1 }],
  loads: [l],
  shunts: [],
});

describe("loads that depend on the voltage", () => {
  it("have a model that can be chosen, and leave no trace when it is constant power", () => {
    const l = load();
    for (const model of ["impedance", "current", "mixed", "power"] as const) {
      setModel(l, model);
      expect(modelOf(l)).toBe(model);
    }
    expect(l).toEqual(load());
    expect(modelOf(load({ const_z_p_percent: 100 }))).toBe("mixed");
  });

  it("are a shunt in the steps if they are a constant impedance", () => {
    const l = load();
    setModel(l, "impedance");
    const text = textOf(feeder(l));
    expect(text).toMatchObject({ buses: "1  slack  1\n2  PQ  0  0", shunts: "2  0.8  -0.3" });
    const last = newton(problem(parseLines(text.lines), parseShunts(text.shunts), parseBuses(text.buses))).steps.at(-1)!;
    // The voltage divider 1 / (1 + Z Y) with Z = 0.03 + j0.15 and Y = 0.8 − j0.3.
    const [re, im] = [1 + 0.03 * 0.8 + 0.15 * 0.3, 0.15 * 0.8 - 0.03 * 0.3];
    expect(Math.hypot(last.v[1].re, last.v[1].im)).toBeCloseTo(1 / Math.hypot(re, im), 9);
    expect(withoutVoltageDependence(feeder(l)).buses).toEqual([]);
  });

  it("are named if they are a constant current, which the steps do not know", () => {
    const l = load();
    setModel(l, "mixed");
    const { net, buses } = withoutVoltageDependence(feeder(l));
    expect(buses).toEqual([2]);
    expect(net.loads[0].p_mw).toBeCloseTo(48, 12);
    expect(net.shunts[0]).toMatchObject({ bus: 2, g_mw: 32, b_mvar: -12 });
  });
});
