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

import { cachedFetch } from "../cache";
import { classifyLicenseText } from "../licensing";
import { alignToGrid, assess, type RawPoint } from "../quality";
import { type Range, archiveTtl, calendarMonths, monthLabel, DAY } from "../time";
import type { DataStatus, Frame, License, Provenance, Series } from "../types";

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

/** Fetches one endpoint over a range as whole stored months and merges them. */
async function fetchChunks(endpoint: string, params: Record<string, string>, range: Range): Promise<{
  envelopes: V2Envelope[];
  oldestFetch: number;
  latestFetch: number;
}> {
  const chunks = calendarMonths(range);
  const results = await Promise.all(
    chunks.map(async (c) => {
      // Energy-Charts interprets day dates in the zone's local time; request
      // one day of margin on both sides and cut to the exact UTC range later.
      const q = new URLSearchParams({ ...params, start: isoDay(c.start - DAY), end: isoDay(c.end) });
      const url = `${BASE}/${endpoint}?${q}`;
      // Key by month, not by the exact request, so the archive has one entry per month.
      const key = `energy-charts:${endpoint}:${new URLSearchParams(params)}:month=${monthLabel(c.start)}`;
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

/** Day-ahead prices (EUR/MWh) for a bidding zone. */
export async function dayAheadPrice(zone: string, range: Range): Promise<Frame> {
  const { envelopes, oldestFetch, latestFetch } = await fetchChunks("price", { bzn: zone }, range);
  return toFrame(envelopes, range, [{ id: "day_ahead_price", key: zone, label: `Day-ahead price ${zone}`, unit: "EUR/MWh" }], {
    source: SOURCE,
    dataset: `Day-ahead price, ${zone}`,
    endpoint: `${BASE}/price?bzn=${zone}`,
    retrievedAt: new Date(oldestFetch).toISOString(),
    latestRetrievedAt: new Date(latestFetch).toISOString(),
    status: statusFor(range, oldestFetch),
  });
}

/** Public net generation by production type, load and renewable shares (MW / %). */
export async function publicPower(country: string, range: Range): Promise<Frame> {
  const { envelopes, oldestFetch, latestFetch } = await fetchChunks("public_power", { country }, range);
  return toFrame(envelopes, range, null, {
    source: SOURCE,
    dataset: `Public net electricity generation and load, ${country.toUpperCase()}`,
    endpoint: `${BASE}/public_power?country=${country}`,
    retrievedAt: new Date(oldestFetch).toISOString(),
    latestRetrievedAt: new Date(latestFetch).toISOString(),
    status: statusFor(range, oldestFetch),
  });
}

/** Cross-border physical flows (MW; positive = import). */
export async function crossBorderFlows(country: string, range: Range): Promise<Frame> {
  const { envelopes, oldestFetch, latestFetch } = await fetchChunks("cbpf", { country }, range);
  const ids = new Map<string, string>();
  for (const e of envelopes) for (const s of e.series) ids.set(s.id, s.name);
  const pick = [...ids.entries()].map(([id, name]) => ({
    id,
    key: id,
    label: id === "sum" ? "Net (all borders)" : name,
    scale: envelopes[0]?.unit === "GW" ? 1000 : 1,
    unit: "MW",
  }));
  return toFrame(envelopes, range, pick, {
    source: SOURCE,
    dataset: `Cross-border physical flows, ${country.toUpperCase()}`,
    endpoint: `${BASE}/cbpf?country=${country}`,
    retrievedAt: new Date(oldestFetch).toISOString(),
    latestRetrievedAt: new Date(latestFetch).toISOString(),
    status: statusFor(range, oldestFetch),
    note: "Positive values are imports, negative values exports.",
  });
}
