/**
 * Newton-Raphson on the smallest power flow: one load behind the impedance
 * r + jx of a line from a source of 1 pu. Unknowns are the angle and the
 * magnitude of the voltage at the load, as in the engine. Unlike the engine,
 * which stops when a magnitude turns negative, this goes on: V at angle a is
 * then the same phasor as -V at a + 180 degrees.
 */

export interface TwoBus {
  r: number;
  x: number;
  /** Load in per unit. */
  p: number;
  q: number;
}

export const TOLERANCE = 1e-8;
export const MAX_ITERATIONS = 40;

/** High and low voltage magnitude of the two solutions; null if the load has none. */
export function solutions({ r, x, p, q }: TwoBus): [number, number] | null {
  const b = p * r + q * x - 0.5;
  const root = b * b - (r * r + x * x) * (p * p + q * q);
  return root < 0 ? null : [Math.sqrt(-b + Math.sqrt(root)), Math.sqrt(Math.max(0, -b - Math.sqrt(root)))];
}

/**
 * Iterates from magnitude `v` (pu) and angle `a` (rad). Returns the number of
 * iterations, or -1 without convergence; `end` receives the last point and
 * `path` every point and its mismatch.
 */
export function newton({ r, x, p, q }: TwoBus, v: number, a: number, end: [number, number], path?: { v: number; a: number; mismatch: number }[]): number {
  const zz = r * r + x * x;
  const g = r / zz;
  const b = -x / zz;
  for (let k = 0; ; k++) {
    const cos = Math.cos(a);
    const sin = Math.sin(a);
    // Power into the network at the load bus: V² Y* - V e^{ja} Y*.
    const dp = v * v * g - v * (g * cos + b * sin) + p;
    const dq = -v * v * b - v * (g * sin - b * cos) + q;
    const mismatch = Math.max(Math.abs(dp), Math.abs(dq));
    path?.push({ v, a, mismatch });
    end[0] = v;
    end[1] = a;
    if (mismatch < TOLERANCE) return k;
    if (k === MAX_ITERATIONS || !(mismatch < 1e12)) return -1;
    const pa = v * (g * sin - b * cos);
    const pv = 2 * v * g - (g * cos + b * sin);
    const qa = -v * (g * cos + b * sin);
    const qv = -2 * v * b - (g * sin - b * cos);
    const det = pa * qv - pv * qa;
    a -= (qv * dp - pv * dq) / det;
    v -= (pa * dq - qa * dp) / det;
  }
}

export interface View {
  /** Angles in degrees, magnitudes in per unit. */
  a0: number;
  a1: number;
  v0: number;
  v1: number;
}

/**
 * RGBA picture of where Newton's method ends for every starting point of
 * `view`: a hue per solution, darker with every iteration; `none` without
 * convergence.
 */
export function paint(net: TwoBus, view: View, width: number, height: number, colours: { high: number[]; low: number[]; none: number[] }): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(4 * width * height);
  const end: [number, number] = [0, 0];
  const both = solutions(net);
  const middle = both ? (both[0] + both[1]) / 2 : 0;
  for (let j = 0, at = 0; j < height; j++) {
    const v = view.v1 - ((j + 0.5) / height) * (view.v1 - view.v0);
    for (let i = 0; i < width; i++, at += 4) {
      const a = view.a0 + ((i + 0.5) / width) * (view.a1 - view.a0);
      const k = newton(net, v, (a * Math.PI) / 180, end);
      const colour = k < 0 || !both ? colours.none : Math.abs(end[0]) > middle ? colours.high : colours.low;
      const shade = k < 0 ? 1 : Math.max(0.2, 1 - Math.max(0, k - 3) / 16);
      for (let c = 0; c < 3; c++) out[at + c] = colour[c] * shade;
      out[at + 3] = 255;
    }
  }
  return out;
}

/** The phasor of a point with a positive magnitude and an angle in (-180, 180] degrees. */
export function phasor(v: number, a: number): { v: number; deg: number } {
  const turn = (((v < 0 ? a + Math.PI : a) * 180) / Math.PI) % 360;
  return { v: Math.abs(v), deg: turn > 180 ? turn - 360 : turn <= -180 ? turn + 360 : turn };
}
