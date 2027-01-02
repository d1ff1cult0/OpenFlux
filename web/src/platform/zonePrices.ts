/** The data behind the pages with the prices of today and tomorrow. */
import type { Zone } from "./catalog";
import { fromStore } from "./cache";
import { archiveMonths } from "./ingest";
import { addDays, deliveryDay, deliveryMonth, meanOf, monthsBefore, pricesOf, summarizeDay, summarizeMonth, type DaySummary, type MonthSummary, type Prices } from "./dayPrices";
import { enforce } from "./licensing";
import { dayAheadPrice } from "./sources/energyCharts";
import { HOUR, type Range } from "./time";
import { isWithheld, type Provenance, type Withheld } from "./types";

export interface DayPrices {
  prices: Prices;
  summary: DaySummary | null;
  provenance: Provenance[];
  withheld?: Withheld;
}

/** The prices of one delivery day; empty while they are not published or the source does not answer. */
export async function dayPrices(zone: Zone, day: string): Promise<DayPrices> {
  const range = deliveryDay(day);
  const none = { prices: { step: HOUR, points: [] }, summary: null, provenance: [] };
  try {
    const frame = enforce(await dayAheadPrice(zone.code, range, { partial: true }), `Day-ahead price ${zone.code}`);
    if (isWithheld(frame)) return { ...none, withheld: frame };
    const prices = pricesOf(frame);
    return { prices, summary: summarizeDay(prices, range), provenance: frame.provenance };
  } catch {
    return none;
  }
}

/** How far back the pages look for prices when those of today are not there. */
const LOOK_BACK_DAYS = 7;

/** The last day before `today` with prices, from what is stored; null if there is none in a week. */
export async function lastDayWithPrices(zone: Zone, today: string): Promise<{ day: string; prices: DayPrices } | null> {
  for (let n = 1; n <= LOOK_BACK_DAYS; n++) {
    const day = addDays(today, -n);
    const prices = await fromStore(() => dayPrices(zone, day));
    if (prices.summary) return { day, prices };
  }
  return null;
}

async function monthOf(zone: Zone, month: string, range: Range): Promise<MonthSummary | null> {
  try {
    const frame = enforce(await fromStore(() => dayAheadPrice(zone.code, range)), `Day-ahead price ${zone.code}`);
    return isWithheld(frame) ? null : summarizeMonth(month, frame);
  } catch {
    return null;
  }
}

/** The mean of the seven days up to and including today and of the seven before them, and the month so far. Asks nothing of the source. */
export async function recentPrices(zone: Zone, today: string): Promise<{ week: number | null; weekBefore: number | null; month: MonthSummary | null }> {
  const { end } = deliveryDay(today);
  const [week, weekBefore] = [6, 13].map((n) => deliveryDay(addDays(today, -n)).start);
  const name = today.slice(0, 7);
  const month = await monthOf(zone, name, { start: deliveryMonth(name).start, end });
  try {
    const frame = enforce(await fromStore(() => dayAheadPrice(zone.code, { start: weekBefore, end }, { partial: true })), `Day-ahead price ${zone.code}`);
    if (isWithheld(frame)) return { week: null, weekBefore: null, month };
    const prices = pricesOf(frame);
    return { week: meanOf(prices, { start: week, end }), weekBefore: meanOf(prices, { start: weekBefore, end: week }), month };
  } catch {
    return { week: null, weekBefore: null, month };
  }
}

/** A month in Brussels begins in the month before it in UTC, so the first month of the archive is not complete. */
const monthsShown = () => Math.max(0, Math.min(24, archiveMonths()) - 1);
/** Closed months hardly change, and to read two years takes a moment. */
const KEEP_MS = 6 * HOUR;
const kept = new Map<string, { at: number; months: Promise<MonthSummary[]> }>();

/** The months before this one that are in the archive, the latest first. Asks nothing of the source. */
export function priceMonths(zone: Zone, today: string): Promise<MonthSummary[]> {
  const key = `${zone.code} ${today.slice(0, 7)}`;
  const known = kept.get(key);
  if (known && Date.now() - known.at < KEEP_MS) return known.months;
  const months = Promise.all(monthsBefore(today, monthsShown()).map((m) => monthOf(zone, m, deliveryMonth(m)))).then((all) => all.filter((m) => m !== null));
  kept.set(key, { at: Date.now(), months });
  // An archive that is still being filled is looked at again on the next visit.
  void months.then((all) => all.length < monthsShown() && kept.delete(key));
  return months;
}
