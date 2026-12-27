import { describe, expect, it } from "vitest";
import { size, supplyFault, transformerOf, type SupplyInput } from "./supplyFault";

const START: SupplyInput = { v: 400, gridMva: 500, kva: 630, uk: 4, pk: 4.6, metal: "cu", length: 50, area: 95, x: 0.08, hot: 160, tolerance: 6 };

/**
 * pandapower 3.5.6, calc_sc for a 10 kV grid with R/X = 0.1, the transformer and the line, with topology="radial":
 * ikss and ip in kA of the largest three-phase fault and ikss of the smallest two-phase fault, at the start and the end of the cable.
 */
const CASES: [SupplyInput, start: number[], end: number[]][] = [
  [START, [23.656042, 53.076338, 18.133857], [13.340028, 20.841629, 8.568948]],
  // Two cables of 240 mm² beside each other: half the length.
  [{ v: 400, gridMva: 250, kva: 1000, uk: 6, pk: 10.5, metal: "cu", length: 60, area: 240, x: 0.08, hot: 250, tolerance: 10 }, [24.448252, 55.466024, 17.581117], [15.583222, 28.638082, 9.901884]],
  [{ v: 690, gridMva: 100, kva: 2500, uk: 6, pk: 22, metal: "al", length: 200, area: 95, x: 0.08, hot: 20, tolerance: 10 }, [26.141388, 62.009342, 19.186084], [5.937003, 8.582753, 4.224452]],
  [{ v: 400, gridMva: 1000, kva: 100, uk: 4, pk: 1.25, metal: "cu", length: 30, area: 16, x: 0.08, hot: 160, tolerance: 6 }, [3.874286, 7.594017, 2.961521], [2.952359, 4.556763, 1.952912]],
];

describe("short circuit behind a transformer", () => {
  it("gives the currents of pandapower's IEC 60909 calculation", () => {
    for (const [input, start, end] of CASES) {
      const { largest, smallest } = supplyFault(input)!;
      const got = [largest.start.three, largest.start.peak, smallest.start.two, largest.end.three, largest.end.peak, smallest.end.two];
      [...start, ...end].forEach((want, i) => expect(got[i] / want, `${input.kva} kVA, ${i}`).toBeCloseTo(1, 5));
    }
  });

  it("comes close to rated current over short-circuit voltage with a strong grid", () => {
    const rated = 630 / (Math.sqrt(3) * 0.4);
    const { smallest } = supplyFault({ ...START, gridMva: 1e9, length: 0 })!;
    expect((1000 * smallest.start.three) / smallest.c / (rated / 0.04)).toBeCloseTo(1, 6);
    expect(smallest.end.three).toBe(smallest.start.three);
  });

  it("has a smaller current at the end of a longer cable, and refuses losses that do not fit", () => {
    const at = (length: number) => supplyFault({ ...START, length })!.largest.end.three;
    expect(at(10)).toBeGreaterThan(at(20));
    expect(size(transformerOf(START)!)).toBeCloseTo((0.04 * 400 ** 2) / 630_000, 12);
    expect(supplyFault({ ...START, pk: 30 })).toBeNull();
  });
});
