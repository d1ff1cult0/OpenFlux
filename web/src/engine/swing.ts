/**
 * Transient stability of one machine against an infinite bus, with the classical model: a constant voltage behind the
 * transient reactance, no damping, and power Pmax sin δ with another Pmax before, during and after the fault.
 * Powers in per unit on the base of H, angles in radians, times in seconds.
 */

import { toNumber } from "./table";

export interface Swing {
  /** Inertia constant in s. */
  h: number;
  hz: number;
  /** Mechanical power. */
  pm: number;
  /** Largest electrical power before, during and after the fault. */
  before: number;
  during: number;
  after: number;
}

export type Critical =
  /** Cleared at this angle, which the rotor reaches at this time, it only just comes back. */
  | { kind: "time"; angle: number; time: number }
  /** The rotor turns back during the fault already, at this angle at most. */
  | { kind: "always"; largest: number }
  /** Unstable however fast the fault is cleared: no angle where the powers meet afterwards, or too little to brake with. */
  | { kind: "never"; reason: "no equilibrium" | "too little" };

export interface Study {
  /** Before the fault. */
  start: number;
  /** Where the rotor settles afterwards, and the angle it must not pass; null if the line can never carry the power. */
  end: number | null;
  limit: number | null;
  critical: Critical;
}

export interface Sample {
  t: number;
  delta: number;
  /** dδ/dt in rad/s. */
  speed: number;
}

/** M of M δ'' = Pm - Pe, in s²/rad. */
export const inertia = (s: Swing) => s.h / (Math.PI * s.hz);

/** A number, or a product as in 1.2*1.0/0.45, as Pmax is EV/X. */
export function readValue(text: string): number {
  const parts = text.split(/([*/·×])/);
  let x = toNumber(parts[0]);
  for (let i = 1; i < parts.length; i += 2) x = parts[i] === "/" ? x / toNumber(parts[i + 1]) : x * toNumber(parts[i + 1]);
  return Number.isFinite(x) ? x : NaN;
}

export function check(s: Swing): Swing {
  const say = (bad: boolean, text: string) => {
    if (bad) throw new Error(text);
  };
  say(!(s.h > 0 && s.h <= 100), "H must be above 0 s and at most 100 s.");
  say(!(s.hz >= 10 && s.hz <= 100), "The frequency must be from 10 to 100 Hz.");
  say(!(s.pm > 0), "The mechanical power must be above 0.");
  say(!(s.before > 0 && s.during >= 0 && s.after >= 0), "The largest powers must be numbers of 0 or more, or a product such as 1.2*1.0/0.45.");
  say(s.pm >= s.before, "Before the fault the line cannot carry the mechanical power: Pmax before the fault must be larger than Pm.");
  say(s.during > s.after || s.during > s.before, "Pmax during the fault must be the smallest of the three.");
  return s;
}

/** Net work on the rotor from angle a to b with Pmax: the area between Pm and the curve. */
const area = (pm: number, pmax: number, a: number, b: number) => pm * (b - a) + pmax * (Math.cos(b) - Math.cos(a));

/** One step of the fourth-order Runge-Kutta method. */
function advance(s: Swing, pmax: number, x: Sample, dt: number): Sample {
  const m = inertia(s);
  const pull = (delta: number) => (s.pm - pmax * Math.sin(delta)) / m;
  const [v1, a1] = [x.speed, pull(x.delta)];
  const [v2, a2] = [x.speed + (a1 * dt) / 2, pull(x.delta + (v1 * dt) / 2)];
  const [v3, a3] = [x.speed + (a2 * dt) / 2, pull(x.delta + (v2 * dt) / 2)];
  const [v4, a4] = [x.speed + a3 * dt, pull(x.delta + v3 * dt)];
  return { t: x.t + dt, delta: x.delta + (dt * (v1 + 2 * v2 + 2 * v3 + v4)) / 6, speed: x.speed + (dt * (a1 + 2 * a2 + 2 * a3 + a4)) / 6 };
}

/** A step that is small against the swings of the machine. */
const stepOf = (s: Swing) => Math.sqrt(inertia(s) / Math.max(s.before, s.after, s.pm)) / 100;

/** Time of the rotor from the start to an angle during the fault. */
function timeTo(s: Swing, start: number, angle: number): number {
  const dt = stepOf(s);
  let x: Sample = { t: 0, delta: start, speed: 0 };
  for (;;) {
    const next = advance(s, s.during, x, dt);
    if (next.delta >= angle) break;
    x = next;
  }
  let [low, high] = [0, dt];
  for (let i = 0; i < 50; i++) {
    const middle = (low + high) / 2;
    if (advance(s, s.during, x, middle).delta < angle) low = middle;
    else high = middle;
  }
  return x.t + low;
}

/** The largest angle of the first swing during a fault that is not cleared; null if the rotor does not turn back. */
function turningPoint(s: Swing, start: number): number | null {
  if (s.during <= s.pm) return null;
  const last = Math.PI - Math.asin(s.pm / s.during);
  if (area(s.pm, s.during, start, last) > 0) return null;
  let [low, high] = [Math.asin(s.pm / s.during), last];
  for (let i = 0; i < 60; i++) {
    const middle = (low + high) / 2;
    if (area(s.pm, s.during, start, middle) > 0) low = middle;
    else high = middle;
  }
  return low;
}

export function study(s: Swing): Study {
  const start = Math.asin(s.pm / s.before);
  if (s.after <= s.pm) return { start, end: null, limit: null, critical: { kind: "never", reason: "no equilibrium" } };
  const end = Math.asin(s.pm / s.after);
  const limit = Math.PI - end;
  const known = { start, end, limit };
  if (area(s.pm, s.after, start, limit) >= 0) return { ...known, critical: { kind: "never", reason: "too little" } };
  // Up to the critical angle with the power during the fault, then up to the limit with that after it: no work together.
  const cos = (s.pm * (limit - start) + s.after * Math.cos(limit) - s.during * Math.cos(start)) / (s.after - s.during);
  const turn = turningPoint(s, start);
  if (turn !== null && (s.after === s.during || cos <= Math.cos(turn))) return { ...known, critical: { kind: "always", largest: turn } };
  const angle = Math.acos(cos);
  return { ...known, critical: { kind: "time", angle, time: timeTo(s, start, angle) } };
}

export interface Run {
  samples: Sample[];
  cleared: Sample;
  stable: boolean;
  /** Largest angle of the first swing after which the rotor turns back; null if it does not. */
  peak: number | null;
}

/** The rotor over time with the fault cleared at `clearing`, until it has swung a few times or is lost. */
export function simulate(s: Swing, clearing: number): Run {
  const { start, limit } = study(s);
  const dt = stepOf(s);
  const swing = 2 * Math.PI * Math.sqrt(inertia(s) / Math.sqrt(Math.max(s.after ** 2 - s.pm ** 2, 0.01 * s.pm ** 2)));
  const until = clearing + Math.min(2.5 * swing, 10);
  const samples: Sample[] = [{ t: 0, delta: start, speed: 0 }];
  let cleared = samples[0];
  let x = samples[0];
  const go = (pmax: number, to: number) => {
    const steps = Math.max(1, Math.ceil((to - x.t) / dt));
    const size = (to - x.t) / steps;
    for (let i = 0; i < steps && x.delta < 3 * Math.PI; i++) samples.push((x = advance(s, pmax, x, size)));
  };
  if (clearing > 0) {
    go(s.during, clearing);
    cleared = x;
  }
  go(s.after, until);
  // Without damping the energy at clearing decides, not how long is simulated.
  const { delta, speed } = cleared;
  const energy = limit === null ? Infinity : (inertia(s) * speed ** 2) / 2 + area(s.pm, s.after, delta, limit);
  const stable = limit !== null && delta < limit && energy < 0;
  return { samples, cleared, stable, peak: stable ? Math.max(...samples.map((p) => p.delta)) : null };
}

export interface Point {
  t: number;
  delta: number;
  /** Pm - Pe: at a moment that the fault starts or ends, the mean of just before and just after. */
  accelerating: number;
  /** Change of the angle in the step that starts here. */
  change: number;
  mean: boolean;
}

/** The point-by-point method of textbooks, for a calculation by hand. */
export function pointByPoint(s: Swing, clearing: number, dt: number, steps: number): Point[] {
  const k = dt ** 2 / inertia(s);
  const points: Point[] = [];
  let [delta, change] = [Math.asin(s.pm / s.before), 0];
  for (let i = 0; i <= steps; i++) {
    const t = i * dt;
    const net = (pmax: number) => s.pm - pmax * Math.sin(delta);
    const atClearing = Math.abs(t - clearing) < 1e-9;
    const first = i === 0;
    const accelerating = first ? net(atClearing ? s.after : s.during) / 2 : atClearing ? (net(s.during) + net(s.after)) / 2 : net(t < clearing ? s.during : s.after);
    change += k * accelerating;
    points.push({ t, delta, accelerating, change, mean: first || atClearing });
    delta += change;
  }
  return points;
}
