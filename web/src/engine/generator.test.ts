import { describe, expect, it } from "vitest";
import { capability, excitation, largestEmf, reactiveAt, reactiveRange } from "./generator";

/** Ohms, kV and MW are a system of units of their own, with the voltages between the lines. */
const LINE = Math.sqrt(3);

describe("synchronous generator", () => {
  // A. Stolp, ECE 3600, University of Utah: "Synchronous Generator & Motor Examples".
  it("example 1: 90 kW on a 4 kV bus, 50 ohm, EMF 3 kV per phase", () => {
    const e = 3 * LINE;
    const q = reactiveAt(0.09, e, 4, 50)!;
    expect(1000 * q).toBeCloseTo(85.83, 1);
    expect(excitation(0.09, q, 4, 50).delta).toBeCloseTo(12.5, 1);
    const other = excitation(0.09, 0.045, 4, 50);
    expect((1000 * other.e) / LINE).toBeCloseTo(2713, 0);
    expect(other.delta).toBeCloseTo(13.851, 3);
    // With that EMF, and half the torque.
    const half = reactiveAt(0.045, other.e, 4, 50)!;
    expect(1000 * half).toBeCloseTo(53.23, 1);
    expect(excitation(0.045, half, 4, 50).delta).toBeCloseTo(6.87, 2);
  });

  it("example 2: 120 kW and 160 A at 480 V, with a current that leads or lags", () => {
    const s = LINE * 0.48 * 0.16;
    const q = Math.sqrt(s ** 2 - 0.12 ** 2);
    const [lead, lag] = [excitation(0.12, -q, 0.48, 1.2), excitation(0.12, q, 0.48, 1.2)];
    expect((1000 * lead.e) / LINE).toBeCloseTo(260.28, 1);
    expect(lead.delta).toBeCloseTo(41.718, 2);
    expect((1000 * lag.e) / LINE).toBeCloseTo(399.48, 1);
    expect(lag.delta).toBeCloseTo(25.695, 2);
  });

  it("example 3: 15 MW at 18 kV with an EMF as large as the voltage", () => {
    expect(excitation(15, reactiveAt(15, 18, 18, 6)!, 18, 6).delta).toBeCloseTo(16.13, 2);
    expect(reactiveAt(55, 18, 18, 6)).toBeNull();
  });

  const machine = { mva: 100, kv: 13.8, pf: 0.85, xs: 1.8, turbine: 85, angle: 70 };

  it("stator and field reach their limits together at the rated point", () => {
    const q = Math.sqrt(1 - 0.85 ** 2);
    expect(reactiveAt(0.85, largestEmf(machine), 1, 1.8)).toBeCloseTo(q, 9);
    expect(reactiveRange(machine, 0.849, 1)!.maxBy).toBe("field");
    expect(reactiveRange(machine, 0.851, 1)!.maxBy).toBe("stator");
  });

  it("every point on the edge is exactly at the limit named", () => {
    for (const v of [0.95, 1, 1.05]) {
      const edge = capability(machine, v);
      expect(edge.length).toBe(241);
      for (const { p, range } of edge) {
        for (const [q, by] of [[range.max, range.maxBy], [range.min, range.minBy]] as const) {
          const at = excitation(p, q, v, machine.xs);
          expect(Math.hypot(p, q) / v).toBeLessThan(1 + 1e-9);
          expect(at.e).toBeLessThan(largestEmf(machine) + 1e-9);
          if (p > 0) expect(at.delta).toBeLessThan(70 + 1e-6);
          if (by === "stator") expect(Math.hypot(p, q) / v).toBeCloseTo(1, 9);
          if (by === "field") expect(at.e).toBeCloseTo(largestEmf(machine), 9);
          if (by === "angle" && p > 0) expect(at.delta).toBeCloseTo(70, 6);
        }
      }
    }
  });

  it("gives nothing where nothing is possible", () => {
    expect(reactiveRange(machine, 1.01, 1)).toBeNull();
    // At a power factor of 1 and a small angle the field cannot hold the full load.
    expect(reactiveRange({ pf: 1, xs: 1.8, angle: 30 }, 0.99, 1)).toBeNull();
  });
});
