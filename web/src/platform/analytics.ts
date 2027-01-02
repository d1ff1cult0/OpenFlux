/**
 * Reusable analytics on regular time series. Pure functions; safe to use on
 * the server and in the browser. Missing values (null) are skipped, never
 * imputed.
 */

import { PRODUCTION_TYPES, PUBLIC_POWER_SPECIAL, productionType } from "./catalog";
import { DAY, deliveryDayStart, formatDay } from "./time";
import type { Frame } from "./types";

export interface Summary {
  count: number;
  mean: number;
  min: number;
  max: number;
  std: number;
  p05: number;
  p50: number;
  p95: number;
}

export function finite(values: (number | null)[]): number[] {
  return values.filter((v): v is number => v !== null && Number.isFinite(v));
}

export function quantileSorted(sorted: number[], q: number): number {
  if (sorted.length === 0) return NaN;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

export function summarize(values: (number | null)[]): Summary {
  const v = finite(values);
  const sorted = [...v].sort((a, b) => a - b);
  const n = v.length;
  const mean = n ? v.reduce((a, b) => a + b, 0) / n : NaN;
  const variance = n > 1 ? v.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1) : NaN;
  return {
    count: n,
    mean,
    min: sorted[0] ?? NaN,
    max: sorted[n - 1] ?? NaN,
    std: Math.sqrt(variance),
    p05: quantileSorted(sorted, 0.05),
    p50: quantileSorted(sorted, 0.5),
    p95: quantileSorted(sorted, 0.95),
  };
}

/** Price/load duration curve: values sorted descending against % of time exceeded. */
export function durationCurve(values: (number | null)[], maxPoints = 400): [number, number][] {
  const sorted = finite(values).sort((a, b) => b - a);
  const n = sorted.length;
  if (n === 0) return [];
  const step = Math.max(1, Math.floor(n / maxPoints));
  const out: [number, number][] = [];
  for (let i = 0; i < n; i += step) out.push([(100 * (i + 0.5)) / n, sorted[i]]);
  out.push([100, sorted[n - 1]]);
  return out;
}

export interface NegativePriceStats {
  intervals: number;
  hours: number;
  shareOfTime: number; // fraction of non-missing intervals
  longestRunHours: number;
  minimum: number;
  /** Mean of negative prices only. */
  meanNegative: number;
}

export function negativePrices(values: (number | null)[], resolutionMinutes: number): NegativePriceStats {
  let count = 0;
  let total = 0;
  let run = 0;
  let longest = 0;
  let min = Infinity;
  let sumNeg = 0;
  for (const v of values) {
    if (v === null) {
      run = 0;
      continue;
    }
    total++;
    if (v < 0) {
      count++;
      run++;
      sumNeg += v;
      longest = Math.max(longest, run);
      min = Math.min(min, v);
    } else run = 0;
  }
  const h = resolutionMinutes / 60;
  return {
    intervals: count,
    hours: count * h,
    shareOfTime: total ? count / total : NaN,
    longestRunHours: longest * h,
    minimum: count ? min : NaN,
    meanNegative: count ? sumNeg / count : NaN,
  };
}

/** Calendar-day aggregates in a given IANA time zone. */
export function dailyAggregates(
  timestamps: number[],
  values: (number | null)[],
  timeZone: string,
): { day: string; mean: number; min: number; max: number; spread: number; n: number }[] {
  const fmt = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
  const map = new Map<string, number[]>();
  timestamps.forEach((t, i) => {
    const v = values[i];
    if (v === null) return;
    const d = fmt.format(t);
    const arr = map.get(d) ?? [];
    arr.push(v);
    map.set(d, arr);
  });
  return [...map.entries()].map(([day, vs]) => {
    const min = Math.min(...vs);
    const max = Math.max(...vs);
    return { day, mean: vs.reduce((a, b) => a + b, 0) / vs.length, min, max, spread: max - min, n: vs.length };
  });
}

/**
 * Volatility measures for a price series:
 * - std of interval-to-interval changes,
 * - mean daily spread (max − min within a local day),
 * - annualised-style coefficient of variation of daily means is not used,
 *   because prices can be negative (log returns undefined).
 */
export function volatility(timestamps: number[], values: (number | null)[], timeZone: string) {
  const diffs: number[] = [];
  for (let i = 1; i < values.length; i++) {
    const a = values[i - 1];
    const b = values[i];
    if (a !== null && b !== null) diffs.push(b - a);
  }
  const daily = dailyAggregates(timestamps, values, timeZone);
  const spreads = daily.map((d) => d.spread);
  return {
    stdOfChanges: summarize(diffs).std,
    meanDailySpread: spreads.length ? spreads.reduce((a, b) => a + b, 0) / spreads.length : NaN,
    maxDailySpread: spreads.length ? Math.max(...spreads) : NaN,
    stdOfDailyMeans: summarize(daily.map((d) => d.mean)).std,
  };
}

/** Matrix of values by local day (rows) and local hour-of-day (columns), averaged. */
export function dayHourMatrix(
  timestamps: number[],
  values: (number | null)[],
  timeZone: string,
): { days: string[]; cells: [number, number, number][] } {
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
  });
  const acc = new Map<string, { sum: number; n: number }>();
  const days: string[] = [];
  timestamps.forEach((t, i) => {
    const v = values[i];
    if (v === null) return;
    const parts = fmt.formatToParts(t);
    const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
    const day = `${get("year")}-${get("month")}-${get("day")}`;
    const key = `${day}|${Number(get("hour"))}`;
    if (days[days.length - 1] !== day && !days.includes(day)) days.push(day);
    const cur = acc.get(key) ?? { sum: 0, n: 0 };
    cur.sum += v;
    cur.n++;
    acc.set(key, cur);
  });
  const cells: [number, number, number][] = [];
  for (const [key, { sum, n }] of acc) {
    const [day, hour] = key.split("|");
    cells.push([Number(hour), days.indexOf(day), sum / n]);
  }
  return { days, cells };
}

export interface MixTotals {
  key: string;
  label: string;
  color: string;
  renewable: boolean;
  energyMWh: number;
  share: number;
}

/** Energy by production type over the frame (MWh) and shares of total generation. */
export function mixTotals(frame: Frame): MixTotals[] {
  const h = frame.resolutionMinutes / 60;
  const rows: MixTotals[] = [];
  for (const s of frame.series) {
    if (PUBLIC_POWER_SPECIAL.has(s.key)) continue;
    const pt = productionType(s.key);
    const e = finite(s.values).reduce((a, v) => a + Math.max(0, v) * h, 0);
    if (e <= 0) continue;
    rows.push({
      key: s.key,
      label: pt?.label ?? s.key,
      color: pt?.color ?? "#999",
      renewable: pt?.renewable ?? false,
      energyMWh: e,
      share: 0,
    });
  }
  const total = rows.reduce((a, r) => a + r.energyMWh, 0);
  for (const r of rows) r.share = total ? r.energyMWh / total : 0;
  const order = PRODUCTION_TYPES.map((p) => p.key);
  return rows.sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key));
}

/**
 * Estimated carbon intensity of generation, gCO2eq/kWh, per interval, using
 * IPCC AR5 life-cycle medians (catalog.ts). Generation types without a factor
 * are excluded from numerator and denominator; `coverage` is the share of
 * generation that has a factor. This is an estimate of *production* intensity
 * and ignores imports.
 */
export function carbonIntensity(frame: Frame): { values: (number | null)[]; coverage: (number | null)[] } {
  const n = frame.timestamps.length;
  const values: (number | null)[] = new Array(n).fill(null);
  const coverage: (number | null)[] = new Array(n).fill(null);
  const gen = frame.series.filter((s) => !PUBLIC_POWER_SPECIAL.has(s.key));
  for (let i = 0; i < n; i++) {
    let known = 0;
    let all = 0;
    let emissions = 0;
    let any = false;
    for (const s of gen) {
      const v = s.values[i];
      if (v === null) continue;
      any = true;
      const p = Math.max(0, v);
      all += p;
      const f = productionType(s.key)?.gco2PerKwh;
      if (f !== null && f !== undefined) {
        known += p;
        emissions += p * f;
      }
    }
    if (any && known > 0) {
      values[i] = emissions / known;
      coverage[i] = all > 0 ? known / all : null;
    }
  }
  return { values, coverage };
}

export function seriesByKey(frame: Frame, key: string) {
  return frame.series.find((s) => s.key === key);
}

export interface DeliveryDay {
  day: string;
  mean: number;
  min: number;
  max: number;
}

/** Mean, minimum and maximum of every delivery day (midnight to midnight in Brussels) of `days` with at least 90 % of its prices, the latest first. */
export function deliveryDays(timestamps: number[], values: (number | null)[], stepMs: number, days: number[]): DeliveryDay[] {
  return [...days].sort((a, b) => b - a).flatMap((d) => {
    const start = deliveryDayStart(d);
    const end = deliveryDayStart(d + DAY); // 23 or 25 hours later when the clock changes
    const vals = finite(values.filter((_, i) => timestamps[i] >= start && timestamps[i] < end));
    if (vals.length < ((end - start) / stepMs) * 0.9) return [];
    return [{ day: formatDay(d), mean: vals.reduce((a, b) => a + b, 0) / vals.length, min: Math.min(...vals), max: Math.max(...vals) }];
  });
}

/** The latest day that most of the lists have (four out of five), or else the one that the most of them have: prices of different days cannot be compared. */
export function commonDay(lists: { day: string }[][]): string | null {
  const count = new Map<string, number>();
  for (const list of lists) for (const { day } of list) count.set(day, (count.get(day) ?? 0) + 1);
  const days = [...count].sort(([a], [b]) => b.localeCompare(a));
  const enough = 0.8 * lists.filter((l) => l.length).length;
  return (days.find(([, n]) => n >= enough) ?? days.sort(([, a], [, b]) => b - a)[0])?.[0] ?? null;
}

/**
 * Two frames with only the whole hours in which both have a value of the given series, so that their sums can be
 * compared, and how many hours those are.
 */
export function commonHours(a: Frame, keyA: string, b: Frame, keyB: string): { a: Frame; b: Frame; hours: number } {
  const HOUR = 3_600_000;
  const whole = (f: Frame, key: string) => {
    const count = new Map<number, number>();
    const values = f.series.find((s) => s.key === key)?.values ?? [];
    f.timestamps.forEach((t, i) => {
      const h = Math.floor(t / HOUR);
      if (values[i] != null) count.set(h, (count.get(h) ?? 0) + 1);
    });
    return new Set([...count].filter(([, n]) => n * f.resolutionMinutes >= 60).map(([h]) => h));
  };
  const inB = whole(b, keyB);
  const both = new Set([...whole(a, keyA)].filter((h) => inB.has(h)));
  const only = (f: Frame): Frame => ({ ...f, series: f.series.map((s) => ({ ...s, values: s.values.map((v, i) => (both.has(Math.floor(f.timestamps[i] / HOUR)) ? v : null)) })) });
  return { a: only(a), b: only(b), hours: both.size };
}
