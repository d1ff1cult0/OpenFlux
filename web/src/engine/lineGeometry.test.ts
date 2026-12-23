import { describe, expect, it } from "vitest";
import { bundled, IEEE_13_NODE, lineParameters, misplaced, surgeImpedance, type LineGeometry } from "./lineGeometry";

const MILE = 1.609344;

/** R, X in ohm per mile and B in µS per mile of the IEEE 13-node test feeder: aa, ab, ac, bb, bc, cc. */
const PUBLISHED = {
  "601": {
    r: [0.3465, 0.156, 0.158, 0.3375, 0.1535, 0.3414],
    x: [1.0179, 0.5017, 0.4236, 1.0478, 0.3849, 1.0348],
    b: [6.2998, -1.9958, -1.2595, 5.9597, -0.7417, 5.6386],
  },
  "602": {
    r: [0.7526, 0.158, 0.156, 0.7475, 0.1535, 0.7436],
    x: [1.1814, 0.4236, 0.5017, 1.1983, 0.3849, 1.2112],
  },
};
const CELLS = [
  [0, 0],
  [0, 1],
  [0, 2],
  [1, 1],
  [1, 2],
  [2, 2],
];

describe("line parameters from the geometry", () => {
  const [a, b, phaseC] = IEEE_13_NODE.phases;
  const lines: Record<keyof typeof PUBLISHED, LineGeometry> = {
    "601": IEEE_13_NODE,
    // The same pole with b and c changed over, and the conductor of the neutral for the phases as well.
    "602": { ...IEEE_13_NODE, phases: [a, phaseC, b], conductor: IEEE_13_NODE.earthConductor },
  };

  it.each(["601", "602"] as const)("gives the published impedances of configuration %s of the IEEE 13-node feeder", (name) => {
    const { z } = lineParameters(lines[name]);
    CELLS.forEach(([i, j], k) => {
      expect(Math.abs(z[i][j].re * MILE - PUBLISHED[name].r[k])).toBeLessThan(1e-4);
      expect(Math.abs(z[i][j].im * MILE - PUBLISHED[name].x[k])).toBeLessThan(1e-4);
      expect(z[j][i]).toEqual(z[i][j]);
    });
  });

  it("gives the published susceptances of configuration 601", () => {
    // All of them differ by about 0.005 µS per mile, 0.1 % of the values of a phase itself.
    const { capacitance } = lineParameters(IEEE_13_NODE);
    CELLS.forEach(([i, j], k) => {
      const susceptance = 2 * Math.PI * 60 * 1e-3 * MILE * capacitance[i][j];
      expect(Math.abs(susceptance - PUBLISHED["601"].b[k])).toBeLessThan(0.01);
    });
  });

  const triangle: LineGeometry = {
    phases: [
      { x: -4, h: 1000 },
      { x: 4, h: 1000 },
      { x: 0, h: 1000 + 4 * Math.sqrt(3) },
    ],
    conductor: { diameter: 28, gmr: 11.3, r: 0.07 },
    bundle: 2,
    spacing: 400,
    earthWires: [],
    earthConductor: { diameter: 12, gmr: 4, r: 0.6 },
    hz: 50,
    soil: 100,
  };

  it("comes down to the short formulas for a high, symmetrical line without earth wires", () => {
    const line = lineParameters(triangle);
    expect(line.gmd).toBeCloseTo(8, 9);
    expect(line.gmrBundle).toBeCloseTo(Math.sqrt(0.0113 * 0.4), 12);
    expect(line.x1Short).toBeCloseTo(2 * Math.PI * 50 * 2e-4 * Math.log(8 / line.gmrBundle), 12);
    expect(line.z1.im).toBeCloseTo(line.x1Short, 9);
    expect(line.z1.re).toBeCloseTo(0.035, 9);
    expect(line.c1).toBeCloseTo(line.c1Short, 3);
    // Without losses and at this height, both waves travel with nearly the speed of light.
    expect(surgeImpedance(line.x1Short, line.c1Short, 50)).toBeCloseTo(59.9585 * Math.sqrt(Math.log(8 / line.gmrBundle) * Math.log(8 / line.radiusBundle)), 1);
  });

  it("makes one conductor of a bundle", () => {
    expect(bundled(10, 1, 400)).toBe(10);
    expect(bundled(10, 2, 400)).toBeCloseTo(Math.sqrt(10 * 400), 9);
    expect(bundled(10, 3, 400)).toBeCloseTo(Math.cbrt(10 * 400 ** 2), 9);
    expect(bundled(10, 4, 400)).toBeCloseTo((10 * 400 ** 3 * Math.SQRT2) ** (1 / 4), 9);
  });

  it("lowers the zero sequence with earth wires, and leaves the positive one nearly alone", () => {
    const [without, withWire] = [triangle, { ...triangle, earthWires: [{ x: 0, h: 1012 }], earthConductor: { diameter: 22, gmr: 8.9, r: 0.12 } }].map(lineParameters);
    expect(withWire.z0.im).toBeLessThan(0.8 * without.z0.im);
    expect(withWire.c0).toBeGreaterThan(without.c0);
    expect(Math.abs(withWire.z1.im / without.z1.im - 1)).toBeLessThan(0.01);
  });

  it("says what cannot hang like that", () => {
    expect(misplaced(IEEE_13_NODE)).toBeNull();
    expect(misplaced({ ...triangle, phases: [{ x: 0, h: 0 }, ...triangle.phases.slice(1)] as LineGeometry["phases"] })).toBe("Phase a must hang above the ground.");
    expect(misplaced({ ...triangle, phases: [triangle.phases[1], ...triangle.phases.slice(1)] as LineGeometry["phases"] })).toBe("Phase a and phase b touch.");
    expect(misplaced({ ...triangle, earthWires: [triangle.phases[2]] })).toBe("Phase c and earth wire 1 touch.");
    expect(misplaced({ ...triangle, spacing: 20 })).toBe("The conductors of a bundle touch.");
    expect(misplaced({ ...triangle, conductor: { diameter: 20, gmr: 11, r: 0.1 } })).toMatch(/GMR/);
  });
});
