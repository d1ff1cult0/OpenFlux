/**
 * Connector: ENTSO-E Transparency Platform RESTful API.
 *
 * Requires a security token (environment variable ENTSOE_SECURITY_TOKEN). The
 * token is only used to build request URLs; it is never part of a cache key,
 * provenance record, log line or response.
 *
 * Licence: see licensing.ts. Day-ahead prices (document type A44) belong to
 * the NEMOs and are NOT on the free re-use list; this connector marks them
 * restricted, so in public data mode the API layer withholds them.
 */

import { cachedFetch } from "../cache";
import { entsoeLicense } from "../licensing";
import { alignToGrid, assess, type RawPoint } from "../quality";
import { type Range, archiveTtl, calendarMonths } from "../time";
import type { Frame } from "../types";

const BASE = "https://web-api.tp.entsoe.eu/api";

export function entsoeConfigured(): boolean {
  return Boolean(process.env.ENTSOE_SECURITY_TOKEN);
}

function ymdhm(ms: number): string {
  return new Date(ms).toISOString().replace(/[-:T]/g, "").slice(0, 12);
}

const RES_MIN: Record<string, number> = { PT15M: 15, PT30M: 30, PT60M: 60 };

/**
 * Minimal parser for Publication/GL MarketDocument time series. Handles
 * curve type A03 (variable-sized blocks: a missing position repeats the
 * previous value) by forward-filling within a period.
 */
export function parseTimeSeriesXml(xml: string, valueTag: string): { points: RawPoint[]; resolution: number } {
  const points: RawPoint[] = [];
  let resolution = 60;
  const periods = xml.split("<Period>").slice(1);
  const curveA03 = /<curveType>A03<\/curveType>/.test(xml);
  for (const p of periods) {
    const start = Date.parse(/<start>([^<]+)<\/start>/.exec(p)?.[1] ?? "");
    const end = Date.parse(/<end>([^<]+)<\/end>/.exec(p)?.[1] ?? "");
    const resTag = /<resolution>([^<]+)<\/resolution>/.exec(p)?.[1] ?? "PT60M";
    const res = RES_MIN[resTag];
    if (!res || !Number.isFinite(start)) continue;
    resolution = res;
    const byPos = new Map<number, number>();
    const re = new RegExp(`<position>(\\d+)</position>\\s*<${valueTag}>([^<]+)</${valueTag}>`, "g");
    for (let m = re.exec(p); m; m = re.exec(p)) byPos.set(Number(m[1]), Number(m[2]));
    const n = Number.isFinite(end) ? Math.round((end - start) / (res * 60_000)) : Math.max(0, ...byPos.keys());
    let last: number | null = null;
    for (let pos = 1; pos <= n; pos++) {
      let v = byPos.get(pos);
      if (v === undefined && curveA03 && last !== null) v = last;
      if (v !== undefined) {
        last = v;
        points.push({ t: start + (pos - 1) * res * 60_000, v });
      }
    }
  }
  return { points, resolution };
}

async function fetchDocument(
  params: Record<string, string>,
  range: Range,
  valueTag: string,
  documentType: string,
  dataset: string,
): Promise<Frame> {
  const token = process.env.ENTSOE_SECURITY_TOKEN;
  if (!token) throw new Error("ENTSO-E connector is not configured (ENTSOE_SECURITY_TOKEN unset)");
  const all: RawPoint[] = [];
  let res = 60;
  let oldest = Date.now();
  for (const c of calendarMonths(range)) {
    const q = new URLSearchParams({ ...params, periodStart: ymdhm(c.start), periodEnd: ymdhm(c.end) });
    const key = `entsoe:${q}`; // no token in the key
    const r = await cachedFetch(key, `${BASE}?securityToken=${encodeURIComponent(token)}&${q}`, archiveTtl(c), 60_000);
    oldest = Math.min(oldest, r.fetchedAt);
    if (r.body.includes("<Acknowledgement_MarketDocument")) continue; // "no matching data"
    const parsed = parseTimeSeriesXml(r.body, valueTag);
    res = parsed.resolution;
    all.push(...parsed.points);
  }
  const aligned = alignToGrid(all, range.start, range.end, res);
  const series = [{ key: dataset, label: dataset, unit: valueTag === "price.amount" ? "EUR/MWh" : "MW", values: aligned.values }];
  return {
    timestamps: aligned.timestamps,
    resolutionMinutes: res,
    series,
    provenance: [
      {
        source: "ENTSO-E Transparency Platform",
        dataset,
        endpoint: `${BASE} (documentType=${documentType})`,
        retrievedAt: new Date(oldest).toISOString(),
        status: "delayed",
        license: entsoeLicense(documentType),
      },
    ],
    quality: assess(aligned.timestamps, series, aligned.duplicates),
  };
}

/** Day-ahead prices, document type A44. Restricted (NEMO-owned). */
export function entsoeDayAheadPrices(eic: string, range: Range): Promise<Frame> {
  return fetchDocument(
    { documentType: "A44", in_Domain: eic, out_Domain: eic },
    range,
    "price.amount",
    "A44",
    `Day-ahead price (ENTSO-E), ${eic}`,
  );
}

/** Actual total load, document type A65, process type A16. */
export function entsoeActualLoad(eic: string, range: Range): Promise<Frame> {
  return fetchDocument(
    { documentType: "A65", processType: "A16", outBiddingZone_Domain: eic },
    range,
    "quantity",
    "A65",
    `Actual total load (ENTSO-E), ${eic}`,
  );
}
