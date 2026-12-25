/**
 * Locational marginal prices: the cheapest dispatch of offers in a network with line limits (DC optimal power flow),
 * and what one MWh more would cost at every bus.
 */

import { factors } from "./factors";
import { readNumbers } from "./table";

export interface Offer {
  bus: number;
  /** Per MWh. */
  price: number;
  max: number;
}
export interface Load {
  bus: number;
  mw: number;
}
/** A line with its limit in MW, Infinity for none. */
export interface Limited {
  from: number;
  to: number;
  x: number;
  limit: number;
}
export interface Market {
  lines: Limited[];
  offers: Offer[];
  loads: Load[];
}

export interface Prices {
  buses: number[];
  /** Price per MWh at every bus. */
  price: number[];
  /** Output of every offer, MW. */
  output: number[];
  names: string[];
  /** Flow on every line, counted from its first bus, MW. */
  flow: number[];
  /** What 1 MW more of its limit would save per hour, for every line. */
  shadow: number[];
  cost: number;
  /** The cost without any line limit. */
  unlimited: number;
  /** What the loads pay and what the offers get, per hour. */
  paid: number;
  received: number;
  /** Whether another set of prices fits as well, because an offer or a line reaches its limit at exactly this demand. */
  ambiguous: boolean;
}

const isBus = (b: number) => Number.isInteger(b) && b > 0;
const MOST = 30;

/** "from to x [limit]"; no limit, or 0 as in MATPOWER, is none. */
export function parseLimited(text: string): Limited[] {
  const lines = readNumbers(text, "Line").map(({ at, values }) => {
    if (values.length !== 3 && values.length !== 4) throw new Error(`${at}: give the two buses, x, and if there is one, the limit in MW.`);
    const [from, to, x, limit = 0] = values;
    if (!isBus(from) || !isBus(to)) throw new Error(`${at}: a bus number must be a whole number above 0.`);
    if (from === to) throw new Error(`${at}: the line starts and ends at bus ${from}.`);
    if (x <= 0) throw new Error(`${at}: x must be above 0.`);
    if (limit < 0) throw new Error(`${at}: the limit cannot be negative.`);
    return { from, to, x, limit: limit || Infinity };
  });
  if (!lines.length) throw new Error("Enter at least one line.");
  if (lines.length > 2 * MOST) throw new Error(`This page is for up to ${2 * MOST} lines, and these are ${lines.length}.`);
  return lines;
}

/** "bus price Pmax" for every offer; a bus can have several. */
export function parseOffers(text: string): Offer[] {
  const offers = readNumbers(text, "Unit").map(({ at, values }) => {
    if (values.length !== 3) throw new Error(`${at}: give the bus, the cost per MWh and the largest output in MW.`);
    const [bus, price, max] = values;
    if (!isBus(bus)) throw new Error(`${at}: a bus number must be a whole number above 0.`);
    if (max < 0) throw new Error(`${at}: the largest output cannot be negative.`);
    return { bus, price, max };
  });
  if (!offers.length) throw new Error("Enter at least one unit.");
  if (offers.length > MOST) throw new Error(`This page is for up to ${MOST} units, and these are ${offers.length}.`);
  return offers;
}

/** "bus MW" for every load. */
export function parseLoads(text: string): Load[] {
  const loads = readNumbers(text, "Load").map(({ at, values }) => {
    if (values.length !== 2) throw new Error(`${at}: give the bus and the demand in MW.`);
    const [bus, mw] = values;
    if (!isBus(bus)) throw new Error(`${at}: a bus number must be a whole number above 0.`);
    if (mw < 0) throw new Error(`${at}: the demand cannot be negative.`);
    return { bus, mw };
  });
  if (!loads.length) throw new Error("Enter at least one load.");
  return loads;
}

const TINY = 1e-9;

/**
 * Maximizes first · x, and among those solutions second · x, for A x <= b and x >= 0 with b >= 0, so that x = 0 is a
 * start. Simplex method on a full table, with Bland's rule against cycles. Gives x and the change of second · x per unit of b.
 */
function simplex(A: number[][], b: number[], first: number[], second: number[]): { x: number[]; dual: number[] } {
  const [m, n] = [A.length, first.length];
  const table = A.map((row, i) => [...row, ...A.map((_, k) => (i === k ? 1 : 0)), b[i]]);
  const goals = [first, second].map((c) => [...c.map((v) => -v), ...A.map(() => 0), 0]);
  const basis = A.map((_, i) => n + i);
  for (let round = 0; ; round++) {
    if (round > 20_000) throw new Error("No solution was found for these numbers.");
    const enters = goals[0].findIndex((v, c) => c < n + m && (v < -TINY || (v < TINY && goals[1][c] < -TINY)));
    if (enters < 0) break;
    let leaves = -1;
    let least = Infinity;
    table.forEach((row, i) => {
      if (row[enters] <= TINY) return;
      const ratio = row[n + m] / row[enters];
      if (ratio < least - TINY || (ratio < least + TINY && basis[i] < basis[leaves])) [least, leaves] = [Math.min(ratio, least), i];
    });
    if (leaves < 0) throw new Error("No solution was found for these numbers.");
    const pivot = table[leaves][enters];
    const row = (table[leaves] = table[leaves].map((v) => v / pivot));
    for (const other of [...table, ...goals]) {
      const f = other[enters];
      if (other !== row && f !== 0) for (let c = 0; c <= n + m; c++) other[c] -= f * row[c];
    }
    basis[leaves] = enters;
  }
  const x = Array.from({ length: n }, () => 0);
  basis.forEach((v, i) => v < n && (x[v] = Math.max(0, table[i][n + m])));
  return { x, dual: goals[1].slice(n, n + m) };
}

/** Whether a value is at a limit, for numbers of the size of a limit in MW. */
const at = (value: number, limit: number) => Math.abs(value - limit) < 1e-6 * Math.max(1, Math.abs(limit));

export function prices({ lines, offers, loads }: Market): Prices {
  const { buses, names, ptdf } = factors(
    lines.map((l) => ({ ...l, r: 0, b: 0, tap: 1, shift: 0 })),
    null,
  );
  for (const [what, list] of [["unit", offers], ["load", loads]] as const) {
    const lost = list.find((e) => !buses.includes(e.bus));
    if (lost) throw new Error(`There is a ${what} at bus ${lost.bus}, but no line goes there.`);
  }
  const need = buses.map((b) => loads.reduce((sum, l) => sum + (l.bus === b ? l.mw : 0), 0));
  const [g, n] = [offers.length, buses.length];

  // Unknown: the output of every offer, and how much of the demand is served at every bus. Serve all first, then as cheaply as possible.
  const solve = (limits: number[]) => {
    const kept = lines.map((_, k) => k).filter((k) => Number.isFinite(limits[k]));
    const balance = [...offers.map(() => 1), ...buses.map(() => -1)];
    const use = (k: number) => [...offers.map((o) => ptdf[k][buses.indexOf(o.bus)]), ...ptdf[k].map((v) => -v)];
    const unit = (i: number) => Array.from({ length: g + n }, (_, k) => (k === i ? 1 : 0));
    const minus = (row: number[]) => row.map((v) => -v);
    const { x, dual } = simplex(
      [balance, minus(balance), ...kept.flatMap((k) => [use(k), minus(use(k))]), ...Array.from({ length: g + n }, (_, i) => unit(i))],
      [0, 0, ...kept.flatMap((k) => [limits[k], limits[k]]), ...offers.map((o) => o.max), ...need],
      [...offers.map(() => 0), ...buses.map(() => 1)],
      [...offers.map((o) => -o.price), ...buses.map(() => 0)],
    );
    // Per MW of demand and of limit, the cost: the goal is the cost with a minus sign.
    const mu = lines.map(() => 0);
    kept.forEach((k, i) => (mu[k] = dual[2 + 2 * i] - dual[3 + 2 * i]));
    const energy = dual[1] - dual[0];
    const price = buses.map((_, i) => energy - lines.reduce((sum, _l, k) => sum + mu[k] * ptdf[k][i], 0));
    return { output: x.slice(0, g), served: x.slice(g), mu, price };
  };

  const costOf = (output: number[]) => output.reduce((sum, p, i) => sum + p * offers[i].price, 0);
  const s = solve(lines.map((l) => l.limit));
  const short = need.map((d, i) => d - s.served[i]);
  const missing = short.reduce((a, v) => a + v, 0);
  if (missing > 1e-6) {
    const total = need.reduce((a, v) => a + v, 0);
    const most = offers.reduce((a, o) => a + o.max, 0);
    if (most < total) throw new Error(`The demand is ${round(total)} MW, and all units together make at most ${round(most)} MW.`);
    throw new Error(`The lines cannot bring enough power to the loads: at least ${round(missing)} MW of the demand cannot be served.`);
  }
  const flow = lines.map((_, k) => offers.reduce((sum, o, i) => sum + ptdf[k][buses.indexOf(o.bus)] * s.output[i], 0) - need.reduce((sum, d, i) => sum + ptdf[k][i] * d, 0));
  const between = offers.filter((o, i) => !at(s.output[i], 0) && !at(s.output[i], o.max)).length;
  // Two equal lines side by side are full together, and set one price.
  const full = new Set(lines.flatMap((l, k) => (at(Math.abs(flow[k]), l.limit) ? [`${Math.min(l.from, l.to)} ${Math.max(l.from, l.to)}`] : []))).size;
  return {
    buses,
    names,
    price: s.price,
    output: s.output,
    flow,
    shadow: s.mu.map(Math.abs),
    cost: costOf(s.output),
    unlimited: costOf(solve(lines.map(() => Infinity)).output),
    paid: need.reduce((sum, d, i) => sum + d * s.price[i], 0),
    received: offers.reduce((sum, o, i) => sum + s.output[i] * s.price[buses.indexOf(o.bus)], 0),
    ambiguous: between < full + 1,
  };
}

const round = (x: number) => String(Number(x.toFixed(1)));

/** How the output of every offer changes for one MW more at a bus; null if that MW cannot be served, or if a limit is reached on the way. */
export function oneMore(market: Market, base: Prices, bus: number): number[] | null {
  if (base.ambiguous) return null;
  const step = 1e-3;
  try {
    const next = prices({ ...market, loads: [...market.loads, { bus, mw: step }] });
    const change = next.output.map((p, i) => (p - base.output[i]) / step);
    const cost = change.reduce((sum, c, i) => sum + c * market.offers[i].price, 0);
    const expected = base.price[base.buses.indexOf(bus)];
    return Math.abs(cost - expected) < 1e-3 * Math.max(1, Math.abs(expected)) ? change : null;
  } catch {
    return null;
  }
}

/** The buses in an order around a circle with few crossing lines, starting with the first. */
export function around(buses: number[], lines: Pick<Limited, "from" | "to">[]): number[] {
  const pairs = lines.map((l) => [buses.indexOf(l.from), buses.indexOf(l.to)]);
  const order = buses.map((_, i) => i);
  const score = () => {
    const place = order.map(() => 0);
    order.forEach((b, i) => (place[b] = i));
    const ends = pairs.map(([a, b]) => [Math.min(place[a], place[b]), Math.max(place[a], place[b])]);
    let sum = 0;
    ends.forEach(([a, b], i) => {
      sum += 0.1 * Math.min(b - a, order.length - (b - a));
      for (const [c, d] of ends.slice(i + 1)) if ((a < c && c < b && b < d) || (c < a && a < d && d < b)) sum += 1;
    });
    return sum;
  };
  let best = score();
  for (let better = true, rounds = 0; better && rounds < 8; rounds++) {
    better = false;
    for (let i = 1; i < order.length; i++)
      for (let k = i + 1; k < order.length; k++) {
        [order[i], order[k]] = [order[k], order[i]];
        const now = score();
        if (now < best - TINY) [best, better] = [now, true];
        else [order[i], order[k]] = [order[k], order[i]];
      }
  }
  return order.map((i) => buses[i]);
}
