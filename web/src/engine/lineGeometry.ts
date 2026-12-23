/** Series impedance and capacitance of an overhead line, from where its conductors hang. */

import { add, c, div, mul, scale, type C } from "../learn/physics";

export interface Position {
  /** Metres from the middle of the tower. */
  x: number;
  /** Mean height above the ground, metres. */
  h: number;
}

export interface Conductor {
  /** Outer diameter, mm. */
  diameter: number;
  /** Geometric mean radius, mm. */
  gmr: number;
  /** Ohm per km. */
  r: number;
}

export interface LineGeometry {
  phases: [Position, Position, Position];
  /** Conductor of the phases; every phase has `bundle` of them on a circle, neighbours `spacing` mm apart. */
  conductor: Conductor;
  bundle: number;
  spacing: number;
  earthWires: Position[];
  earthConductor: Conductor;
  hz: number;
  /** Resistivity of the ground, ohm metre. */
  soil: number;
}

export interface LineParameters {
  /** Ohm per km, between the phases, with the earth wires taken out. */
  z: C[][];
  /** nF per km. */
  capacitance: number[][];
  /** Ohm per km, positive and zero sequence of the line with its phases transposed. */
  z1: C;
  z0: C;
  c1: number;
  c0: number;
  /** Geometric mean distance of the phases, m, and what the short formulas make of it: ohm and nF per km. */
  gmd: number;
  gmrBundle: number;
  radiusBundle: number;
  x1Short: number;
  c1Short: number;
}

/** Vacuum permittivity, F/m; that of air is 0.06 % higher. */
export const EPSILON = 8.8541878128e-12;

/** Radius, or GMR, of the single conductor that a bundle is equal to. `spacing` is that of neighbours, on a circle. */
export function bundled(radius: number, count: number, spacing: number): number {
  if (count === 1) return radius;
  const circle = spacing / (2 * Math.sin(Math.PI / count));
  return (count * radius * circle ** (count - 1)) ** (1 / count);
}

/** Takes the rows and columns from `keep` on out of a matrix, for conductors at zero voltage (Kron reduction). */
export function reduce(matrix: C[][], keep: number): C[][] {
  let m = matrix;
  while (m.length > keep) {
    const last = m.length - 1;
    const pivot = m[last][last];
    m = m.slice(0, last).map((row) => row.slice(0, last).map((value, j) => add(value, scale(div(mul(row[last], m[last][j]), pivot), -1))));
  }
  return m;
}

function inverse(matrix: number[][]): number[][] {
  const n = matrix.length;
  const m = matrix.map((row, i) => [...row, ...row.map((_, j) => (i === j ? 1 : 0))]);
  for (let k = 0; k < n; k++) {
    // Potential coefficients form a positive definite matrix, so no pivoting is needed.
    const pivot = m[k][k];
    m[k] = m[k].map((v) => v / pivot);
    for (let i = 0; i < n; i++) if (i !== k) m[i] = m[i].map((v, j) => v - m[i][k] * m[k][j]);
  }
  return m.map((row) => row.slice(n));
}

/** What is wrong with the positions, or null. */
export function misplaced({ phases, conductor, bundle, spacing, earthWires, earthConductor }: LineGeometry): string | null {
  const names = ["Phase a", "Phase b", "Phase c", "Earth wire 1", "Earth wire 2"];
  const all = [...phases, ...earthWires];
  // Radius of what hangs at each position, m.
  const reach = all.map((_, i) => (i < 3 ? conductor.diameter / 2 + (bundle > 1 ? spacing / (2 * Math.sin(Math.PI / bundle)) : 0) : earthConductor.diameter / 2) / 1000);
  for (let i = 0; i < all.length; i++) {
    if (all[i].h <= reach[i]) return `${names[i]} must hang above the ground.`;
    for (let j = 0; j < i; j++) if (Math.hypot(all[i].x - all[j].x, all[i].h - all[j].h) <= reach[i] + reach[j]) return `${names[j]} and ${names[i].toLowerCase()} touch.`;
  }
  if (bundle > 1 && spacing <= conductor.diameter) return "The conductors of a bundle touch.";
  if (conductor.gmr > conductor.diameter / 2 || earthConductor.gmr > earthConductor.diameter / 2) return "A GMR cannot be larger than the radius of the conductor.";
  return null;
}

/**
 * Impedances with the ground as return, after Carson, with the first terms of his series (Kersting's
 * "modified Carson's equations"), and capacitances with the images of the conductors in the ground.
 */
export function lineParameters(line: LineGeometry): LineParameters {
  const { phases, conductor, bundle, spacing, earthWires, earthConductor, hz, soil } = line;
  const all = [...phases, ...earthWires];
  const gmrBundle = bundled(conductor.gmr, bundle, spacing) / 1000;
  const radiusBundle = bundled(conductor.diameter / 2, bundle, spacing) / 1000;
  const omega = 2 * Math.PI * hz;
  // Ohm per km: resistance of the ground, and the reactance per unit of the logarithm.
  const ground = (Math.PI ** 2 * hz) / 1e4;
  const k = omega * 2e-4;
  const depth = 658.87 * Math.sqrt(soil / hz);
  const apart = (a: Position, b: Position) => Math.hypot(a.x - b.x, a.h - b.h);

  const z = reduce(
    all.map((a, i) =>
      all.map((b, j) => {
        if (i !== j) return c(ground, k * Math.log(depth / apart(a, b)));
        const [r, gmr] = i < 3 ? [conductor.r / bundle, gmrBundle] : [earthConductor.r, earthConductor.gmr / 1000];
        return c(r + ground, k * Math.log(depth / gmr));
      }),
    ),
    3,
  );
  // km per F, with the earth wires at zero voltage.
  const potential = all.map((a, i) =>
    all.map((b, j) => {
      const own = i < 3 ? radiusBundle : earthConductor.diameter / 2000;
      return c(Math.log(Math.hypot(a.x - b.x, a.h + b.h) / (i === j ? own : apart(a, b))) / (2 * Math.PI * EPSILON * 1000));
    }),
  );
  const capacitance = inverse(reduce(potential, 3).map((row) => row.map((v) => v.re))).map((row) => row.map((v) => v * 1e9));

  const own = scale(add(add(z[0][0], z[1][1]), z[2][2]), 1 / 3);
  const mutual = scale(add(add(z[0][1], z[1][2]), z[0][2]), 1 / 3);
  const cOwn = (capacitance[0][0] + capacitance[1][1] + capacitance[2][2]) / 3;
  const cMutual = (capacitance[0][1] + capacitance[1][2] + capacitance[0][2]) / 3;
  const gmd = Math.cbrt(apart(phases[0], phases[1]) * apart(phases[1], phases[2]) * apart(phases[0], phases[2]));
  return {
    z,
    capacitance,
    z1: add(own, scale(mutual, -1)),
    z0: add(own, scale(mutual, 2)),
    c1: cOwn - cMutual,
    c0: cOwn + 2 * cMutual,
    gmd,
    gmrBundle,
    radiusBundle,
    x1Short: k * Math.log(gmd / gmrBundle),
    c1Short: (2 * Math.PI * EPSILON * 1e12) / Math.log(gmd / radiusBundle),
  };
}

/** Surge impedance, ohm, of the positive sequence without losses. */
export const surgeImpedance = (x: number, nf: number, hz: number) => Math.sqrt(x / (2 * Math.PI * hz * nf * 1e-9));

const FOOT = 0.3048;
const MILE = 1.609344;
const INCH = 25.4;

/**
 * Configuration 601 of the IEEE 13-node test feeder: conductors ACSR 556.5 26/7 with a 4/0 6/1 neutral on pole
 * arrangement 500. The published impedances of this line are in the tests.
 */
export const IEEE_13_NODE: LineGeometry = {
  phases: [
    { x: 2.5 * FOOT, h: 29 * FOOT },
    { x: 0, h: 29 * FOOT },
    { x: 7 * FOOT, h: 29 * FOOT },
  ],
  conductor: { diameter: 0.927 * INCH, gmr: 31.3 * FOOT, r: 0.1859 / MILE },
  bundle: 1,
  spacing: 400,
  earthWires: [{ x: 4 * FOOT, h: 25 * FOOT }],
  earthConductor: { diameter: 0.563 * INCH, gmr: 8.14 * FOOT, r: 0.592 / MILE },
  hz: 60,
  soil: 100,
};
