import { abs, add, c, div, mul } from "../learn/physics";

/** A load behind a line, from a source with a constant voltage: the PV curve, its nose, and how far away it is. */

export interface Feeder {
  /** Voltage of the source between lines, kV. */
  kv: number;
  /** Series impedance of the line per phase, ohm. */
  r: number;
  x: number;
  /** Power factor of the load, the same at every load. */
  pf: number;
  leading: boolean;
  /** Capacitors at the load: what they make at the voltage of the source, Mvar. */
  mvar: number;
}

/** What the load sees: a source behind an impedance, with the capacitors in both. */
export interface Source {
  kv: number;
  r: number;
  x: number;
  z: number;
}

/** From this size on, the capacitors and the line resonate at no load. */
export const resonance = (f: Feeder) => f.kv ** 2 / f.x;

export function source(f: Feeder): Source {
  const line = c(f.r, f.x);
  const ratio = add(c(1), mul(c(0, f.mvar / f.kv ** 2), line));
  const z = div(line, ratio);
  return { kv: f.kv / abs(ratio), r: z.re, x: z.im, z: abs(z) };
}

/** Sine of the angle of the load, negative when the current leads. */
const sine = (f: Feeder) => (f.leading ? -1 : 1) * Math.sqrt(1 - f.pf ** 2);
/** R cos φ + X sin φ: the voltage that is lost for each ampere, about. */
const drop = (f: Feeder, s: Source) => s.r * f.pf + s.x * sine(f);

export interface LoadPoint {
  mw: number;
  mvar: number;
  mva: number;
  /** Voltage at the load between lines, kV. */
  kv: number;
}

const point = (f: Feeder, mva: number, kv: number): LoadPoint => ({ mva, mw: mva * f.pf, mvar: mva * sine(f), kv });

/** The largest load with a solution. */
export function nose(f: Feeder): LoadPoint {
  const s = source(f);
  const mva = s.kv ** 2 / (2 * (s.z + drop(f, s)));
  return point(f, mva, Math.sqrt(s.z * mva));
}

/** The two voltages at a load in MW, the high one first; null beyond the nose. */
export function voltages(f: Feeder, mw: number): [number, number] | null {
  const s = source(f);
  const mva = mw / f.pf;
  const middle = s.kv ** 2 / 2 - drop(f, s) * mva;
  const root = middle ** 2 - (s.z * mva) ** 2;
  if (middle < 0 || root < 0) return null;
  const high = middle + Math.sqrt(root);
  // The product of the two is known, and a small difference of large numbers is not needed.
  return [Math.sqrt(high), high ? (s.z * mva) / Math.sqrt(high) : 0];
}

/** The largest load that keeps the voltage at or above `kv`; null if it is lower without any load. */
export function loadAtVoltage(f: Feeder, kv: number): LoadPoint | null {
  const s = source(f);
  const top = nose(f);
  if (kv > s.kv) return null;
  if (kv <= top.kv) return top;
  const b = kv ** 2 * drop(f, s);
  const mva = (Math.sqrt(b ** 2 + s.z ** 2 * kv ** 2 * (s.kv ** 2 - kv ** 2)) - b) / s.z ** 2;
  return point(f, mva, kv);
}

/** Current in the line in kA, and what it loses in MW, for a load and its voltage. */
export function lineAt(f: Feeder, p: LoadPoint): { ka: number; lossMw: number } {
  const made = f.mvar * (p.kv / f.kv) ** 2;
  const ka = Math.hypot(p.mw, p.mvar - made) / (Math.sqrt(3) * p.kv);
  return { ka, lossMw: 3 * ka ** 2 * f.r };
}

/** Points along the whole curve, from no load over the nose to a short circuit. */
export function curve(f: Feeder, n = 120): { mw: number; kv: number }[] {
  const top = nose(f);
  return Array.from({ length: 2 * n + 1 }, (_, i) => {
    // Close together at the nose, where the curve turns.
    const u = 1 - i / n;
    const mw = top.mw * (1 - u * u);
    if (i === n) return { mw, kv: top.kv };
    const both = voltages(f, mw) ?? [top.kv, top.kv];
    return { mw, kv: both[i < n ? 0 : 1] };
  });
}
