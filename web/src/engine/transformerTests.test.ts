import { describe, expect, it } from "vitest";
import { add, c, div, mul, scale, abs, type C } from "../learn/physics";
import { baseOhm, bestShare, circuitAt, impossible, ratedCurrent, underLoad, type TestInput } from "./transformerTests";

/** Example 2 of Al-Mustaqbal University, "Testing in Transformers" (2024). */
const SMALL: TestInput = { kva: 4, high: 400, low: 200, phases: 1, openV: 200, openI: 1, openP: 100, shortV: 15, shortI: 10, shortP: 85 };
/** University of Ottawa, ELG4125: three phases, with only a short-circuit test. */
const THREE: TestInput = { kva: 75, high: 34500, low: 277 * Math.sqrt(3), phases: 3, openV: 480, openI: 2, openP: 400, shortV: 2010, shortI: 1.26, shortP: 912 };

const near = (got: number, want: number, digits: number) => expect(Math.abs(got - want)).toBeLessThanOrEqual(0.5000001 * 10 ** -digits);

describe("a transformer from its tests", () => {
  it("has the published circuit of two single-phase examples", () => {
    const low = circuitAt(SMALL, "low");
    near(low.rc, 400, 0);
    near(low.xm!, 231, 0);
    near(low.r, 0.21, 2);
    near(low.x, 0.31, 2);
    const high = circuitAt(SMALL, "high");
    near(high.r, 0.85, 2);
    near(high.x, 1.236, 3);
    // Example 1 there: neither test at the rated values.
    const other: TestInput = { kva: 15, high: 440, low: 230, phases: 1, openV: 250, openI: 1.8, openP: 95, shortV: 80, shortI: 12, shortP: 380 };
    const at = circuitAt(other, "low");
    near(at.rc, 658, 0);
    near(at.xm!, 142, 0);
    near(at.r, 0.7211, 4);
    // It prints 2.673 ohm for the reactance at the low side, but 6.122 × 0.5227² is 1.673.
    near(circuitAt(other, "high").r, 2.639, 3);
    near(circuitAt(other, "high").x, 6.122, 3);
  });

  it("has the published circuit of a three-phase example", () => {
    const { r, x } = circuitAt(THREE, "high");
    near(r, 191.48, 2);
    near(x, 900.86, 1);
    near(r / baseOhm(THREE, THREE.high), 0.012, 3);
    near(x / baseOhm(THREE, THREE.high), 0.0568, 4);
  });

  it("draws what the meters showed, when both tests are done on the circuit", () => {
    for (const t of [SMALL, THREE]) {
      const root = Math.sqrt(t.phases);
      const low = circuitAt(t, "low");
      const v = t.openV / root;
      const open = c(v / low.rc, -v / low.xm!);
      expect(abs(open)).toBeCloseTo(t.openI, 9);
      expect(t.phases * v * open.re).toBeCloseTo(t.openP, 9);
      const high = circuitAt(t, "high");
      const through = div(c(t.shortV / root), c(high.r, high.x));
      expect(abs(through)).toBeCloseTo(t.shortI, 9);
      expect((t.shortV / root) * through.re * t.phases).toBeCloseTo(t.shortP, 9);
    }
  });

  it("has the regulation and losses of the circuit in volts and amperes", () => {
    for (const t of [SMALL, THREE])
      for (const load of [{ share: 1, pf: 0.8, leading: false }, { share: 0.6, pf: 0.7, leading: true }, { share: 1.25, pf: 1, leading: false }]) {
        const { r, x, rc } = circuitAt(t, "low");
        const v = t.low / Math.sqrt(t.phases);
        const amps = load.share * ratedCurrent(t, t.low);
        const i: C = scale(c(load.pf, (load.leading ? 1 : -1) * Math.sqrt(1 - load.pf ** 2)), amps);
        const start = add(c(v), mul(i, c(r, x)));
        const p = underLoad(t, load);
        expect(p.regulation).toBeCloseTo(100 * (abs(start) / v - 1), 9);
        expect(p.copper).toBeCloseTo(t.phases * amps ** 2 * r, 6);
        expect(p.iron).toBeCloseTo((t.phases * v ** 2) / rc, 6);
        expect(p.output).toBeCloseTo(t.phases * v * i.re, 6);
      }
  });

  it("is most efficient where both losses are equal", () => {
    const best = bestShare(SMALL);
    const at = (share: number) => underLoad(SMALL, { share, pf: 0.8, leading: false });
    expect(at(best).copper).toBeCloseTo(at(best).iron, 9);
    for (const off of [0.98, 1.02]) expect(at(best * off).efficiency).toBeLessThan(at(best).efficiency);
  });

  it("refuses what cannot be measured", () => {
    expect(impossible(SMALL)).toBeNull();
    expect(impossible(THREE)).toBeNull();
    expect(impossible({ ...SMALL, openP: 201 })).toContain("open-circuit");
    expect(impossible({ ...SMALL, shortP: 151 })).toContain("short-circuit");
    expect(impossible({ ...SMALL, low: 500 })).toContain("high-voltage side");
    expect(circuitAt({ ...SMALL, openP: 200 }, "low").xm).toBeNull();
  });
});
