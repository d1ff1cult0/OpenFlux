import type { SeriesBranch, SeriesBus, SeriesResult, SeriesStep } from "./types";

/** Load profiles ("openflux.series-result"): the example, joining the parts of a run, and totals. */

export interface Profile {
  name: string;
  csv: string;
  /** `synthetic` is made up for the example. */
  status: "synthetic" | "measured" | "imported";
  /** For measured data. */
  source?: { attribution: string; licence: string; licence_url: string; retrieved_at?: string; peak_mw: number; missing_intervals: number; changes: string };
}

/** Lines with content after the header. The engine checks what is in them. */
export function stepCount(csv: string): number {
  return Math.max(0, csv.split(/\r\n|\r|\n/).filter((l) => l.trim()).length - 1);
}

/**
 * A made-up year of hourly load factors: higher in winter and by day, lower at
 * weekends, and 1 at the highest hour. Smooth curves only, no measured data.
 */
export function exampleYear(): Profile {
  const start = Date.UTC(2030, 0, 1);
  const hours = Array.from({ length: 8760 }, (_, h) => {
    const at = new Date(start + h * 3_600_000);
    const hour = at.getUTCHours();
    const wave = (period: number, peak: number, x: number) => Math.cos((2 * Math.PI * (x - peak)) / period);
    const weekend = at.getUTCDay() % 6 === 0;
    return { time: at.toISOString().slice(0, 16).replace("T", " "), load: (weekend ? 0.75 : 0.83) + 0.1 * wave(365, 15, h / 24) + 0.1 * wave(24, 14, hour) + 0.04 * wave(12, 7, hour) };
  });
  const top = Math.max(...hours.map((h) => h.load));
  return { name: "example year", status: "synthetic", csv: `time,load\n${hours.map((h) => `${h.time},${(h.load / top).toFixed(4)}`).join("\n")}\n` };
}

const later = (a: { v: number | null; at: number | null }, v: number | null, at: number | null, sign: 1 | -1) =>
  v !== null && at !== null && (a.v === null || a.at === null || sign * v > sign * a.v || (v === a.v && at < a.at)) ? { v, at } : a;

export interface SeriesRun {
  steps: SeriesStep[];
  branches: SeriesBranch[];
  buses: SeriesBus[];
  reproducibility: SeriesResult["reproducibility"];
}

/** Adds a part to a run. The parts may come in any order; steps are sorted at the end by `finished`. */
export function join(run: SeriesRun | null, part: SeriesResult): SeriesRun {
  const [steps, branches, buses] = [part.steps ?? [], part.branches ?? [], part.buses ?? []];
  if (!run) return { steps: [...steps], branches, buses, reproducibility: part.reproducibility };
  run.steps.push(...steps);
  return {
    ...run,
    branches: run.branches.map((a, i) => {
      const b = branches[i];
      const top = later({ v: a.max_loading_percent, at: a.max_loading_step }, b.max_loading_percent, b.max_loading_step, 1);
      return { ...a, max_loading_percent: top.v, max_loading_step: top.at, steps_overloaded: a.steps_overloaded + b.steps_overloaded };
    }),
    buses: run.buses.map((a, i) => {
      const b = buses[i];
      const low = later({ v: a.vm_min_pu, at: a.vm_min_step }, b.vm_min_pu, b.vm_min_step, -1);
      const high = later({ v: a.vm_max_pu, at: a.vm_max_step }, b.vm_max_pu, b.vm_max_step, 1);
      return { id: a.id, vm_min_pu: low.v, vm_min_step: low.at, vm_max_pu: high.v, vm_max_step: high.at, steps_outside_limits: a.steps_outside_limits + b.steps_outside_limits };
    }),
  };
}

export const finished = (run: SeriesRun): SeriesRun => ({ ...run, steps: [...run.steps].sort((a, b) => a.step - b.step) });

const violations = (r: SeriesStep) => r.overloads + (r.voltage_violations ?? 0);
export const withinLimits = (r: SeriesStep) => r.status === "converged" && violations(r) === 0;

/** Most severe first, in the same order as `openflux series`. */
export function bySeverity(a: SeriesStep, b: SeriesStep): number {
  return (
    Number(b.status !== "converged") - Number(a.status !== "converged") || violations(b) - violations(a) || (b.max_loading_percent ?? 0) - (a.max_loading_percent ?? 0) || a.step - b.step
  );
}

export function summarize(steps: SeriesStep[]) {
  const count = (f: (r: SeriesStep) => boolean) => steps.filter(f).length;
  const solved = steps.filter((r) => r.status === "converged");
  const load = solved.reduce((sum, r) => sum + r.load_mw, 0);
  const losses = solved.reduce((sum, r) => sum + (r.branch_losses_mw ?? 0), 0);
  return {
    steps: steps.length,
    within_limits: count(withinLimits),
    with_overloads: count((r) => r.overloads > 0),
    with_voltage_violations: count((r) => (r.voltage_violations ?? 0) > 0),
    without_solution: count((r) => r.status !== "converged"),
    load_min_mw: steps.reduce((m, r) => Math.min(m, r.load_mw), Infinity),
    load_max_mw: steps.reduce((m, r) => Math.max(m, r.load_mw), -Infinity),
    losses_percent_of_load: load > 0 ? (100 * losses) / load : null,
  };
}
