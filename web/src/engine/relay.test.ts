import { describe, expect, it } from "vitest";
import { CURVES, grade, tripTime, type CurveId, type GradingInput } from "./relay";

const MULTIPLES = [1.5, 2, 3, 4, 5, 6, 7, 8, 9];

/** GE Multilin, F60 instruction manual, tables 5-15 and 5-17: trip times in seconds with a multiplier of 1. */
const PUBLISHED: Partial<Record<CurveId, number[]>> = {
  si: [17.194, 10.029, 6.302, 4.98, 4.28, 3.837, 3.528, 3.297, 3.116],
  vi: [27, 13.5, 6.75, 4.5, 3.375, 2.7, 2.25, 1.929, 1.688],
  ei: [64, 26.667, 10, 5.333, 3.333, 2.286, 1.667, 1.27, 1],
  mi: [6.439, 3.803, 2.432, 1.946, 1.688, 1.526, 1.412, 1.327, 1.26],
  uvi: [16.179, 7.028, 2.942, 1.798, 1.308, 1.051, 0.9, 0.802, 0.736],
  uei: [22.682, 9.522, 3.647, 2.002, 1.297, 0.927, 0.709, 0.569, 0.474],
};

const START: GradingInput = { curve1: "si", pickup1: 200, tms1: 0.1, curve2: "si", pickup2: 400, fault: 4000, margin: 0.3 };

describe("overcurrent relays", () => {
  it("trips at the times in the tables of a relay manual", () => {
    for (const [id, times] of Object.entries(PUBLISHED)) times.forEach((t, k) => expect(Math.abs(tripTime(CURVES[id as CurveId], 1, MULTIPLES[k]) - t), `${id} at ${MULTIPLES[k]}`).toBeLessThan(0.00051));
  });

  it("does not trip up to the pick-up current", () => {
    expect(tripTime(CURVES.si, 1, 1)).toBe(Infinity);
    expect(tripTime(CURVES.ei, 1, 0.5)).toBe(Infinity);
  });

  it("keeps the margin at every current, and not with a hundredth less", () => {
    const curves = Object.keys(CURVES) as CurveId[];
    for (const curve1 of curves)
      for (const curve2 of curves)
        for (const [pickup2, fault] of [[200, 900], [400, 4000], [600, 9000]]) {
          const input = { ...START, curve1, curve2, pickup2, fault };
          const r = grade(input)!;
          const gap = (tms: number) => Math.min(...Array.from({ length: 500 }, (_, k) => pickup2 * 1.05 + ((fault - pickup2 * 1.05) * k) / 499).map((i) => tripTime(CURVES[curve2], tms, i / pickup2) - tripTime(CURVES[curve1], 0.1, i / 200)));
          expect(gap(r.tms2), `${curve1} ${curve2} ${pickup2}`).toBeGreaterThan(0.2999);
          expect(gap(r.tms2 - 0.01), `${curve1} ${curve2} ${pickup2}`).toBeLessThan(0.3001);
          expect(r.gap).toBeCloseTo(gap(r.tms2), 2);
        }
  });

  it("has its closest point at the largest fault for two equal curves, and below it for a steep one before a flat one", () => {
    const same = grade(START)!;
    expect(same.closest).toBe(4000);
    expect(same.needed).toBeCloseTo(same.atFault, 12);
    const mixed = grade({ ...START, curve1: "si", curve2: "ei" })!;
    expect(mixed.closest).toBe(4000);
    const steepFirst = grade({ ...START, curve1: "ei", tms1: 1, curve2: "si", pickup2: 220 })!;
    expect(steepFirst.closest).toBeLessThan(4000);
    expect(steepFirst.needed).toBeGreaterThan(steepFirst.atFault);
  });

  it("has no answer when the relays are the wrong way round or the fault is too small", () => {
    expect(grade({ ...START, pickup2: 100 })).toBeNull();
    expect(grade({ ...START, fault: 400 })).toBeNull();
  });
});
