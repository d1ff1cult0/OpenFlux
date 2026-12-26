import { describe, expect, it } from "vitest";
import { abs, add, c, conj, div, mul, polar, scale, sub, type C } from "../learn/physics";
import { correct, type LoadInput } from "./powerFactor";

const LOADS: LoadInput[] = [
  { kw: 100, v: 400, now: 0.75, target: 0.95, hz: 50, phases: 3 },
  { kw: 4, v: 120, now: 0.8, target: 0.95, hz: 60, phases: 1 },
  { kw: 2500, v: 10000, now: 0.62, target: 1, hz: 50, phases: 3 },
];

/** Currents in the lines, A, with capacitors of `uf` in delta or star beside a load of a constant current; phasors only. */
function lineCurrents(load: LoadInput, uf: number, star: boolean): { i: C; s: C } {
  const y = c(0, 2 * Math.PI * load.hz * uf * 1e-6);
  if (load.phases === 1) {
    const i = add(c((1000 * load.kw) / load.v, (-1000 * load.kw * Math.tan(Math.acos(load.now))) / load.v), scale(y, load.v));
    return { i, s: scale(conj(i), load.v) };
  }
  const [a, b, third] = [0, -120, 120].map((deg) => polar(load.v / Math.sqrt(3), deg));
  const s = scale(c(1, Math.tan(Math.acos(load.now))), (1000 * load.kw) / 3);
  const own = conj(div(s, a));
  const capacitors = star ? mul(y, a) : add(mul(y, sub(a, b)), mul(y, sub(a, third)));
  const i = add(own, capacitors);
  return { i, s: scale(mul(a, conj(i)), 3) };
}

describe("power factor correction", () => {
  it("gives the answers of a published example", () => {
    // Fiore, AC Electrical Circuit Analysis, example 9.4.1: 1134 W at 207.8 V and 60 Hz, three phases, to 1.
    const r = correct({ kw: 1.134, v: 207.8, now: 0.9357, target: 1, hz: 60, phases: 3 });
    expect(Math.abs(1000 * r.before.kvar - 427.6)).toBeLessThan(0.5);
    expect(Math.abs(r.before.amps / Math.sqrt(3) - 1.944)).toBeLessThan(0.002);
    expect(Math.abs(r.delta - 8.75)).toBeLessThan(0.01);
  });

  it("gives the wanted power factor when the capacitors are connected", () => {
    for (const load of LOADS) {
      const r = correct(load);
      for (const [uf, star] of [[r.delta, false], ...(r.star ? [[r.star, true]] : [])] as [number, boolean][]) {
        const { i, s } = lineCurrents(load, uf, star);
        expect(s.re / abs(s)).toBeCloseTo(load.target, 9);
        expect(s.re / 1000).toBeCloseTo(load.kw, 6);
        expect(abs(i)).toBeCloseTo(r.after.amps, 6);
      }
      expect(r.kvar).toBeCloseTo(r.before.kvar - r.after.kvar, 9);
    }
  });

  it("does nothing if the power factor is already right", () => {
    const r = correct({ ...LOADS[0], target: 0.75 });
    expect(r.kvar).toBe(0);
    expect(r.lossesSaved).toBeCloseTo(0, 12);
  });
});
