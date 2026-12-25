/** Time handling. All internal timestamps are Unix milliseconds in UTC. */

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

export interface Range {
  start: number; // inclusive, ms UTC
  end: number; // exclusive, ms UTC
}

/** Parses YYYY-MM-DD as midnight UTC. */
export function parseDay(s: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new Error(`invalid date ${JSON.stringify(s)}, expected YYYY-MM-DD`);
  const t = Date.parse(`${s}T00:00:00Z`);
  if (!Number.isFinite(t)) throw new Error(`invalid date ${s}`);
  return t;
}

export function formatDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

export function startOfDayUtc(ms: number): number {
  return Math.floor(ms / DAY) * DAY;
}

const CET_HOUR = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Brussels", hour: "2-digit", hourCycle: "h23" });

/** Midnight in Brussels (and Berlin) at the start of a calendar day, given as that day's midnight in UTC: when a delivery day of the market begins. */
export function deliveryDayStart(day: number): number {
  return [day - 2 * HOUR, day - HOUR].find((t) => CET_HOUR.format(t) === "00")!;
}

const CET_DAY = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Brussels", year: "numeric", month: "2-digit", day: "2-digit" });

/** The delivery day in which a moment falls, given as that day's midnight in UTC. */
export const deliveryDay = (ms: number) => parseDay(CET_DAY.format(ms));

/** The delivery days with the dates of a range of UTC days. */
export const deliveryRange = (r: Range): Range => ({ start: deliveryDayStart(r.start), end: deliveryDayStart(r.end) });

/**
 * The full calendar months (UTC) that overlap a range. Upstream data is
 * fetched and stored per whole month, so a month is downloaded once and every
 * later query that touches it reuses the stored copy, whatever its exact
 * start and end dates.
 */
export function calendarMonths(r: Range): Range[] {
  const out: Range[] = [];
  if (!(r.start < r.end)) return out; // an empty range overlaps no month
  const d = new Date(r.start);
  let s = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
  while (s < r.end) {
    const m = new Date(s);
    const next = Date.UTC(m.getUTCFullYear(), m.getUTCMonth() + 1, 1);
    out.push({ start: s, end: next });
    s = next;
  }
  return out;
}

/** "YYYY-MM" label of the month starting at `ms`. */
export function monthLabel(ms: number): string {
  return new Date(ms).toISOString().slice(0, 7);
}

/**
 * How long a stored month stays valid before it is fetched again:
 * - the current month (or one that ended less than 3 days ago): 15 minutes,
 *   so new auction results and corrections appear quickly;
 * - a month that ended less than 60 days ago: 1 day, because providers revise
 *   provisional generation and load data for a few weeks;
 * - older months: never (null); the stored copy is the permanent archive.
 */
export function archiveTtl(month: Range, now = Date.now()): number | null {
  if (month.end > now - 3 * DAY) return 15 * MINUTE;
  if (month.end > now - 60 * DAY) return DAY;
  return null;
}

/** Parses a range from query parameters with defaults and a size limit. */
export function rangeFromQuery(params: URLSearchParams, defaultDays: number, maxDays = 400): Range {
  const now = Date.now();
  const end = params.get("end") ? parseDay(params.get("end")!) + DAY : startOfDayUtc(now) + DAY;
  const start = params.get("start") ? parseDay(params.get("start")!) : end - defaultDays * DAY;
  if (!(start < end)) throw new Error("start must be before end");
  if (end - start > maxDays * DAY) throw new Error(`range longer than ${maxDays} days`);
  return { start, end };
}
