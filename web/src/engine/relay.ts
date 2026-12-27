/** Trip times of inverse-time overcurrent relays, and the time multiplier that lets one wait for another. */
export interface Curve {
  name: string;
  /** t = TMS (a / (M^p - 1) + b), with M the current as a multiple of the pick-up current. */
  a: number;
  p: number;
  b: number;
}

/** IEC 60255-151 (British: BS 142) and IEEE C37.112. */
export const CURVES = {
  si: { name: "IEC standard inverse", a: 0.14, p: 0.02, b: 0 },
  vi: { name: "IEC very inverse", a: 13.5, p: 1, b: 0 },
  ei: { name: "IEC extremely inverse", a: 80, p: 2, b: 0 },
  li: { name: "IEC long-time inverse", a: 120, p: 1, b: 0 },
  mi: { name: "IEEE moderately inverse", a: 0.0515, p: 0.02, b: 0.114 },
  uvi: { name: "IEEE very inverse", a: 19.61, p: 2, b: 0.491 },
  uei: { name: "IEEE extremely inverse", a: 28.2, p: 2, b: 0.1217 },
} satisfies Record<string, Curve>;

export type CurveId = keyof typeof CURVES;

/** Seconds until the relay trips; infinite when the current does not exceed its pick-up current. */
export function tripTime({ a, p, b }: Curve, tms: number, multiple: number): number {
  return multiple > 1 ? tms * (a / (multiple ** p - 1) + b) : Infinity;
}

export interface GradingInput {
  /** The relay nearest the fault: curve, pick-up current in A, time multiplier. */
  curve1: CurveId;
  pickup1: number;
  tms1: number;
  /** The relay behind it, nearer the source. */
  curve2: CurveId;
  pickup2: number;
  /** Largest current for a fault behind both, A. */
  fault: number;
  /** Seconds the second must wait after the first. */
  margin: number;
}

export interface Grading {
  /** At the largest fault current: multiples of the pick-up current and trip times. */
  m1: number;
  m2: number;
  t1: number;
  t2: number;
  /** Time of the second relay with a multiplier of 1. */
  unit2: number;
  /** Multiplier that gives the margin at the largest fault current. */
  atFault: number;
  /** Smallest multiplier with the margin at every current, and the same rounded up to 0.01. */
  needed: number;
  tms2: number;
  /** Current at which the two come closest, A, and the seconds between them there. */
  closest: number;
  gap: number;
}

const POINTS = 600;

/** The multiplier of the relay nearer the source; null when the fault current does not make both relays trip, or the second picks up before the first. */
export function grade({ curve1, pickup1, tms1, curve2, pickup2, fault, margin }: GradingInput): Grading | null {
  if (pickup2 < pickup1 || fault <= pickup2) return null;
  const [c1, c2] = [CURVES[curve1], CURVES[curve2]];
  const first = (i: number) => tripTime(c1, tms1, i / pickup1);
  const unit = (i: number) => tripTime(c2, 1, i / pickup2);
  // Every current at which both trip, from just above the second pick-up current. Below 1.05 times neither has a defined time.
  const from = Math.min(1.05 * pickup2, fault);
  const currents = Array.from({ length: POINTS + 1 }, (_, k) => (k === POINTS ? fault : from * (fault / from) ** (k / POINTS)));
  const needed = Math.max(...currents.map((i) => (first(i) + margin) / unit(i)));
  const tms2 = Math.ceil(needed * 100 - 1e-9) / 100;
  const between = (i: number) => tms2 * unit(i) - first(i);
  const closest = currents.reduce((best, i) => (between(i) <= between(best) ? i : best), fault);
  const t1 = first(fault);
  const unit2 = unit(fault);
  return { m1: fault / pickup1, m2: fault / pickup2, t1, t2: tms2 * unit2, unit2, atFault: (t1 + margin) / unit2, needed, tms2, closest, gap: between(closest) };
}
