/** Capacitors that raise the power factor of a load. */

export interface LoadInput {
  /** Active power, kW, of all phases together. */
  kw: number;
  /** Voltage, V; between the lines for three phases. */
  v: number;
  /** Power factor now, with a current that lags, and the one that is wanted. */
  now: number;
  target: number;
  hz: number;
  phases: 1 | 3;
}

export interface Point {
  pf: number;
  kvar: number;
  kva: number;
  /** Current in a line, A. */
  amps: number;
}

export function pointAt({ kw, v, phases }: LoadInput, pf: number): Point {
  const kva = kw / pf;
  return { pf, kvar: kw * Math.sqrt(1 / pf ** 2 - 1), kva, amps: (1000 * kva) / (Math.sqrt(phases) * v) };
}

export interface Correction {
  before: Point;
  after: Point;
  /** Reactive power of the capacitors, kvar, of all phases together. */
  kvar: number;
  /** µF between two lines (delta, or the only capacitor of one phase), and between a line and the star point. */
  delta: number;
  star: number | null;
  /** Share by which the losses in the supply go down, percent. */
  lossesSaved: number;
}

export function correct(load: LoadInput): Correction {
  const [before, after] = [pointAt(load, load.now), pointAt(load, load.target)];
  const kvar = before.kvar - after.kvar;
  // Q = ω C V² in every capacitor.
  const one = (1e9 * kvar) / load.phases / (2 * Math.PI * load.hz * load.v ** 2);
  return { before, after, kvar, delta: one, star: load.phases === 3 ? 3 * one : null, lossesSaved: 100 * (1 - (after.amps / before.amps) ** 2) };
}
