/** Three phasors as the sum of three balanced sets (Fortescue), with what is usually asked about them. */
import { A, abs, mul, sequence, sub, type C } from "../learn/physics";

export interface Components {
  zero: C;
  pos: C;
  neg: C;
}

/** The three phasors of a set, for phases a, b and c. */
export const setOfZero = (z: C): [C, C, C] => [z, z, z];
export const setOfPositive = (p: C): [C, C, C] => [p, mul(mul(A, A), p), mul(A, p)];
export const setOfNegative = (n: C): [C, C, C] => [n, mul(A, n), mul(mul(A, A), n)];

export interface Unbalance {
  /** Negative and zero sequence as a share of the positive sequence, percent; null without a positive sequence. */
  negative: number | null;
  zero: number | null;
  /** Largest difference of a line voltage from the mean of the three, percent of that mean; null when all are zero. */
  lines: number | null;
}

export function unbalanceOf(a: C, b: C, c: C): Unbalance {
  const { zero, pos, neg } = sequence(a, b, c);
  const size = abs(a) + abs(b) + abs(c);
  const share = (x: C) => (abs(pos) > 1e-9 * size ? (100 * abs(x)) / abs(pos) : null);
  const lines = [sub(a, b), sub(b, c), sub(c, a)].map(abs);
  const mean = (lines[0] + lines[1] + lines[2]) / 3;
  return { negative: share(neg), zero: share(zero), lines: mean > 1e-9 * size ? (100 * Math.max(...lines.map((v) => Math.abs(v - mean)))) / mean : null };
}
