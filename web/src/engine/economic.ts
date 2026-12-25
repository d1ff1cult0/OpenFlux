/**
 * Economic dispatch: the cheapest way to share a demand over generators with a cost of a + bP + cP², limits, and
 * if given, losses of B P² for each (the diagonal of Kron's loss formula).
 */

import { readNumbers } from "./table";

export interface Unit {
  name: string;
  /** Per hour, per MWh, and per MW²h. */
  a: number;
  b: number;
  c: number;
  min: number;
  max: number;
  /** Losses of loss · P² MW, in 1/MW. */
  loss: number;
}

export interface Share {
  p: number;
  cost: number;
  /** b + 2cP. */
  marginal: number;
  /** 1 / (1 - 2BP): how much more the unit must make for one MW more at the load. */
  penalty: number;
  at: "min" | "max" | null;
}

export interface Round {
  lambda: number;
  p: number[];
  /** Units that this round leaves at a limit. */
  fixed: { unit: number; at: "min" | "max" }[];
}

export interface Dispatch {
  lambda: number;
  shares: Share[];
  cost: number;
  losses: number;
  /** The way by hand, for units with c above 0 and no losses; null otherwise. */
  rounds: Round[] | null;
  /** Cost if all units cover the demand in proportion to their largest output, if their limits allow it. */
  proportional: number | null;
}

/** "a b c Pmin Pmax [B]" for every unit. */
export function parseUnits(text: string): Unit[] {
  const units = readNumbers(text, "Unit").map(({ at, values }, i) => {
    if (values.length !== 5 && values.length !== 6) throw new Error(`${at}: give a, b, c, the smallest and the largest output, and if there is one, the loss coefficient.`);
    const [a, b, c, min, max, loss = 0] = values;
    if (c < 0) throw new Error(`${at}: c is negative, so the marginal cost falls with the output. This method needs one that rises.`);
    if (min < 0 || max < min) throw new Error(`${at}: the limits must be 0 or more, with the largest output last.`);
    if (loss < 0) throw new Error(`${at}: the loss coefficient cannot be negative.`);
    if (2 * loss * max >= 1) throw new Error(`${at}: with this loss coefficient, more output does not reach the load any more. It is in 1/MW: divide a value in per unit by the base power.`);
    return { name: `Unit ${i + 1}`, a, b, c, min, max, loss };
  });
  if (!units.length) throw new Error("Enter at least one unit.");
  if (units.length > 12) throw new Error(`This page is for up to 12 units, and these are ${units.length}.`);
  return units;
}

export const costOf = (u: Unit, p: number) => u.a + u.b * p + u.c * p * p;
export const marginalOf = (u: Unit, p: number) => u.b + 2 * u.c * p;
const limited = (u: Unit, p: number) => Math.min(u.max, Math.max(u.min, p));

/** Output at which the marginal cost times the penalty factor is lambda. */
function outputAt(u: Unit, lambda: number): number {
  const slope = 2 * (u.c + lambda * u.loss);
  if (slope > 0) return limited(u, (lambda - u.b) / slope);
  return lambda > u.b ? u.max : u.min;
}

export function range(units: Unit[]): [number, number] {
  const at = (field: "min" | "max") => units.reduce((sum, u) => sum + u[field] - u.loss * u[field] ** 2, 0);
  return [at("min"), at("max")];
}

export function dispatch(units: Unit[], demand: number): Dispatch {
  const [least, most] = range(units);
  if (!(demand >= least - 1e-9 && demand <= most + 1e-9)) throw new Error(`These units can serve a demand from ${Number(least.toFixed(1))} to ${Number(most.toFixed(1))} MW.`);
  const delivered = (lambda: number) => units.reduce((sum, u) => sum + outputAt(u, lambda) - u.loss * outputAt(u, lambda) ** 2, 0);
  const dear = units.map((u) => marginalOf(u, u.max) / (1 - 2 * u.loss * u.max));
  let [low, high] = [Math.min(...units.map((u) => u.b)) - 1, Math.max(...dear) + 1];
  for (let i = 0; i < 200 && high - low > 1e-13 * Math.max(1, Math.abs(high)); i++) {
    const middle = (low + high) / 2;
    if (delivered(middle) < demand) low = middle;
    else high = middle;
  }
  const p = units.map((u) => outputAt(u, low));
  // Units with a constant marginal cost jump from one limit to the other at that price: they take what is missing, in order.
  let missing = demand - delivered(low);
  units.forEach((u, i) => {
    if (u.c + u.loss > 0 || p[i] === outputAt(u, high)) return;
    const more = Math.min(missing, u.max - p[i]);
    p[i] += more;
    missing -= more;
  });
  const shares = units.map((u, i): Share => {
    const near = 1e-7 * Math.max(1, u.max);
    return { p: p[i], cost: costOf(u, p[i]), marginal: marginalOf(u, p[i]), penalty: 1 / (1 - 2 * u.loss * p[i]), at: p[i] >= u.max - near ? "max" : p[i] <= u.min + near ? "min" : null };
  });
  const capacity = units.reduce((sum, u) => sum + u.max, 0);
  const even = units.map((u) => (u.max * demand) / capacity);
  const lossless = units.every((u) => u.loss === 0);
  return {
    lambda: (low + high) / 2,
    shares,
    cost: shares.reduce((sum, s) => sum + s.cost, 0),
    losses: units.reduce((sum, u, i) => sum + u.loss * p[i] ** 2, 0),
    rounds: lossless && units.every((u) => u.c > 0) ? byHand(units, demand) : null,
    proportional: lossless && units.every((u, i) => even[i] >= u.min) ? units.reduce((sum, u, i) => sum + costOf(u, even[i]), 0) : null,
  };
}

/**
 * Without limits, then again with the units that cross one fixed there. Only one side at a time: if the limited
 * outputs are too little together, the price will rise, so units at their smallest output may still come up.
 */
function byHand(units: Unit[], demand: number): Round[] {
  const p = units.map(() => 0);
  const free = new Set(units.keys());
  const rounds: Round[] = [];
  while (free.size) {
    const rest = demand - units.reduce((sum, _, i) => (free.has(i) ? sum : sum + p[i]), 0);
    const [top, bottom] = [...free].reduce(([t, b], i) => [t + units[i].b / (2 * units[i].c), b + 1 / (2 * units[i].c)], [0, 0]);
    const lambda = (rest + top) / bottom;
    for (const i of free) p[i] = (lambda - units[i].b) / (2 * units[i].c);
    const shown = [...p];
    const off = [...free].reduce((sum, i) => sum + limited(units[i], p[i]) - p[i], 0);
    const near = 1e-9 * Math.max(1, demand);
    const fixed = [...free].flatMap((i): Round["fixed"] => {
      if (p[i] > units[i].max + near && off <= near) return [{ unit: i, at: "max" }];
      if (p[i] < units[i].min - near && off >= -near) return [{ unit: i, at: "min" }];
      return [];
    });
    rounds.push({ lambda, p: shown, fixed });
    if (!fixed.length) break;
    for (const { unit, at } of fixed) {
      p[unit] = units[unit][at];
      free.delete(unit);
    }
  }
  return rounds;
}
