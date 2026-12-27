/**
 * Frequency after a change of the load: every generator has a governor with a droop and one turbine, the load falls a little
 * with the frequency, and the whole grid has one frequency.
 */
export interface Unit {
  /** Rated power and output before the change, MW. */
  rated: number;
  output: number;
  /** Drop of the frequency, in percent, that takes the output from zero to the rated power. */
  droop: number;
}

export interface Grid {
  hz: number;
  units: Unit[];
  /** More load (or less, if negative), MW. */
  change: number;
  /** Percent less load for a frequency that is one percent lower. */
  damping: number;
  /** Stored energy of the rotating machines over the sum of the ratings, s. */
  inertia: number;
  /** Time constants of the governor and of the turbine, s. */
  governor: number;
  turbine: number;
}

/** MW per Hz of a governor. */
export const response = (u: Unit, hz: number) => u.rated / ((u.droop / 100) * hz);
const load = (g: Grid) => g.units.reduce((sum, u) => sum + u.output, 0);
/** MW per Hz of the load. */
export const relief = (g: Grid) => (g.damping * load(g)) / g.hz;

/** What a governor asks of its turbine for a deviation of the frequency, MW more than before: from zero up to the rated power. */
const asked = (u: Unit, hz: number, df: number) => Math.min(u.rated - u.output, Math.max(-u.output, -response(u, hz) * df));

export interface Settled {
  /** Deviation, Hz. */
  df: number;
  /** MW more from each unit, and MW less load by the lower frequency. */
  more: number[];
  relief: number;
  /** Units that are at their rated power, or at zero. */
  limited: boolean[];
}

/** Where the frequency settles by the droops alone; null when the units and the load together cannot make up for the change. */
export function settled(g: Grid): Settled | null {
  const d = relief(g);
  const lack = (df: number) => g.units.reduce((sum, u) => sum + asked(u, g.hz, df), 0) - d * df - g.change;
  // The power that comes in grows as the frequency falls, so there is one balance at most.
  let [low, high] = [-g.hz, g.hz];
  if (lack(low) < -1e-9 || lack(high) > 1e-9) return null;
  for (let i = 0; i < 100; i++) {
    const mid = (low + high) / 2;
    if (lack(mid) > 0) low = mid;
    else high = mid;
  }
  const df = (low + high) / 2;
  const more = g.units.map((u) => asked(u, g.hz, df));
  return { df, more, relief: d * -df, limited: g.units.map((u, i) => Math.abs(more[i]) > 1e-9 && Math.abs(more[i] + response(u, g.hz) * df) > 1e-6) };
}

/** Hz per second right after the change, before any governor has done anything. */
export const firstSlope = (g: Grid) => (-g.change * g.hz) / (2 * g.inertia * g.units.reduce((sum, u) => sum + u.rated, 0));

export interface Sample {
  t: number;
  df: number;
}

/** The deviation over time, by the method of Runge and Kutta. */
export function overTime(g: Grid, seconds: number, points = 400): Sample[] {
  const n = g.units.length;
  const stored = (2 * g.inertia * g.units.reduce((sum, u) => sum + u.rated, 0)) / g.hz;
  const d = relief(g);
  // The frequency, then the valve and the turbine of every unit.
  const rate = (x: number[]): number[] => {
    const out = new Array<number>(1 + 2 * n);
    let power = -g.change - d * x[0];
    g.units.forEach((u, i) => {
      const [valve, turbine] = [x[1 + 2 * i], x[2 + 2 * i]];
      out[1 + 2 * i] = (asked(u, g.hz, x[0]) - valve) / g.governor;
      out[2 + 2 * i] = (valve - turbine) / g.turbine;
      power += turbine;
    });
    out[0] = power / stored;
    return out;
  };
  const every = seconds / points;
  // Steps well below the shortest time constant.
  const inner = Math.max(1, Math.min(2000, Math.ceil(every / (Math.min(g.governor, g.turbine) / 10))));
  const h = every / inner;
  const along = (x: number[], k: number[], by: number) => x.map((v, i) => v + by * k[i]);
  let x = new Array<number>(1 + 2 * n).fill(0);
  const out: Sample[] = [{ t: 0, df: 0 }];
  for (let p = 1; p <= points; p++) {
    for (let s = 0; s < inner; s++) {
      const a = rate(x);
      const b = rate(along(x, a, h / 2));
      const c = rate(along(x, b, h / 2));
      const e = rate(along(x, c, h));
      x = x.map((v, i) => v + (h / 6) * (a[i] + 2 * b[i] + 2 * c[i] + e[i]));
    }
    out.push({ t: p * every, df: x[0] });
  }
  return out;
}
