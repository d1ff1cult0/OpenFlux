import { beforeZone } from "./catalog";
import { todayResponse } from "./todayApi";
import { describe, expect, it } from "vitest";
import { ENDPOINTS } from "./apiCatalog";
import { openApiDocument } from "./openapi";
import { API_VERSION, ApiError, MAX_PRICE_DAYS, apiFormat, apiHandle, apiRange, frameResponse, maxAgeFor } from "./publicApi";
import { RateLimiter, clientKey } from "./ratelimit";
import { DAY, parseDay } from "./time";
import type { Frame, License } from "./types";

const OPEN: License = { text: "CC BY 4.0 (creativecommons.org/licenses/by/4.0) from Bundesnetzagentur | SMARD.de", class: "open", attribution: "Bundesnetzagentur | SMARD.de, via Energy-Charts.info (CC BY 4.0)", url: "https://creativecommons.org/licenses/by/4.0/" };
const RESTRICTED: License = { text: "The data provided herein is for private and internal use only.", class: "restricted", attribution: "Energy-Charts.info (restricted)" };

function frame(license: License): Frame {
  const t0 = parseDay("2026-11-01");
  return {
    timestamps: [t0, t0 + 3_600_000],
    resolutionMinutes: 60,
    series: [{ key: "BE", label: "Day-ahead price BE", unit: "EUR/MWh", values: [90.5, null] }],
    provenance: [{ source: "Energy-Charts API", dataset: "Day-ahead price, BE", endpoint: "https://api.energy-charts.info/v2/price?bzn=BE", retrievedAt: "2026-12-01T00:00:00Z", status: "historical", license }],
    quality: { expectedPoints: 2, presentPoints: 1, missingPoints: 1, gaps: [], duplicateTimestamps: 0, implausibleValues: 0, notes: [] },
  };
}

const info = { id: "day-ahead-price", changes: "Aligned to a UTC grid." };
const range = { start: parseDay("2026-11-01"), end: parseDay("2026-11-02") };
const req = (ip: string) => new Request("http://x/api/v1", { headers: { "x-forwarded-for": `10.0.0.1, ${ip}` } });

describe("public API", () => {
  it("serves open data with licence, attribution and changes", async () => {
    const res = frameResponse(frame(OPEN), info, { zone: "BE" }, range);
    expect(res.status).toBe(200);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(res.headers.get("Link")).toBe('<https://creativecommons.org/licenses/by/4.0/>; rel="license"');
    const body = await res.json();
    expect(body.api).toBe(API_VERSION);
    expect(body.licence.attribution).toEqual([OPEN.attribution]);
    expect(body.licence.changes).toBe(info.changes);
    expect(body.timestamps).toEqual(["2026-11-01T00:00:00Z", "2026-11-01T01:00:00Z"]);
    expect(body.series[0].values).toEqual([90.5, null]);
    expect(body.provenance[0].licence_statement).toBe(OPEN.text);
  });

  it("serves the same as CSV that pandas reads with comment='#'", async () => {
    const res = frameResponse(frame(OPEN), info, { zone: "BE" }, range, apiFormat(new URLSearchParams("format=csv")));
    expect(res.headers.get("Content-Type")).toContain("text/csv");
    const lines = (await res.text()).split("\n");
    const comment = lines.filter((l) => l.startsWith("#"));
    expect(comment.join()).toContain(OPEN.attribution);
    expect(comment.join()).toContain("EUR/MWh");
    expect(lines.slice(comment.length)).toEqual(["timestamp_utc,BE", "2026-11-01T00:00:00Z,90.5", "2026-11-01T01:00:00Z,", ""]);
    expect(() => apiFormat(new URLSearchParams("format=xml"))).toThrow(ApiError);
  });

  it("does not serve restricted data as CSV either", async () => {
    const res = frameResponse(frame(RESTRICTED), info, { zone: "BE" }, range, "csv");
    expect(res.status).toBe(451);
    expect(await res.text()).not.toContain("90.5");
  });

  it("answers 451 without values when any input is not openly licensed", async () => {
    const f = frame(OPEN);
    f.provenance.push({ ...f.provenance[0], license: RESTRICTED });
    const res = frameResponse(f, info, { zone: "BE" }, range);
    expect(res.status).toBe(451);
    const body = await res.json();
    expect(body.series).toBeUndefined();
    expect(body.timestamps).toBeUndefined();
    expect(body.licence_statement).toBe(RESTRICTED.text);
  });

  it("checks the date range", () => {
    const now = parseDay("2026-12-09") + 12 * 3_600_000;
    expect(apiRange(new URLSearchParams(), now)).toMatchObject({ startDay: "2026-12-03", endDay: "2026-12-09" });
    expect(apiRange(new URLSearchParams("start=2026-11-01&end=2026-11-07"), now)).toMatchObject({ start: parseDay("2026-11-01"), end: parseDay("2026-11-08") });
    const bad = (q: string) => () => apiRange(new URLSearchParams(q), now);
    expect(bad("start=2026-01-01&end=2026-12-01")).toThrow(/93 days/);
    expect(apiRange(new URLSearchParams("start=2025-12-10&end=2026-12-09"), now, { maxDays: MAX_PRICE_DAYS })).toMatchObject({ startDay: "2025-12-10" });
    expect(bad("start=2014-12-01&end=2014-12-02")).toThrow(/before 2015/);
    expect(bad("start=2026-11-07&end=2026-11-01")).toThrow(/start/);
    expect(bad("end=2027-06-01")).toThrow(/no data after 2026-12-11/);
    const weather = { earliest: parseDay("2026-12-09") - 70 * DAY, aheadDays: 6 };
    expect(apiRange(new URLSearchParams("start=2026-12-09&end=2026-12-15"), now, weather)).toMatchObject({ endDay: "2026-12-15" });
    expect(() => apiRange(new URLSearchParams("start=2026-09-01&end=2026-09-02"), now, weather)).toThrow(/no data before 2026-09-30/);
    expect(bad("start=1.11.2026")).toThrow(ApiError);
  });

  it("caches archived months long and recent data briefly", () => {
    const now = parseDay("2026-12-09");
    expect(maxAgeFor({ start: now - 200 * DAY, end: now - 100 * DAY }, now)).toBe(86_400);
    expect(maxAgeFor({ start: now - 7 * DAY, end: now }, now)).toBe(300);
  });

  it("rate-limits per client with Retry-After", async () => {
    const limiter = new RateLimiter({ capacity: 2, perMinute: 6 });
    const ok = async () => new Response("{}");
    expect((await apiHandle(req("1.2.3.4"), limiter, ok)).status).toBe(200);
    expect((await apiHandle(req("1.2.3.4"), limiter, ok)).status).toBe(200);
    const third = await apiHandle(req("1.2.3.4"), limiter, ok);
    expect(third.status).toBe(429);
    expect(Number(third.headers.get("Retry-After"))).toBeGreaterThan(0);
    expect((await apiHandle(req("5.6.7.8"), limiter, ok)).status).toBe(200);
    expect(limiter.take("k", 0).ok).toBe(true);
  });

  it("never keeps the address itself", () => {
    const k = clientKey(req("1.2.3.4"));
    expect(k).toBe(clientKey(req("1.2.3.4")));
    expect(k).not.toBe(clientKey(req("1.2.3.5")));
    expect(k).not.toContain("1.2.3.4");
    // the last X-Forwarded-For entry is the one the proxy appended
    expect(clientKey(new Request("http://x", { headers: { "x-forwarded-for": "9.9.9.9, 1.2.3.4" } }))).toBe(k);
  });

  it("has the price of this moment, both days and the cheapest hours in one answer", async () => {
    const day = Date.parse("2026-11-01T23:00Z"); // 2 November in Brussels
    const hours = (start: number, price: (i: number) => number | null): Frame => ({ ...frame(OPEN), timestamps: Array.from({ length: 24 }, (_, i) => start + i * 3_600_000), series: [{ key: "BE", label: "", unit: "EUR/MWh", values: Array.from({ length: 24 }, (_, i) => price(i)) }] });
    const now = day + 14.5 * 3_600_000;
    const res = todayResponse(hours(day, (i) => 100 + i), hours(day + 24 * 3_600_000, (i) => 50 + i), info, "BE", now);
    // 30 minutes are left of the hour, but a cache keeps it for a minute at most.
    expect(res.headers.get("Cache-Control")).toBe("public, max-age=60");
    const body = await res.json();
    expect(body.licence.attribution).toEqual([OPEN.attribution]);
    expect(body.now).toEqual({ start: "2026-11-02T13:00:00Z", end: "2026-11-02T14:00:00Z", price: 114, rank_of_hour_today: 15 });
    expect(body.today).toMatchObject({ date: "2026-11-02", mean: 111.5, highest: { price: 123 } });
    expect(body.today.hours).toHaveLength(24);
    expect(body.tomorrow.lowest).toEqual({ start: "2026-11-02T23:00:00Z", end: "2026-11-03T00:00:00Z", price: 50 });
    expect(body.cheapest[1]).toEqual({ hours: 2, start: "2026-11-02T23:00:00Z", end: "2026-11-03T01:00:00Z", mean: 50.5 });
    const morning = await todayResponse(hours(day, (i) => i), hours(day + 24 * 3_600_000, () => null), info, "BE", now).json();
    expect(morning.tomorrow).toBeNull();
    expect((await todayResponse(hours(day, (i) => i), null, info, "BE", now).json()).tomorrow).toBeNull();
    const closed = todayResponse({ ...hours(day, () => 90.5), provenance: frame(RESTRICTED).provenance }, null, info, "BE", now);
    expect(closed.status).toBe(451);
    expect(await closed.text()).not.toContain("90.5");
  });

  it("turns errors into JSON with the right status", async () => {
    const limiter = new RateLimiter({ capacity: 10, perMinute: 60 });
    const res = await apiHandle(req("1.1.1.1"), limiter, async () => {
      throw new ApiError(400, "zone must be one of BE");
    });
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toBe("zone must be one of BE");
    const crash = await apiHandle(req("1.1.1.1"), limiter, async () => {
      throw new Error("secret path /data/x");
    });
    expect(crash.status).toBe(500);
    expect(JSON.stringify(await crash.json())).not.toContain("secret");
  });

  it("describes every endpoint in the OpenAPI document", () => {
    const doc = openApiDocument();
    expect(doc.openapi).toBe("3.1.0");
    for (const e of ENDPOINTS) expect(doc.paths[e.path]?.[e.method.toLowerCase()]).toBeDefined();
    for (const e of ENDPOINTS) expect(!!e.body).toBe(e.method === "POST");
    const zone = (doc.paths["/api/v1/prices/day-ahead"].get as { parameters: { name: string; schema: { enum?: string[] } }[] }).parameters.find((p) => p.name === "zone");
    expect(zone?.schema.enum).toContain("BE");
    expect(zone?.schema.enum).not.toContain("ES"); // Energy-Charts marks ES prices private and internal
  });

  it("says that a zone did not exist yet, and not that its source is down", () => {
    expect(beforeZone("DE-LU", "2018-09-30")).toMatch(/before 2018-10-01: Germany, Austria and Luxembourg were one bidding zone/);
    expect(beforeZone("AT", "2016-01-01")).not.toBeNull();
    expect(beforeZone("DE-LU", "2018-10-01")).toBeNull();
    expect(beforeZone("DK1", "2016-01-01")).toBeNull();
  });
});
