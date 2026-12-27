import { describe, expect, it } from "vitest";
import { abs, add, c, conj, div, mul, polar, sub } from "../learn/physics";
import { powerOf, powerOfImpedance } from "./threePhase";

describe("three-phase power", () => {
  it("gives the answers of the published examples", () => {
    // Fiore, AC Electrical Circuit Analysis, section 9.3, examples 1 to 5: a generator with this line voltage, and the load.
    const line = Math.sqrt(3);
    const one = powerOfImpedance(120, 50, 0, true);
    expect(one.amps).toBeCloseTo(4.157, 3);
    expect(one.delta!.i).toBeCloseTo(2.4, 9);
    expect(1000 * one.kw).toBeCloseTo(864, 6);
    const two = powerOfImpedance(220 * line, 100, 0, false);
    expect(two.amps).toBeCloseTo(2.2, 9);
    expect(1000 * two.kw).toBeCloseTo(1452, 6);
    const three = powerOfImpedance(240 * line, 40, 30, false);
    expect(three.amps).toBeCloseTo(4.8, 9);
    expect(1000 * three.kw).toBeCloseTo(2764.8, 6); // printed as 2765
    expect(1000 * three.kva).toBeCloseTo(3456, 6);
    const four = powerOfImpedance(230, 200, 0, false);
    expect(four.star.v).toBeCloseTo(132.8, 1);
    expect(four.amps).toBeCloseTo(0.664, 3);
    expect(Math.abs(1000 * four.kw - 264)).toBeLessThan(0.6); // printed as 264
    const five = powerOfImpedance(100 * line, 50 * 0.8, 50 * 0.6, true);
    expect(five.delta!.i).toBeCloseTo(3.464, 3);
    expect(five.amps).toBeCloseTo(6, 9);
    expect(1000 * five.kw).toBeCloseTo(1440, 6);
  });

  it("agrees with phasors of the three phases, in star and in delta", () => {
    for (const [v, r, x] of [[400, 12, 9], [10_000, 80, -35], [690, 0.4, 1.1]]) {
      const [a, b, d] = [0, -120, 120].map((deg) => polar(v / Math.sqrt(3), deg));
      const z = c(r, x);
      for (const delta of [false, true]) {
        const i = delta ? add(div(sub(a, b), z), div(sub(a, d), z)) : div(a, z);
        const s = mul(a, conj(i));
        const p = powerOfImpedance(v, r, x, delta);
        expect(p.amps / abs(i)).toBeCloseTo(1, 10);
        expect((1000 * p.kw) / (3 * s.re)).toBeCloseTo(1, 10);
        expect((1000 * p.kvar) / (3 * s.im)).toBeCloseTo(1, 10);
        const same = delta ? p.delta! : p.star;
        expect(same.r).toBeCloseTo(r, 9);
        expect(same.x).toBeCloseTo(x, 9);
      }
    }
  });

  it("gives the same load from its current, its active and its apparent power", () => {
    for (const phases of [1, 3] as const) {
      const p = powerOf({ v: 230, load: 7.5, known: "kw", pf: 0.82, leading: true, phases });
      expect(p.kvar).toBeLessThan(0);
      for (const [known, load] of [["a", p.amps], ["kva", p.kva]] as const) {
        const q = powerOf({ v: 230, load, known, pf: 0.82, leading: true, phases });
        expect([q.kw, q.kvar, q.kva, q.amps].map((n, i) => n / [p.kw, p.kvar, p.kva, p.amps][i])).toEqual([1, 1, 1, 1].map((n) => expect.closeTo(n, 12)));
      }
      const parts = phases * p.star.i ** 2;
      expect((parts * p.star.r) / 1000).toBeCloseTo(p.kw, 10);
      expect((parts * p.star.x) / 1000).toBeCloseTo(p.kvar, 10);
    }
  });
});
