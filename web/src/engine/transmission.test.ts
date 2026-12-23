import { describe, expect, it } from "vitest";
import { add, c, mul, scale, type C } from "../learn/physics";
import { degrees, loadOf, sendingEnd, size, twoBuses, type Model, type TransmissionInput } from "./transmission";

const LINE: TransmissionInput = { v: 210, mw: 127.5, pf: 0.85, leading: false, km: 140, r: 0.12, x: 0.88, b: 4.1 };
const LONG: TransmissionInput = { v: 380, mw: 600, pf: 0.95, leading: false, km: 500, r: 0.03, x: 0.33, b: 3.5 };

describe("the sending end of a line", () => {
  it("is that of a published example for a short line", () => {
    // University of Ottawa, ELG3311, "Transmission Lines: Example Problem": 220 kV, 140 km, 150 MVA at 210 kV.
    // The question has 0.09 ohm/km, but its solution calculates with 0.12; so does this test.
    for (const [pf, leading, kv, angle, regulation] of [
      [0.85, false, 158.6, 14.4, 31.1],
      [1, false, 137.6, 21.6, 13.7],
      [0.85, true, 110.5, 25.0, -8.7],
    ] as const) {
      const s = sendingEnd({ ...LINE, mw: 150 * pf, pf, leading }, "short");
      // Its answers are rounded on the way: 121 kV and 412 A, then 275, 238 and 191 kV.
      expect(Math.abs(size(s.v) / Math.sqrt(3) - kv)).toBeLessThan(0.4);
      expect(Math.abs(degrees(s.v) - angle)).toBeLessThan(0.1);
      expect(Math.abs(s.regulation - regulation)).toBeLessThan(0.5);
    }
    expect(size(loadOf(LINE).i)).toBeCloseTo(412, 0);
    // 127 of 135.7 MW there; the current is squared here without rounding.
    expect(Math.abs(sendingEnd(LINE, "short").efficiency! - 93.6)).toBeLessThan(0.3);
  });

  it("agrees with the line in 2,000 small pieces", () => {
    // Kirchhoff from the load to the sending end; no hyperbolic functions.
    const walk = (input: TransmissionInput, load: boolean) => {
      const n = 2000;
      const z = scale(c(input.r, input.x), input.km / n);
      const half = scale(c(0, input.b * 1e-6), input.km / n / 2);
      let v: C = c((input.v * 1000) / Math.sqrt(3));
      let i: C = load ? loadOf(input).i : c(0);
      for (let k = 0; k < n; k++) {
        i = add(i, mul(half, v));
        v = add(v, mul(z, i));
        i = add(i, mul(half, v));
      }
      return { v: scale(v, Math.sqrt(3) / 1000), i };
    };
    for (const input of [LINE, LONG, { ...LONG, leading: true, pf: 0.8, km: 900 }]) {
      const s = sendingEnd(input, "long");
      const w = walk(input, true);
      expect(size(add(s.v, scale(w.v, -1))) / input.v).toBeLessThan(1e-6);
      expect(size(add(s.i, scale(w.i, -1))) / size(s.i)).toBeLessThan(1e-6);
      // Without load the voltage at the end is that of the start divided by |A|.
      expect(s.regulation).toBeCloseTo(100 * (size(s.v) / size(walk(input, false).v) - 1), 4);
    }
  });

  it("has models that meet for a line of no length, and that are symmetric", () => {
    for (const model of ["short", "medium", "long"] as Model[]) {
      const s = sendingEnd(LONG, model);
      const one = add(mul(s.A, s.A), scale(mul(s.B, s.C), -1));
      expect(one.re).toBeCloseTo(1, 12);
      expect(one.im).toBeCloseTo(0, 12);
      expect(s.lossesMw).toBeGreaterThan(0);
      expect(size(sendingEnd({ ...LONG, km: 0.001 }, model).v)).toBeCloseTo(380, 2);
    }
    const [short, medium, long] = (["short", "medium", "long"] as Model[]).map((m) => size(sendingEnd(LONG, m).v));
    expect(Math.abs(medium - long)).toBeLessThan(Math.abs(short - long) / 5);
  });

  it("raises the voltage at an open end as in exercise 3 of the fundamentals", () => {
    // X = 60 ohm, B = 760 uS, 380 kV at the start: 388.9 kV at the open end.
    const open = { ...LINE, v: 388.9, mw: 0, pf: 1, km: 1, r: 0, x: 60, b: 760 };
    const s = sendingEnd(open, "medium");
    expect(size(s.v)).toBeCloseTo(380, 1);
    expect(s.efficiency).toBeNull();
    expect(s.regulation).toBeCloseTo(0, 10);
    expect(s.mvar).toBeLessThan(-100);
  });

  it("is a network whose load has the voltage of the question", () => {
    for (const input of [LINE, LONG]) {
      const net = twoBuses(input);
      const [branch] = net.branches;
      const { i } = loadOf(input);
      // From the load at 1 pu back to the sending end, with the values of the network alone.
      const load = scale(i, (Math.sqrt(3) * input.v) / 1000 / net.base_mva);
      const end = c((net.shunts[0]?.g_mw ?? 0) / net.base_mva, (branch.b_pu ?? 0) / 2);
      const v = add(c(1), mul(c(branch.r_pu, branch.x_pu), add(load, end)));
      expect(size(v)).toBeCloseTo(net.generators[0].vm_setpoint_pu!, 10);
    }
  });
});
