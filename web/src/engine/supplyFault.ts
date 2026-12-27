import { resistance20, type Metal } from "./voltageDrop";

/** Short-circuit currents behind a distribution transformer and at the end of a cable, after IEC 60909-0. */
export interface SupplyInput {
  /** Rated voltage at the low side, V, between lines. */
  v: number;
  /** Short-circuit power of the grid at the high side, MVA. */
  gridMva: number;
  /** Transformer: rated power in kVA, short-circuit voltage in percent, load losses in kW. */
  kva: number;
  uk: number;
  pk: number;
  metal: Metal;
  /** Cable: length in m, cross-section in mm², reactance in Ω/km. */
  length: number;
  area: number;
  x: number;
  /** Temperature of the conductor at the end of the fault, °C, for the smallest current. */
  hot: number;
  /** Tolerance of the low voltage, percent. */
  tolerance: 6 | 10;
}

export interface Impedance {
  r: number;
  x: number;
}

export interface FaultAt {
  z: Impedance;
  /** Initial symmetrical current of a three-phase fault, kA. */
  three: number;
  /** Between two phases, kA. */
  two: number;
  /** Highest instantaneous value of the three-phase fault, kA, and its factor κ. */
  peak: number;
  kappa: number;
}

export interface Case {
  /** Voltage factor at the fault. */
  c: number;
  /** Correction of the transformer impedance. */
  kt: number;
  /** Ω at the low side. */
  grid: Impedance;
  transformer: Impedance;
  cable: Impedance;
  start: FaultAt;
  end: FaultAt;
}

const plus = (a: Impedance, b: Impedance): Impedance => ({ r: a.r + b.r, x: a.x + b.x });
const times = (a: Impedance, k: number): Impedance => ({ r: a.r * k, x: a.x * k });
export const size = (z: Impedance) => Math.hypot(z.r, z.x);

/** Impedance of the transformer from its plate, Ω at the low side, or null when the losses do not fit the short-circuit voltage. */
export function transformerOf({ v, kva, uk, pk }: Pick<SupplyInput, "v" | "kva" | "uk" | "pk">): Impedance | null {
  const base = v ** 2 / (1000 * kva);
  const [z, r] = [(uk / 100) * base, (pk / kva) * base];
  return r < z ? { r, x: Math.sqrt(z ** 2 - r ** 2) } : null;
}

function faultAt(z: Impedance, c: number, v: number): FaultAt {
  const three = (c * v) / (Math.sqrt(3) * size(z)) / 1000;
  const kappa = 1.02 + 0.98 * Math.exp((-3 * z.r) / z.x);
  return { z, three, two: (three * Math.sqrt(3)) / 2, peak: kappa * Math.SQRT2 * three, kappa };
}

export interface SupplyFault {
  largest: Case;
  smallest: Case;
}

export function supplyFault(s: SupplyInput): SupplyFault | null {
  const own = transformerOf(s);
  if (!own) return null;
  const cMax = s.tolerance === 6 ? 1.05 : 1.1;
  const cMin = s.tolerance === 6 ? 0.95 : 0.9;
  const of = (largest: boolean): Case => {
    // The voltage factor of the grid is that of medium voltage: 1.1 for the largest current, 1 for the smallest.
    const zGrid = ((largest ? 1.1 : 1) * s.v ** 2) / (s.gridMva * 1e6);
    const x = zGrid / Math.sqrt(1.01);
    const grid = { r: 0.1 * x, x };
    const kt = largest ? (0.95 * cMax) / (1 + (0.6 * own.x * 1000 * s.kva) / s.v ** 2) : 1;
    const transformer = times(own, kt);
    const km = s.length / 1000;
    const cable = { r: resistance20(s.metal, s.area) * km * (largest ? 1 : 1 + 0.004 * (s.hot - 20)), x: s.x * km };
    const c = largest ? cMax : cMin;
    const start = plus(grid, transformer);
    return { c, kt, grid, transformer, cable, start: faultAt(start, c, s.v), end: faultAt(plus(start, cable), c, s.v) };
  };
  return { largest: of(true), smallest: of(false) };
}
