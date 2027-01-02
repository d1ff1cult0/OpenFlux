/** What someone with a dynamic tariff asks of day-ahead prices: hour by hour, the cheapest hours, month by month. All days are days in Brussels. */
import { finite } from "./analytics";
import { DAY, HOUR, deliveryDayStart, formatDay, parseDay, type Range } from "./time";
import type { Frame } from "./types";

const TZ = "Europe/Brussels";
const DATE = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" });
const CLOCK = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

/** The date in Brussels, as YYYY-MM-DD. */
export const dayOf = (ms: number) => DATE.format(ms);
/** The time in Brussels, as HH:MM. */
export const clock = (ms: number) => CLOCK.format(ms);
/** The date `n` days after a date. */
export const addDays = (day: string, n: number) => formatDay(parseDay(day) + n * DAY);
/** A delivery day, midnight to midnight in Brussels: 23 or 25 hours when the clock changes. */
export const deliveryDay = (day: string): Range => ({ start: deliveryDayStart(parseDay(day)), end: deliveryDayStart(parseDay(day) + DAY) });
/** A calendar month in Brussels, from its name (YYYY-MM). */
export function deliveryMonth(month: string): Range {
  const [y, m] = month.split("-").map(Number);
  return { start: deliveryDayStart(Date.UTC(y, m - 1, 1)), end: deliveryDayStart(Date.UTC(y, m, 1)) };
}
/** The names of the `n` months before the month of a date, the latest first. */
export function monthsBefore(day: string, n: number): string[] {
  const [y, m] = day.split("-").map(Number);
  return Array.from({ length: n }, (_, i) => formatDay(Date.UTC(y, m - 2 - i, 1)).slice(0, 7));
}

/** Prices one after the other, each valid for `step` ms. */
export interface Prices {
  step: number;
  points: { t: number; v: number }[];
}

export function pricesOf(frame: Frame): Prices {
  const values = frame.series[0]?.values ?? [];
  return { step: frame.resolutionMinutes * 60_000, points: frame.timestamps.flatMap((t, i) => (values[i] == null ? [] : [{ t, v: values[i] }])) };
}

const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;

export interface HourPrice {
  t: number;
  /** "14:00"; the second 2:00 of the day on which the clock goes back is "02:00 again". */
  label: string;
  price: number;
}

/**
 * True when nobody can have newer prices than these: those of tomorrow are there, or those of today while the auction
 * for tomorrow has no results yet (about 13:00 in Brussels). Then it does not matter that a source is silent.
 */
export const nothingNewer = (today: unknown, tomorrow: unknown, now: number) => !!today && (!!tomorrow || clock(now) < "13:00");

/** The mean price of every hour that has all of its prices. */
export function hourly({ step, points }: Prices): HourPrice[] {
  const hours = new Map<number, number[]>();
  for (const { t, v } of points) {
    const h = Math.floor(t / HOUR) * HOUR;
    hours.set(h, [...(hours.get(h) ?? []), v]);
  }
  return [...hours]
    .filter(([, v]) => v.length * step >= HOUR)
    .sort(([a], [b]) => a - b)
    .map(([t, v]) => ({ t, label: clock(t - HOUR) === clock(t) ? `${clock(t)} again` : clock(t), price: mean(v) }));
}

export interface DaySummary {
  hours: HourPrice[];
  mean: number;
  cheapest: HourPrice;
  dearest: HourPrice;
}

/** A delivery day hour by hour, or null when less than 90 % of it has a price. */
export function summarizeDay(prices: Prices, day: Range): DaySummary | null {
  const points = prices.points.filter(({ t }) => t >= day.start && t < day.end);
  const hours = hourly({ ...prices, points });
  if (hours.length * HOUR < 0.9 * (day.end - day.start)) return null;
  const by = [...hours].sort((a, b) => a.price - b.price);
  return { hours, mean: mean(points.map((p) => p.v)), cheapest: by[0], dearest: by[by.length - 1] };
}

/** The `hours` in a row with the lowest mean price that start at `from` or later, without a gap in the prices. */
export function cheapestWindow({ step, points }: Prices, hours: number, from: number): { start: number; end: number; mean: number } | null {
  const n = Math.round((hours * HOUR) / step);
  const usable = points.filter((p) => p.t >= from);
  let best: { start: number; end: number; mean: number } | null = null;
  for (let i = 0; i + n <= usable.length; i++) {
    const part = usable.slice(i, i + n);
    if (part[n - 1].t - part[0].t !== (n - 1) * step) continue;
    const m = mean(part.map((p) => p.v));
    if (!best || m < best.mean - 1e-9) best = { start: part[0].t, end: part[0].t + n * step, mean: m };
  }
  return best;
}

/** The mean price of a period, or null when less than 90 % of it has a price. */
export function meanOf({ step, points }: Prices, period: Range): number | null {
  const values = points.filter(({ t }) => t >= period.start && t < period.end).map((p) => p.v);
  return values.length && values.length * step >= 0.9 * (period.end - period.start) ? mean(values) : null;
}

export interface MonthSummary {
  month: string;
  mean: number;
  min: number;
  max: number;
  /** Time with a price below zero, in hours. */
  negativeHours: number;
}

/** A month in numbers, or null when less than 90 % of it has a price. */
export function summarizeMonth(month: string, frame: Frame): MonthSummary | null {
  const values = finite(frame.series[0]?.values ?? []);
  if (!values.length || values.length < 0.9 * frame.timestamps.length) return null;
  return {
    month,
    mean: mean(values),
    min: values.reduce((a, b) => Math.min(a, b)),
    max: values.reduce((a, b) => Math.max(a, b)),
    negativeHours: (values.filter((v) => v < 0).length * frame.resolutionMinutes) / 60,
  };
}
