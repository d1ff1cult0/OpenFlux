/**
 * The public OpenFlux API (v1): shared response envelope, licence handling,
 * limits and CORS.
 *
 * Rules, whatever the server's data mode:
 * - Only openly licensed data is served (CC BY 4.0, CC0, public domain, as
 *   classified per upstream response by licensing.ts). Anything else is
 *   answered with HTTP 451 and the licence statement, never with the data.
 * - Every data response names the licence, the attribution the provider asks
 *   for, and what OpenFlux changed (CC BY 4.0 section 3(a)(1)(B)).
 * - Upstream services are never called per API request beyond the platform's
 *   month archive (cache.ts): a month is fetched once, then served from the
 *   archive. Requests are limited to 93 days and to one zone or country.
 * - Restricted sources (ENTSO-E prices, EPEX market data) and weather model
 *   data are not part of the API; see the API documentation page.
 */

import { UpstreamError } from "./cache";
import { frameIsOpen } from "./licensing";
import { type Decision, RateLimiter, clientKey } from "./ratelimit";
import { DAY, type Range, formatDay, parseDay, startOfDayUtc } from "./time";
import type { Frame } from "./types";

export const API_VERSION = "openflux/v1";
export const MAX_DAYS = 93;
/** Prices are one short series, so a whole year fits in one answer. */
export const MAX_PRICE_DAYS = 366;
/** Earliest date served: Energy-Charts' public series start in 2015. */
export const EARLIEST = "2015-01-01";
export const DOCS_URL = "/engineer/api";
/** Weather: history the forecast endpoint actually holds (about 73 days), and its forecast horizon. */
export const WEATHER_PAST_DAYS = 70;
export const WEATHER_AHEAD_DAYS = 6;

const NOTICE =
  "Provided by OpenFlux without warranty. OpenFlux is not affiliated with or endorsed by the data providers. Check the licence and attribution of every dataset before re-use.";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Expose-Headers": "Retry-After, X-RateLimit-Limit, X-RateLimit-Remaining, Link",
  "Access-Control-Max-Age": "86400",
};

export function apiJson(body: unknown, init: { status?: number; maxAge?: number; headers?: Record<string, string> } = {}): Response {
  return Response.json(body, {
    status: init.status ?? 200,
    headers: {
      ...CORS,
      "Cache-Control": init.maxAge ? `public, max-age=${init.maxAge}` : "no-store",
      "X-Content-Type-Options": "nosniff",
      ...init.headers,
    },
  });
}

export function preflight(): Response {
  return new Response(null, { status: 204, headers: CORS });
}

function errorBody(status: number, message: string) {
  return { api: API_VERSION, error: { status, message }, documentation: DOCS_URL };
}

/** Runs a handler with rate limiting and uniform errors. */
export async function apiHandle(req: Request, limiter: RateLimiter, fn: (rate: Decision) => Promise<Response>): Promise<Response> {
  const rate = limiter.take(clientKey(req));
  const rateHeaders = { "X-RateLimit-Limit": String(rate.limit), "X-RateLimit-Remaining": String(rate.remaining) };
  if (!rate.ok) {
    return apiJson(errorBody(429, `Too many requests; retry after ${rate.retryAfter} s.`), {
      status: 429,
      headers: { ...rateHeaders, "Retry-After": String(rate.retryAfter) },
    });
  }
  let res: Response;
  try {
    res = await fn(rate);
  } catch (e) {
    const err = e as Error;
    const upstream = err instanceof UpstreamError;
    // 503 and not 502: Cloudflare replaces the body of a 502 by its own, without the message.
    const status = err instanceof ApiError ? err.status : upstream ? 503 : 500;
    const message = upstream ? "The data source is not answering, and part of this period is not stored here. Ask for another period, or try again later." : status === 500 ? "Internal error." : err.message;
    if (status >= 500) console.error(`[api/v1] ${err.message}`);
    res = apiJson(errorBody(status, message), { status, headers: upstream ? { "Retry-After": "300" } : {} });
  }
  for (const [k, v] of Object.entries(rateHeaders)) res.headers.set(k, v);
  return res;
}

export interface Window {
  /** Earliest first day, ms UTC. Default EARLIEST. */
  earliest?: number;
  /** Latest last day, in days after today (UTC). Default 2. */
  aheadDays?: number;
  /** Longest period of one request. Default MAX_DAYS. */
  maxDays?: number;
}

/** start and end as inclusive YYYY-MM-DD days (UTC); default the last 7 days. */
export function apiRange(params: URLSearchParams, now = Date.now(), window: Window = {}): Range & { startDay: string; endDay: string } {
  const today = startOfDayUtc(now);
  const earliest = window.earliest ?? parseDay(EARLIEST);
  const ahead = window.aheadDays ?? 2;
  const maxDays = window.maxDays ?? MAX_DAYS;
  let start: number;
  let end: number;
  try {
    end = params.get("end") ? parseDay(params.get("end")!) + DAY : today + DAY;
    start = params.get("start") ? parseDay(params.get("start")!) : end - 7 * DAY;
  } catch (e) {
    throw new ApiError(400, (e as Error).message);
  }
  if (!(start < end)) throw new ApiError(400, "start must not be after end");
  if (end - start > maxDays * DAY) throw new ApiError(400, `range longer than ${maxDays} days; split it into several requests`);
  if (start < earliest) throw new ApiError(400, `no data before ${formatDay(earliest)}`);
  if (end > today + (ahead + 1) * DAY) throw new ApiError(400, `no data after ${formatDay(today + ahead * DAY)}`);
  return { start, end, startDay: formatDay(start), endDay: formatDay(end - DAY) };
}

/** Cache lifetime: long for months that are archived for good, short for recent data. */
export function maxAgeFor(range: Range, now = Date.now()): number {
  return range.end < now - 60 * DAY ? 86_400 : 300;
}

export interface DatasetInfo {
  id: string;
  /** What OpenFlux does to the upstream values, stated with every response. */
  changes: string;
  /** Link the provider asks to show next to its data. */
  attributionUrl?: string;
}

export type ApiFormat = "json" | "csv";

/** The format parameter: json (default) or csv. */
export function apiFormat(params: URLSearchParams): ApiFormat {
  const f = params.get("format") ?? "json";
  if (f !== "json" && f !== "csv") throw new ApiError(400, "format must be json or csv");
  return f;
}

/** A frame as CSV: source, licence and units in lines that start with #, then a row per interval. */
export function frameCsv(frame: Frame, info: DatasetInfo): string {
  const cell = (s: string) => (/[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s);
  const comment = [
    `OpenFlux ${info.id}, interval start in UTC, ${frame.resolutionMinutes} minutes`,
    `Source and licence: ${[...new Set(frame.provenance.map((p) => p.license.attribution))].join("; ")}${info.attributionUrl ? `, ${info.attributionUrl}` : ""}`,
    `Changes: ${info.changes}`,
    `Units: ${frame.series.map((s) => `${s.key}${s.label === s.key ? "" : ` (${s.label})`} ${s.unit}`).join("; ")}`,
  ];
  const rows = frame.timestamps.map((t, i) => [new Date(t).toISOString().replace(".000Z", "Z"), ...frame.series.map((s) => s.values[i] ?? "")].join(","));
  return `${comment.map((c) => `# ${c.replaceAll("\n", " ")}`).join("\n")}\n${["timestamp_utc", ...frame.series.map((s) => cell(s.key))].join(",")}\n${rows.join("\n")}\n`;
}

/** What every answer with data says of it: the request, the licence and where it is from. */
export function envelope(frame: Frame, info: DatasetInfo, request: Record<string, string>) {
  return {
    dataset: info.id,
    request,
    licence: {
      name: "CC BY 4.0",
      url: frame.provenance.find((p) => p.license.url)?.license.url ?? "https://creativecommons.org/licenses/by/4.0/",
      attribution: [...new Set(frame.provenance.map((p) => p.license.attribution))],
      ...(info.attributionUrl ? { attribution_url: info.attributionUrl } : {}),
      changes: info.changes,
      notice: NOTICE,
    },
    provenance: frame.provenance.map((p) => ({
      source: p.source,
      dataset: p.dataset,
      endpoint: p.endpoint,
      retrieved_at: p.retrievedAt,
      status: p.status,
      licence_statement: p.license.text,
      ...(p.note ? { note: p.note } : {}),
    })),
  };
}

/** The envelope of a data response, or CSV; HTTP 451 when the frame is not openly licensed. */
export function frameResponse(frame: Frame, info: DatasetInfo, request: Record<string, string>, range: Range, format: ApiFormat = "json", maxAge?: number): Response {
  if (!frameIsOpen(frame)) {
    const lic = frame.provenance.find((p) => p.license.class !== "open")?.license;
    return apiJson(
      {
        ...errorBody(451, "This data is not licensed for public redistribution, so the OpenFlux API does not serve it."),
        dataset: info.id,
        request,
        licence_statement: lic?.text ?? "No licence statement",
      },
      { status: 451, maxAge: 300 },
    );
  }
  const licences = [...new Set(frame.provenance.map((p) => p.license.url).filter(Boolean))];
  const link = `<${licences[0] ?? "https://creativecommons.org/licenses/by/4.0/"}>; rel="license"`;
  if (format === "csv") {
    return new Response(frameCsv(frame, info), {
      headers: {
        ...CORS,
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `inline; filename="openflux-${[info.id, ...Object.values(request)].join("-").toLowerCase()}.csv"`,
        "Cache-Control": `public, max-age=${maxAge ?? maxAgeFor(range)}`,
        "X-Content-Type-Options": "nosniff",
        Link: link,
      },
    });
  }
  return apiJson(
    {
      api: API_VERSION,
      ...envelope(frame, info, request),
      resolution_minutes: frame.resolutionMinutes,
      timestamps: frame.timestamps.map((t) => new Date(t).toISOString().replace(".000Z", "Z")),
      series: frame.series.map((s) => ({ key: s.key, label: s.label, unit: s.unit, values: s.values })),
      quality: {
        expected_points: frame.quality.expectedPoints,
        present_points: frame.quality.presentPoints,
        missing_points: frame.quality.missingPoints,
        notes: frame.quality.notes,
      },
    },
    { maxAge: maxAge ?? maxAgeFor(range), headers: { Link: link } },
  );
}

/** Limits: data endpoints answer from the archive, so they allow more than the engine. */
export const dataLimiter = new RateLimiter({ capacity: 30, perMinute: 60 });
export const engineLimiter = new RateLimiter({ capacity: 5, perMinute: 10 });
