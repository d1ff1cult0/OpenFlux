/**
 * Connector: day-ahead prices straight from SMARD.de (Bundesnetzagentur), for when Energy-Charts, which passes on
 * the same data, does not answer.
 *
 * Licence: CC BY 4.0, attribution "Bundesnetzagentur | SMARD.de", for all data of "Market data visuals"
 * (https://www.smard.de/en/datennutzung). The page also says that the licensing of wholesale prices is under
 * examination. The files state no licence themselves, so `licence` reads that page every day and refuses the
 * data as soon as the passage is not word for word the one that was checked on 2026-12-25: then somebody has to read it.
 *
 * SMARD has a file per series and week, from Monday 0:00 in Berlin. The numbers of the series are not documented;
 * each was found by comparing the week of 14 December 2026 with the prices of every zone from Energy-Charts: one
 * agrees to 2e-5 EUR/MWh in all quarter-hours, and the next best is more than 25 EUR/MWh off.
 */

import { cachedFetch } from "../cache";
import { archiveTtl, DAY, HOUR, MINUTE, type Range } from "../time";

const HOST = "https://www.smard.de";
export const TERMS_URL = `${HOST}/en/datennutzung`;

export const SERIES: Record<string, number> = {
  "DE-LU": 4169, AT: 4170, BE: 4996, NO2: 4997, DK1: 252, DK2: 253, FR: 254, "IT-North": 255, NL: 256, PL: 257, SE4: 258, CH: 259, SI: 260, CZ: 261, HU: 262,
};

const CHECKED_TERMS =
  "Data from the section Market data visuals , which can be downloaded showing longer periods of time from the Download section , is licensed under a Creative Commons Attribution 4.0 International Licence . " +
  "We are currently conducting a thorough examination of legal licensing issues relating to wholesale prices as part of the ongoing HEDWIG determination proceedings. " +
  "More information about the HEDWIG determination proceedings can be found here (in German). We are aiming to develop a new concept for the use of the data. " +
  "CC-BY 4.0 Data under a CC BY 4.0 licence may be shared, redistributed and adapted as long as appropriate credit is given.";
/** Without what an editor of the page can change without changing the meaning. */
const bare = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** Whether the page with the terms still says what was checked. */
export function termsHold(html: string): boolean {
  const text = html
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&#160;/g, " ");
  return bare(text).includes(bare(CHECKED_TERMS));
}

async function licence(): Promise<string> {
  const page = await cachedFetch("smard:terms", TERMS_URL, DAY);
  if (Date.now() - page.fetchedAt > 7 * DAY) throw new Error("the terms of SMARD.de could not be checked for a week");
  if (!termsHold(page.body)) throw new Error("the terms of SMARD.de have changed and have to be read again before its prices are used");
  return "CC BY 4.0 (creativecommons.org/licenses/by/4.0) from Bundesnetzagentur | SMARD.de";
}

const BERLIN_HOUR = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Berlin", hour: "2-digit", hourCycle: "h23" });

/** The weeks, from Monday 0:00 in Berlin, that overlap a range. */
export function weeks(range: Range): Range[] {
  const midnight = (day: number) => [day - 2 * HOUR, day - HOUR].find((t) => BERLIN_HOUR.format(t) === "00")!;
  const d = new Date(range.start);
  // The Monday on or before the start; one week more, as Monday begins in Berlin before it does in UTC.
  let monday = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - ((d.getUTCDay() + 6) % 7)) - 7 * DAY;
  const found: Range[] = [];
  for (; midnight(monday) < range.end; monday += 7 * DAY) {
    const week = { start: midnight(monday), end: midnight(monday + 7 * DAY) };
    if (week.end > range.start) found.push(week);
  }
  return found;
}

export interface Prices {
  points: { t: number; v: number }[];
  /** 60 for the time when the market had hours: SMARD then repeats a price four times. */
  minutes: 15 | 60;
  licence: string;
  endpoint: string;
  oldestFetch: number;
  latestFetch: number;
}

/** Day-ahead prices in EUR/MWh within a range (none for days that have no price yet); null if SMARD does not have the zone. */
export async function smardPrices(zone: string, range: Range): Promise<Prices | null> {
  const id = SERIES[zone];
  if (!id) return null;
  const stated = await licence();
  const base = `${HOST}/app/chart_data/${id}/DE/${id}_DE_quarterhour`;
  const points: Prices["points"] = [];
  const fetched: number[] = [];
  for (const week of weeks(range)) {
    // The first prices of a week are known on Sunday afternoon.
    if (week.start > Date.now() + DAY / 2) break;
    const res = await cachedFetch(`smard:price:${zone}:week=${new Date(week.start).toISOString().slice(0, 13)}`, `${base}_${week.start}.json`, archiveTtl(week)).catch((e) => {
      // Before it starts, a week may not be there yet.
      if (week.start > Date.now()) return null;
      throw e;
    });
    if (!res) break;
    fetched.push(res.fetchedAt);
    for (const [t, v] of (JSON.parse(res.body) as { series: [number, number | null][] }).series) if (v !== null && Number.isFinite(v) && t >= range.start && t < range.end) points.push({ t, v });
  }
  const perHour = new Map<number, Set<number>>();
  for (const { t, v } of points) perHour.set(Math.floor(t / HOUR), (perHour.get(Math.floor(t / HOUR)) ?? new Set()).add(v));
  const hourly = points.length > 0 && [...perHour.values()].every((x) => x.size === 1);
  return {
    points: hourly ? points.filter((p) => p.t % HOUR < 15 * MINUTE) : points,
    minutes: hourly ? 60 : 15,
    licence: stated,
    endpoint: `${base}_{week}.json`,
    oldestFetch: Math.min(...fetched, Date.now()),
    latestFetch: fetched.at(-1) ?? Date.now(),
  };
}
