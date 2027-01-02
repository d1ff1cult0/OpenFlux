/** What a battery could have earned on the day-ahead market over a period, delivery day by delivery day. */
import { type Battery, type Schedule, bestSchedule } from "../engine/battery";
import { addDays, deliveryDay, monthsBefore, type Prices } from "./dayPrices";
import { HOUR } from "./time";

/** Batteries that are compared everywhere, by the hours that they deliver at full power. */
export const STANDARD_HOURS = [1, 2, 4];
/** Round trip at the grid connection, in per cent: between the 82 % and 90 % that are common for lithium-ion systems. */
export const STANDARD_EFFICIENCY = 85;

/**
 * A battery behind a meter. What it buys costs the price with the taxes and fees on top. What it delivers brings the price
 * when it goes to the grid, and saves the price with the taxes and fees when somebody uses it behind the same meter.
 */
export const behindMeter = (battery: { hours: number; efficiency: number }, { wear = 0, fee = 0, ownUse = false }): Battery => ({ ...battery, fee, cost: wear - (ownUse ? fee : 0) });

export interface DayValue {
  day: string;
  /** EUR per MW, after costs. */
  earned: number;
  /** The same with the best schedule of the day before, which needs no knowledge of the prices; 0 when that day is not there or had another number of hours. */
  repeated: number;
  /** MWh per MW. */
  delivered: number;
  bought: number;
}

export interface BatteryValue {
  days: DayValue[];
  /** Days of the period without a price for every step: these count for nothing. */
  incomplete: number;
}

/** The last `n` whole months before the month of a date, as first and last day. */
export function lastMonths(today: string, n: number): { start: string; end: string } {
  return { start: `${monthsBefore(today, n).at(-1)}-01`, end: addDays(`${today.slice(0, 7)}-01`, -1) };
}

/** The prices of one delivery day, or null when one is missing. */
export function wholeDay({ step, points }: Prices, day: string, from = 0): Prices["points"] | null {
  const range = deliveryDay(day);
  const n = Math.round((range.end - range.start) / step);
  let i = from;
  while (i < points.length && points[i].t < range.start) i++;
  const part = points.slice(i, i + n);
  return part.length === n && part[0].t === range.start && part[n - 1].t === range.end - step ? part : null;
}

export function batteryDay(prices: Prices, day: string, battery: Battery): { points: Prices["points"]; schedule: Schedule } | null {
  const points = wholeDay(prices, day);
  return points && { points, schedule: bestSchedule(points.map((p) => p.v), prices.step / HOUR, battery) };
}

export function batteryValue(prices: Prices, period: { start: string; end: string }, battery: Battery): BatteryValue {
  const days: DayValue[] = [];
  let incomplete = 0;
  let from = 0;
  let before = batteryDay(prices, addDays(period.start, -1), battery)?.schedule ?? null;
  for (let day = period.start; day <= period.end; day = addDays(day, 1)) {
    const points = wholeDay(prices, day, from);
    if (!points) {
      incomplete++;
      before = null;
      continue;
    }
    // At least this many points further, also after a day of 23 hours.
    from += Math.max(0, points.length - 1);
    const schedule = bestSchedule(points.map((p) => p.v), prices.step / HOUR, battery);
    const { earned, delivered, bought } = schedule;
    const same = before?.power.length === points.length ? before.power : [];
    const repeated = same.reduce((sum, mw, i) => sum + (mw * (points[i].v + (mw > 0 ? -battery.cost : (battery.fee ?? 0))) * prices.step) / HOUR, 0);
    days.push({ day, earned, repeated, delivered, bought });
    before = schedule;
  }
  return { days, incomplete };
}

export interface ZoneBattery {
  zone: string;
  name: string;
  /** One for each of STANDARD_HOURS. */
  values: Totals[];
  /** Length of a price, in minutes. */
  minutes: number;
  /** A battery of 2 h at home, for the zones with a page in their own language. */
  home?: HomeValue[];
}

/** Taxes and grid fees for which the value of a home battery is worked out, in EUR/MWh: 0 to 20 cents per kWh. */
export const HOME_FEES = [0, 50, 100, 150, 200];
export interface HomeValue {
  fee: number;
  /** When all that it delivers goes to the grid, and when all of it is used at home. */
  grid: Totals;
  use: Totals;
}

export interface Totals {
  /** EUR per MW over a year of 365 days, from the days that have prices. */
  perYear: number;
  /** The same with the schedule of the day before. */
  repeated: number;
  /** Full cycles in such a year: what is delivered, over what a full battery holds. */
  cycles: number;
  /** Days with prices. */
  days: number;
}

export function totals({ days }: BatteryValue, hours: number): Totals | null {
  if (!days.length) return null;
  const sum = (key: "earned" | "repeated" | "delivered") => days.reduce((a, d) => a + d[key], 0);
  return { perYear: (365 * sum("earned")) / days.length, repeated: (365 * sum("repeated")) / days.length, cycles: (365 * sum("delivered")) / days.length / hours, days: days.length };
}
