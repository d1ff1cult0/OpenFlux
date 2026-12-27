import { describe, expect, it } from "vitest";
import { firstSlope, overTime, relief, response, settled, type Grid } from "./frequency";

const REST = { inertia: 5, governor: 0.2, turbine: 0.5 };
/** engineeringdevotion.com, chapter 33, worked example 1. */
const TWO: Grid = { hz: 50, units: [{ rated: 100, output: 50, droop: 4 }, { rated: 200, output: 100, droop: 5 }], change: 30, damping: 0, ...REST };
/** The same, example 2: 2000 MW on governors that give 1000 MW. */
const AREA: Grid = { hz: 50, units: [{ rated: 2000, output: 1000, droop: 4 }], change: 50, damping: 1, ...REST };
/** TIJER 4 (2017) 8, 1708005: 250 MW, R = 0.05, D = 0.8, H = 5 s, 50 MW more load; deviation = -0.2 (0.1 s² + 0.7 s + 1) / (s³ + 7.08 s² + 10.56 s + 20.8) per unit. */
const STEP: Grid = { hz: 50, units: [{ rated: 250, output: 100, droop: 5 }], change: 50, damping: 2, ...REST };
const NADIR = [1.222, -0.0148848];
const STEPS = [[0.5, -0.0092615], [1, -0.0143897], [2, -0.011311], [5, -0.0101934], [10, -0.009588], [20, -0.0096154]];

describe("frequency after a change of the load", () => {
  it("shares it as in the published examples", () => {
    expect(TWO.units.map((u) => response(u, 50))).toEqual([50, 80]);
    const two = settled(TWO)!;
    expect(two.df).toBeCloseTo(-0.2308, 4);
    expect(two.more[0]).toBeCloseTo(11.54, 2);
    expect(two.more[1]).toBeCloseTo(18.46, 2);
    expect(relief(AREA)).toBeCloseTo(20, 10);
    const area = settled(AREA)!;
    expect(area.df).toBeCloseTo(-0.04902, 5);
    expect(area.relief + area.more[0]).toBeCloseTo(50, 6);
  });

  it("goes through the values of the published transfer function, by SciPy", () => {
    // 2 % of 100 MW is 0.8 % of 250 MW, so D is 0.8 per unit.
    const at = overTime(STEP, 20, 2000);
    STEPS.forEach(([t, pu]) => expect(at[Math.round(t * 100)].df / 50, `${t} s`).toBeCloseTo(pu, 6));
    const lowest = at.reduce((a, b) => (b.df < a.df ? b : a));
    expect(lowest.df / 50).toBeCloseTo(NADIR[1], 6);
    expect(Math.abs(lowest.t - NADIR[0])).toBeLessThan(0.011);
    expect(settled(STEP)!.df / 50).toBeCloseTo(-0.2 / 20.8, 8);
  });

  it("starts at the slope of the inertia", () => {
    const [, next] = overTime(TWO, 0.01, 1);
    expect(next.df / 0.01 / firstSlope(TWO)).toBeCloseTo(1, 3);
    expect(firstSlope(TWO)).toBeCloseTo(-0.5, 10);
  });

  it("stops at the rated power, and leaves the rest to the others", () => {
    const g: Grid = { ...TWO, units: [{ rated: 100, output: 95, droop: 4 }, TWO.units[1]] };
    const s = settled(g)!;
    expect(s.more[0]).toBeCloseTo(5, 6);
    expect(s.more[1]).toBeCloseTo(25, 6);
    expect(s.limited).toEqual([true, false]);
    expect(overTime(g, 60).at(-1)!.df).toBeCloseTo(s.df, 3);
    expect(settled({ ...TWO, change: 151 })).toBeNull();
    expect(settled({ ...TWO, change: -151 })).toBeNull();
    // Less load: the same the other way.
    expect(settled({ ...TWO, change: -30 })!.df).toBeCloseTo(0.2308, 4);
  });
});
