/** The data behind the pages with the prices of today and tomorrow. */
import type { Zone } from "./catalog";
import { fromStore } from "./cache";
import { archiveMonths } from "./ingest";
import { deliveryDay, deliveryMonth, monthsBefore, pricesOf, summarizeDay, summarizeMonth, type DaySummary, type MonthSummary, type Prices } from "./dayPrices";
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
    const frame = enforce(await dayAheadPrice(zone.code, range), `Day-ahead price ${zone.code}`);
    if (isWithheld(frame)) return { ...none, withheld: frame };
    const prices = pricesOf(frame);
    return { prices, summary: summarizeDay(prices, range), provenance: frame.provenance };
  } catch {
    return none;
  }
}

async function monthOf(zone: Zone, month: string, range: Range): Promise<MonthSummary | null> {
  try {
    const frame = enforce(await fromStore(() => dayAheadPrice(zone.code, range)), `Day-ahead price ${zone.code}`);
    return isWithheld(frame) ? null : summarizeMonth(month, frame);
  } catch {
    return null;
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
