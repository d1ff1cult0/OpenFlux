/**
 * Connector: Energy-Charts API v2 (Fraunhofer ISE), https://api.energy-charts.info
 *
 * Licence: "Unless stated otherwise, the data provided by the Energy-Charts API
 * is licensed under CC BY 4.0. Proper attribution to Energy-Charts.info as the
 * source is required." Day-ahead prices are CC BY 4.0 (Bundesnetzagentur |
 * SMARD.de) for a listed set of zones and restricted to private/internal use
 * for all others. Every v2 response states its licence in a `license` field;
 * this connector classifies each response individually and never assumes.
 *
 * Data is fetched per whole calendar month and stored in the local archive
 * (see cache.ts and time.ts archiveTtl): closed months are kept permanently,
 * recent months are re-checked for revisions, and every query, whatever its
 * exact dates, reuses the stored months and is cut to its range afterwards.
 */

import { cachedFetch, hostOutages } from "../cache";
import { classifyLicenseText } from "../licensing";
import { alignToGrid, assess, type RawPoint } from "../quality";
import { type Range, archiveTtl, calendarMonths, monthLabel, DAY, HOUR } from "../time";
import type { DataStatus, Frame, License, Provenance, Series } from "../types";
import { nameOf, type Published, publishedFlows, publishedPower } from "./publishers";
import { type Prices, smardPrices, TERMS_URL } from "./smard";

const BASE = "https://api.energy-charts.info/v2";
const SOURCE = "Energy-Charts (Fraunhofer ISE)";

interface V2Envelope {
  endpoint: string;
  timezone: string;
  interval_minutes: number;
  unit: string;
  license: string | null;
  series: { id: string; name: string; unit?: string }[];
  data: { timestamp: string; values: Record<string, number | null> }[];
  attributes?: Record<string, string>;
}

function licenseOf(text: string | null): License {
  const cls = classifyLicenseText(text);
  const smard = text?.includes("SMARD");
  return {
    text: text ?? "No licence statement in response",
    class: cls,
    attribution:
      cls === "open"
        ? smard
          ? "Bundesnetzagentur | SMARD.de, via Energy-Charts.info (CC BY 4.0)"
          : "Energy-Charts.info (CC BY 4.0)"
        : "Energy-Charts.info (restricted to private and internal use)",
    url: cls === "open" ? "https://creativecommons.org/licenses/by/4.0/" : "https://energy-charts.info/publishing-notes.html",
  };
}

function isoDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** What the cache calls one endpoint with its parameters, for all months. */
export const datasetName = (endpoint: "price" | "public_power" | "cbpf", params: Record<string, string>) => `energy-charts:${endpoint}:${new URLSearchParams(params)}`;

/** Fetches one endpoint over a range as whole stored months and merges them. */
async function fetchChunks(endpoint: Parameters<typeof datasetName>[0], params: Record<string, string>, range: Range): Promise<{
  envelopes: V2Envelope[];
  oldestFetch: number;
  latestFetch: number;
}> {
  const chunks = calendarMonths(range);
  const results = await Promise.all(
    chunks.map(async (c) => {
      // Energy-Charts interprets day dates in the zone's local time; request
      // one day of margin on both sides and cut to the exact UTC range later.
      // Nothing is known beyond tomorrow, and a long period takes the source longer.
      const q = new URLSearchParams({ ...params, start: isoDay(c.start - DAY), end: isoDay(Math.min(c.end, Math.max(c.start, Date.now()) + 2 * DAY)) });
      const url = `${BASE}/${endpoint}?${q}`;
      // Key by month, not by the exact request, so the archive has one entry per month.
      const key = `${datasetName(endpoint, params)}:month=${monthLabel(c.start)}`;
      const res = await cachedFetch(key, url, archiveTtl(c));
      return { env: JSON.parse(res.body) as V2Envelope, fetchedAt: res.fetchedAt };
    }),
  );
  return {
    envelopes: results.map((r) => r.env),
    oldestFetch: Math.min(...results.map((r) => r.fetchedAt)),
    // The last month: closed months are kept, and their age says nothing about the source.
    latestFetch: results.at(-1)?.fetchedAt ?? Date.now(),
  };
}

function statusFor(range: Range, fetchedAt: number): DataStatus {
  return range.end > fetchedAt - DAY ? "delayed" : "historical";
}

/**
 * Builds a frame from v2 envelopes. Chunks may differ in resolution (e.g. a
 * market moving from hourly to 15-minute products); the frame uses the
 * coarsest resolution present and averages finer data into it.
 */
function toFrame(
  envelopes: V2Envelope[],
  range: Range,
  pick: { id: string; key: string; label: string; scale?: number; unit?: string }[] | null,
  provenance: Omit<Provenance, "license">,
): Frame {
  const res = Math.max(...envelopes.map((e) => e.interval_minutes || 60));
  const license = licenseOf(
    envelopes.map((e) => e.license).find((l) => classifyLicenseText(l) === "restricted") ?? envelopes[0]?.license ?? null,
  );
  const idsInData = new Map<string, { name: string; unit?: string }>();
  for (const e of envelopes) for (const s of e.series) idsInData.set(s.id, { name: s.name, unit: s.unit });
  type Pick = { id: string; key: string; label: string; scale?: number; unit?: string };
  const wanted: Pick[] =
    pick ?? [...idsInData.entries()].map(([id, s]) => ({ id, key: s.name, label: s.name, unit: s.unit ?? envelopes[0]?.unit }));
  let duplicates = 0;
  let timestamps: number[] = [];
  const series: Series[] = wanted.map((w) => {
    const buckets = new Map<number, { sum: number; n: number }>();
    for (const e of envelopes) {
      for (const row of e.data) {
        const t = Date.parse(row.timestamp);
        const v = row.values[w.id];
        if (v === null || v === undefined || !Number.isFinite(v)) continue;
        const b = range.start + Math.floor((t - range.start) / (res * 60_000)) * res * 60_000;
        const cur = buckets.get(b) ?? { sum: 0, n: 0 };
        cur.sum += v * (w.scale ?? 1);
        cur.n += 1;
        buckets.set(b, cur);
      }
    }
    const points: RawPoint[] = [...buckets.entries()].map(([t, s]) => ({ t, v: s.sum / s.n }));
    const aligned = alignToGrid(points, range.start, range.end, res);
    timestamps = aligned.timestamps;
    duplicates += aligned.duplicates;
    return { key: w.key, label: w.label, unit: w.unit ?? envelopes[0]?.unit ?? "", values: aligned.values };
  });
  if (series.length === 0) timestamps = alignToGrid([], range.start, range.end, res).timestamps;
  return {
    timestamps,
    resolutionMinutes: res,
    series,
    provenance: [{ ...provenance, license }],
    quality: assess(timestamps, series, duplicates),
  };
}

export interface Options {
  /** Go on with the months that are there when another cannot be had: its values are then missing, which the quality of the frame tells. Without it, a missing month is an error. */
  partial?: boolean;
}

/** The months that could be had; fails if one is missing, or with `partial` if all are. */
async function monthsOf<T>(jobs: Promise<T>[], partial = false): Promise<T[]> {
  const results = await Promise.allSettled(jobs);
  const there = results.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
  const failed = results.find((r) => r.status === "rejected");
  if (failed && !(partial && there.length)) throw failed.reason;
  return there;
}

const PRICE = "day_ahead_price";

/** Prices from SMARD in the shape of Energy-Charts, which has them from there. */
const asEnvelope = (p: Prices): V2Envelope => ({
  endpoint: p.endpoint,
  timezone: "UTC",
  interval_minutes: p.minutes,
  unit: "EUR/MWh",
  license: p.licence,
  series: [{ id: PRICE, name: "Day-ahead price" }],
  data: p.points.map(({ t, v }) => ({ timestamp: new Date(t).toISOString(), values: { [PRICE]: v } })),
});

/** After this time without an answer of Energy-Charts, the prices of recent months come from SMARD. */
const PATIENCE_MS = HOUR;
type Chunks = Awaited<ReturnType<typeof fetchChunks>>;

/** Whether a stored month needs no other source: it is closed or recent, or Energy-Charts answers. */
function goodEnough(stored: Chunks, part: Range): boolean {
  const ttl = archiveTtl(calendarMonths(part)[0]);
  const age = Date.now() - stored.latestFetch;
  // After a restart no outage is known yet, but then a copy that is long overdue tells as much.
  const down = hostOutages().some((o) => o.host === new URL(BASE).host) || (ttl !== null && age > ttl + 6 * HOUR);
  return !down || ttl === null || age < PATIENCE_MS;
}

/** How many minutes of a part have a price. */
const covered = (e: V2Envelope, part: Range) =>
  e.interval_minutes * e.data.filter((r) => Date.parse(r.timestamp) >= part.start && Date.parse(r.timestamp) < part.end && r.values[PRICE] != null).length;

/** The prices of one month, or of the part of it that is asked for: from SMARD if Energy-Charts is down and SMARD has at least as many. */
async function priceMonth(zone: string, part: Range): Promise<{ direct: boolean; chunk: Chunks }> {
  const own = await fetchChunks("price", { bzn: zone }, part).catch((e: Error) => e);
  const stored = own instanceof Error ? null : own;
  if (stored && goodEnough(stored, part)) return { direct: false, chunk: stored };
  const other = await smardPrices(zone, part).catch((e: Error) => void console.warn(`[prices] ${zone}: ${e.message}`));
  if (other) {
    const envelope = asEnvelope(other);
    if (!stored || (other.latestFetch >= stored.latestFetch && covered(envelope, part) >= covered(stored.envelopes[0], part)))
      return { direct: true, chunk: { envelopes: [envelope], oldestFetch: other.oldestFetch, latestFetch: other.latestFetch } };
  }
  if (!stored) throw own;
  return { direct: false, chunk: stored };
}

/** Day-ahead prices (EUR/MWh) for a bidding zone. */
export async function dayAheadPrice(zone: string, range: Range, { partial }: Options = {}): Promise<Frame> {
  const months = await monthsOf(calendarMonths(range).map((m) => priceMonth(zone, { start: Math.max(m.start, range.start), end: Math.min(m.end, range.end) })), partial);
  const pick = [{ id: PRICE, key: zone, label: `Day-ahead price ${zone}`, unit: "EUR/MWh" }];
  const describe = (direct: boolean): Provenance[] => {
    const chunks = months.filter((m) => m.direct === direct).map((m) => m.chunk);
    if (!chunks.length) return [];
    const oldest = Math.min(...chunks.map((c) => c.oldestFetch));
    const texts = chunks.flatMap((c) => c.envelopes.map((e) => e.license));
    const text = texts.find((l) => classifyLicenseText(l) === "restricted") ?? texts[0];
    return [
      {
        dataset: `Day-ahead price, ${zone}`,
        retrievedAt: new Date(oldest).toISOString(),
        latestRetrievedAt: new Date(chunks.at(-1)!.latestFetch).toISOString(),
        status: statusFor(range, oldest),
        ...(direct
          ? {
              source: "SMARD.de (Bundesnetzagentur)",
              endpoint: chunks[0].envelopes[0].endpoint,
              license: { ...licenseOf(text), attribution: "Bundesnetzagentur | SMARD.de (CC BY 4.0)" },
              note: `Taken from SMARD.de itself, as Energy-Charts did not answer. Terms: ${TERMS_URL}`,
            }
          : { source: SOURCE, endpoint: `${BASE}/price?bzn=${zone}`, license: licenseOf(text) }),
      },
    ];
  };
  const provenance = [...describe(false), ...describe(true)];
  return { ...toFrame(months.flatMap((m) => m.chunk.envelopes), range, pick, provenance[0]), provenance };
}

/** Data of a publisher in the shape of Energy-Charts, which has it from there. */
function published(endpoint: string, unit: string, p: Published): V2Envelope {
  const ids = [...new Set([...p.rows.values()].flatMap((r) => Object.keys(r)))];
  return {
    endpoint,
    timezone: "UTC",
    interval_minutes: p.minutes,
    unit,
    license: p.licence,
    series: ids.map((id) => ({ id, name: nameOf(id), ...(id.startsWith("renewable_share") && { unit: "%" }) })),
    data: [...p.rows].map(([t, values]) => ({ timestamp: new Date(t).toISOString(), values })),
  };
}

/** One month, or a part of it, of generation or flows. While Energy-Charts is down it goes on, where the stored copy ends, with data from the publisher. */
async function monthWithRest(endpoint: "public_power" | "cbpf", country: string, part: Range): Promise<{ stored: Chunks | null; rest: { envelope: V2Envelope; from: Published } | null }> {
  const own = await fetchChunks(endpoint, { country }, part).catch((e: Error) => e);
  const stored = own instanceof Error ? null : own;
  if (stored && goodEnough(stored, part)) return { stored, rest: null };
  const last = stored?.envelopes[0];
  const end = last?.data.length ? Date.parse(last.data[last.data.length - 1].timestamp) + last.interval_minutes * 60_000 : part.start;
  const missing = { start: Math.max(end, part.start), end: Math.min(part.end, Date.now()) };
  if (missing.start < missing.end) {
    const get = endpoint === "cbpf" ? publishedFlows : publishedPower;
    const from = await get(country, missing).catch((e: Error) => void console.warn(`[${endpoint}] ${country}: ${e.message}`));
    if (from && from.rows.size) return { stored, rest: { envelope: published(endpoint, endpoint === "cbpf" ? "GW" : "MW", from), from } };
  }
  if (!stored) throw own;
  return { stored, rest: null };
}

/** The months of a range, and where they are from. */
async function countryData(endpoint: "public_power" | "cbpf", country: string, range: Range, { partial }: Options, dataset: string, note?: string): Promise<{ envelopes: V2Envelope[]; provenance: Provenance[] }> {
  const months = await monthsOf(calendarMonths(range).map((m) => monthWithRest(endpoint, country, { start: Math.max(m.start, range.start), end: Math.min(m.end, range.end) })), partial);
  const stored = months.flatMap((m) => m.stored ?? []);
  const rest = months.flatMap((m) => m.rest ?? []);
  const provenance: Provenance[] = [];
  if (stored.length) {
    const oldest = Math.min(...stored.map((c) => c.oldestFetch));
    const texts = stored.flatMap((c) => c.envelopes.map((e) => e.license));
    provenance.push({
      source: SOURCE,
      dataset,
      endpoint: `${BASE}/${endpoint}?country=${country}`,
      retrievedAt: new Date(oldest).toISOString(),
      latestRetrievedAt: new Date(stored.at(-1)!.latestFetch).toISOString(),
      status: statusFor(range, oldest),
      license: licenseOf(texts.find((l) => classifyLicenseText(l) === "restricted") ?? texts[0]),
      ...(note && { note }),
    });
  }
  if (rest.length) {
    const { from } = rest.at(-1)!;
    const oldest = Math.min(...rest.map((r) => r.from.oldestFetch));
    provenance.push({
      source: from.source,
      dataset,
      endpoint: from.endpoint,
      retrievedAt: new Date(oldest).toISOString(),
      latestRetrievedAt: new Date(from.latestFetch).toISOString(),
      status: statusFor(range, oldest),
      license: { text: from.licence, class: classifyLicenseText(from.licence), attribution: from.attribution, url: "https://creativecommons.org/licenses/by/4.0/" },
      note: [from.note, note].filter(Boolean).join(" "),
    });
  }
  return { envelopes: months.flatMap((m) => [...(m.stored?.envelopes ?? []), ...(m.rest ? [m.rest.envelope] : [])]), provenance };
}

/** Public net generation by production type, load and renewable shares (MW / %). */
export async function publicPower(country: string, range: Range, options: Options = {}): Promise<Frame> {
  const { envelopes, provenance } = await countryData("public_power", country, range, options, `Public net electricity generation and load, ${country.toUpperCase()}`);
  return { ...toFrame(envelopes, range, null, provenance[0]), provenance };
}

/** Cross-border physical flows (MW; positive = import). */
export async function crossBorderFlows(country: string, range: Range, options: Options = {}): Promise<Frame> {
  const { envelopes, provenance } = await countryData("cbpf", country, range, options, `Cross-border physical flows, ${country.toUpperCase()}`, "Positive values are imports, negative values exports.");
  const ids = new Map<string, string>();
  for (const e of envelopes) for (const s of e.series) ids.set(s.id, s.name);
  const pick = [...ids.entries()].map(([id, name]) => ({
    id,
    key: id,
    label: id === "sum" ? "Net (all borders)" : name,
    scale: envelopes[0]?.unit === "GW" ? 1000 : 1,
    unit: "MW",
  }));
  return { ...toFrame(envelopes, range, pick, provenance[0]), provenance };
}
