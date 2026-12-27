/** A synchronous generator with a round rotor behind its synchronous reactance: excitation, load angle, and the P and Q it can give. */

const DEG = 180 / Math.PI;

export interface Machine {
  /** Rated apparent power, MVA, and voltage between the lines, kV. */
  mva: number;
  kv: number;
  /** Rated power factor, lagging: the field winding can carry the current that this takes at full load. */
  pf: number;
  /** Synchronous reactance, per unit on the rating. */
  xs: number;
  /** Most active power of the turbine, MW. */
  turbine: number;
  /** Largest load angle that is allowed, degrees, at most 90. */
  angle: number;
}

export interface Excitation {
  /** EMF, per unit of the rated voltage, and the angle by which it leads the terminal voltage, degrees. */
  e: number;
  delta: number;
}

/** What it takes to give P and Q, in per unit, at voltage v. */
export function excitation(p: number, q: number, v: number, xs: number): Excitation {
  const [re, im] = [v + (xs * q) / v, (xs * p) / v];
  return { e: Math.hypot(re, im), delta: Math.atan2(im, re) * DEG };
}

/** The reactive power that goes with an EMF and an active power; null beyond the pull-out power. */
export function reactiveAt(p: number, e: number, v: number, xs: number): number | null {
  const pullOut = (v * e) / xs;
  return p > pullOut ? null : Math.sqrt(pullOut ** 2 - p ** 2) - v ** 2 / xs;
}

export type Limit = "stator" | "field" | "angle";

export interface Range {
  min: number;
  max: number;
  minBy: Limit;
  maxBy: Limit;
}

/** Largest EMF: that at rated voltage, power and power factor, per unit. */
export const largestEmf = ({ pf, xs }: Pick<Machine, "pf" | "xs">) => excitation(pf, Math.sqrt(1 - pf ** 2), 1, xs).e;

/** Smallest and largest Q at an active power, all in per unit; null when the machine cannot give that power at all. */
export function reactiveRange(m: Pick<Machine, "pf" | "xs" | "angle">, p: number, v: number): Range | null {
  if (p > v) return null;
  const stator = Math.sqrt(v ** 2 - p ** 2);
  const field = reactiveAt(p, largestEmf(m), v, m.xs);
  if (field === null) return null;
  const tan = Math.tan(Math.min(m.angle, 90) / DEG);
  const angle = p / tan - v ** 2 / m.xs;
  const range: Range = {
    max: Math.min(stator, field),
    maxBy: field < stator ? "field" : "stator",
    min: Math.max(-stator, angle),
    minBy: angle > -stator ? "angle" : "stator",
  };
  return range.min <= range.max ? range : null;
}

/** The range for P from 0 up to the turbine, or up to where nothing is left. */
export function capability(m: Machine, v: number, points = 240): { p: number; range: Range }[] {
  const top = Math.min(m.turbine / m.mva, v);
  const out: { p: number; range: Range }[] = [];
  for (let i = 0; i <= points; i++) {
    const p = (top * i) / points;
    const range = reactiveRange(m, p, v);
    if (!range) break;
    out.push({ p, range });
  }
  return out;
}
