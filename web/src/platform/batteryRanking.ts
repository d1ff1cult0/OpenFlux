/** The value of the same batteries in every price zone, from what is stored. It takes seconds of work, so it is kept for hours and done in parts. */
import type { Battery } from "../engine/battery";
import { batteryValue, behindMeter, HOME_FEES, lastMonths, STANDARD_EFFICIENCY, STANDARD_HOURS, totals, type DayValue, type HomeValue, type ZoneBattery } from "./batteryValue";
import { fromStore } from "./cache";
import { OPEN_PRICE_ZONES, type Zone } from "./catalog";
import { addDays, deliveryDay, pricesOf } from "./dayPrices";
import { enforce } from "./licensing";
import { langsOf } from "./priceLang";
import { dayAheadPrice } from "./sources/energyCharts";
import { HOUR, MINUTE } from "./time";
import { isWithheld, type Provenance } from "./types";

export interface BatteryRanking {
  start: string;
  end: string;
  rows: ZoneBattery[];
  provenance: Provenance[];
}

/** Lets other requests go first. */
const breathe = () => new Promise((r) => setImmediate(r));

async function valueOf(zone: Zone, period: { start: string; end: string }): Promise<{ row: ZoneBattery; provenance: Provenance[] } | null> {
  try {
    const range = { start: deliveryDay(period.start).start, end: deliveryDay(period.end).end };
    const frame = enforce(await fromStore(() => dayAheadPrice(zone.code, range)), `Day-ahead price ${zone.code}`);
    if (isWithheld(frame)) return null;
    const prices = pricesOf(frame);
    const value = async (battery: Battery) => {
      const days: DayValue[] = [];
      for (let start = period.start; start <= period.end; start = addDays(start, 30)) {
        await breathe();
        const end = addDays(start, 29);
        const part = { start, end: end < period.end ? end : period.end };
        days.push(...batteryValue(prices, part, battery).days);
      }
      const t = totals({ days, incomplete: 0 }, battery.hours);
      // A year with more than a month of gaps says nothing about a year.
      if (!t || t.days < 335) throw new Error(`no year of prices for ${zone.code}`);
      return t;
    };
    const values = [];
    for (const hours of STANDARD_HOURS) values.push(await value({ hours, efficiency: STANDARD_EFFICIENCY, cost: 0 }));
    const home: HomeValue[] = [];
    for (const fee of langsOf(zone).length > 1 ? HOME_FEES : []) {
      const at = (ownUse: boolean) => value(behindMeter({ hours: 2, efficiency: STANDARD_EFFICIENCY }, { fee, ownUse }));
      const grid = await at(false);
      home.push({ fee, grid, use: fee ? await at(true) : grid });
    }
    return { row: { zone: zone.code, name: zone.name, values, minutes: prices.step / MINUTE, ...(home.length && { home }) }, provenance: frame.provenance };
  } catch {
    return null;
  }
}

async function rank(today: string): Promise<BatteryRanking> {
  const period = lastMonths(today, 12);
  const found = [];
  for (const zone of OPEN_PRICE_ZONES) found.push(await valueOf(zone, period));
  const there = found.filter((f) => f !== null);
  return { ...period, rows: there.map((f) => f.row).sort((a, b) => b.values[1].perYear - a.values[1].perYear), provenance: there.flatMap((f) => f.provenance) };
}

/** Prices of the last weeks can still be completed. */
const KEEP_MS = 12 * HOUR;
interface Kept {
  at: number;
  month: string;
  ranking: Promise<BatteryRanking>;
}
// Shared through globalThis: instrumentation and pages may be bundled as separate module instances.
const g = globalThis as unknown as { __openfluxBattery?: Kept };

/** The ranking for the twelve months before this one. The server asks for it when it starts, so that no visitor waits for the first one. */
export function batteryRanking(today: string): Promise<BatteryRanking> {
  const month = today.slice(0, 7);
  const kept = (g.__openfluxBattery ??= { at: 0, month: "", ranking: Promise.resolve(null as never) });
  if (kept.month === month && Date.now() - kept.at < KEEP_MS) return kept.ranking;
  const first = kept.month === "";
  Object.assign(kept, { at: Date.now(), month });
  const next = rank(today).then((ranking) => {
    // An archive that is still being filled is looked at again after an hour.
    if (ranking.rows.length < OPEN_PRICE_ZONES.length) kept.at = Date.now() - KEEP_MS + HOUR;
    return ranking;
  });
  // Nobody waits for a renewal: the old ranking stays until the new one is there, and says for which months it is.
  if (first) kept.ranking = next;
  else void next.then((ranking) => (kept.ranking = Promise.resolve(ranking)));
  return kept.ranking;
}
