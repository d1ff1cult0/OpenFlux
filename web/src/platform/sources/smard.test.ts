import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { OPEN_PRICE_ZONES } from "../catalog";

// No network access: `fetch` is stubbed, and the store is a temporary directory. The prices here are made up.

const HOUR = 3_600_000;
const TERMS = `<main><p>Data from the section <a href="/x">Market data visuals</a>, which can be downloaded showing longer periods of time from the <a>Download</a> section, is
  licensed under a <a>Creative Commons Attribution 4.0 International Licence</a>.</p><p>We are currently conducting a thorough examination of legal licensing issues relating to wholesale prices as part
  of the ongoing HEDWIG determination proceedings.</p><p>More information about the HEDWIG determination proceedings can be found <a>here</a> (in German). We are aiming to develop a new concept for the
  use of the data.</p><h2>CC-BY 4.0</h2><p>Data under a CC BY 4.0 licence may be shared, redistributed and adapted as long as appropriate credit is given.</p></main>`;

let dir: string;
let smard: typeof import("./smard");
let charts: typeof import("./energyCharts");
beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "openflux-smard-test-"));
  process.env.OPENFLUX_CACHE_DIR = dir;
});
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** Fresh modules and an empty store, at a given time. */
async function at(now: string) {
  vi.useFakeTimers({ now: Date.parse(now), shouldAdvanceTime: true, advanceTimeDelta: 500 });
  process.env.OPENFLUX_CACHE_DIR = fs.mkdtempSync(path.join(dir, "store-"));
  (globalThis as { __openfluxOutages?: unknown }).__openfluxOutages = undefined;
  vi.resetModules();
  smard = await import("./smard");
  charts = await import("./energyCharts");
}

/** A week of quarter-hours that count up from 0, until a time; hourly products repeat a price four times. */
function week(url: string, until: number, hourly = false) {
  const start = Number(/_(\d+)\.json/.exec(url)![1]);
  return { series: Array.from({ length: 672 }, (_, i) => [start + (i * HOUR) / 4, start + (i * HOUR) / 4 < until ? (hourly ? Math.floor(i / 4) : i) : null]) };
}

function web({ charts: energyCharts, terms = TERMS, until = Infinity, hourly = false }: { charts?: () => Response; terms?: string; until?: number; hourly?: boolean }) {
  const asked: string[] = [];
  vi.stubGlobal("fetch", async (url: string) => {
    asked.push(url);
    if (url.includes("api.energy-charts.info")) return energyCharts?.() ?? new Response("down", { status: 503 });
    if (url.endsWith("/datennutzung")) return new Response(terms);
    return Response.json(week(url, until, hourly));
  });
  return asked;
}

describe("prices from SMARD", () => {
  it("knows every zone with open prices, each by a number of its own", async () => {
    await at("2026-12-25T12:00:00Z");
    expect(Object.keys(smard.SERIES).sort()).toEqual(OPEN_PRICE_ZONES.map((z) => z.code).sort());
    expect(new Set(Object.values(smard.SERIES)).size).toBe(OPEN_PRICE_ZONES.length);
  });

  it("finds the weeks of a range from Monday 0:00 in Berlin, also when the clock changes", async () => {
    await at("2026-12-25T12:00:00Z");
    const list = (a: string, b: string) => smard.weeks({ start: Date.parse(a), end: Date.parse(b) }).map((w) => [new Date(w.start).toISOString().slice(0, 13), (w.end - w.start) / HOUR]);
    expect(list("2026-12-21T00:00Z", "2026-12-26T00:00Z")).toEqual([["2026-12-20T23", 168]]);
    expect(list("2026-12-20T22:00Z", "2026-12-20T23:00Z")).toEqual([["2026-12-13T23", 168]]);
    expect(list("2026-12-20T23:00Z", "2026-12-21T00:00Z")).toEqual([["2026-12-20T23", 168]]);
    expect(list("2026-10-24T00:00Z", "2026-10-27T00:00Z")).toEqual([["2026-10-18T22", 169], ["2026-10-25T23", 168]]);
    expect(list("2026-03-28T00:00Z", "2026-03-30T00:00Z")).toEqual([["2026-03-22T23", 167], ["2026-03-29T22", 168]]);
  });

  it("refuses the data when the terms say something else", async () => {
    await at("2026-12-25T12:00:00Z");
    const range = { start: Date.parse("2026-12-24T00:00Z"), end: Date.parse("2026-12-26T00:00Z") };
    const asked = web({ terms: TERMS.replace("Attribution 4.0", "Attribution-NonCommercial 4.0") });
    await expect(smard.smardPrices("BE", range)).rejects.toThrow(/terms of SMARD.de have changed/);
    expect(asked).toEqual([smard.TERMS_URL]);
    expect(smard.termsHold(TERMS)).toBe(true);
  });

  it("takes the prices of an hourly market once per hour", async () => {
    await at("2026-12-25T12:00:00Z");
    web({ hourly: true });
    const p = await smard.smardPrices("BE", { start: Date.parse("2025-06-03T00:00Z"), end: Date.parse("2025-06-04T00:00Z") });
    expect(p).toMatchObject({ minutes: 60 });
    // Tuesday 2:00 in Berlin is hour 26 of the week.
    expect(p!.points.map((x) => x.v)).toEqual(Array.from({ length: 24 }, (_, i) => 26 + i));
  });
});

describe("day-ahead prices while Energy-Charts is down", () => {
  const range = { start: Date.parse("2026-12-24T00:00Z"), end: Date.parse("2026-12-27T00:00Z") };
  const envelope = (from: string, hours: number) => () =>
    Response.json({
      endpoint: "price", timezone: "UTC", interval_minutes: 60, unit: "EUR/MWh", license: "CC BY 4.0 from Bundesnetzagentur | SMARD.de", series: [{ id: "day_ahead_price", name: "p" }],
      data: Array.from({ length: hours }, (_, i) => ({ timestamp: new Date(Date.parse(from) + i * HOUR).toISOString(), values: { day_ahead_price: 1000 } })),
    });

  it("come from SMARD, and say so", async () => {
    await at("2026-12-25T12:00:00Z");
    web({ until: Date.parse("2026-12-25T23:00Z") });
    const frame = await charts.dayAheadPrice("BE", range);
    expect(frame.resolutionMinutes).toBe(15);
    expect(frame.series[0].values[0]).toBe(4 * 73);
    expect(frame.series[0].values.filter((v) => v !== null)).toHaveLength(4 * 47);
    expect(frame.provenance).toHaveLength(1);
    expect(frame.provenance[0]).toMatchObject({ source: "SMARD.de (Bundesnetzagentur)", license: { class: "open", attribution: "Bundesnetzagentur | SMARD.de (CC BY 4.0)" } });
  }, 20_000);

  it("fail as before when the terms of SMARD have changed", async () => {
    await at("2026-12-25T12:00:00Z");
    web({ terms: "<p>All rights reserved</p>" });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(charts.dayAheadPrice("BE", range)).rejects.toThrow(/energy-charts.info responded 503/);
  }, 20_000);

  it("replace a stored copy that is old, but not one that is recent, and SMARD is left alone when Energy-Charts works", async () => {
    await at("2026-12-24T10:00:00Z");
    let asked = web({ charts: envelope("2026-12-24T00:00Z", 23) });
    expect((await charts.dayAheadPrice("BE", range)).provenance[0].source).toContain("Energy-Charts");
    expect(asked.some((u) => u.includes("smard.de"))).toBe(false);

    asked = web({});
    vi.setSystemTime(Date.parse("2026-12-24T10:40:00Z"));
    await charts.dayAheadPrice("BE", range); // expired: answered from the store, and the outage is noticed
    await vi.waitFor(async () => expect((await import("../cache")).hostOutages()).toHaveLength(1), { timeout: 15_000 });
    expect((await charts.dayAheadPrice("BE", range)).series[0].values[0]).toBe(1000);
    expect(asked.some((u) => u.includes("smard.de"))).toBe(false);

    vi.setSystemTime(Date.parse("2026-12-24T14:00:00Z"));
    const later = await charts.dayAheadPrice("BE", range);
    expect(later.provenance.map((p) => p.source)).toEqual(["SMARD.de (Bundesnetzagentur)"]);
    expect(later.series[0].values[0]).toBe(4 * 73);
  }, 30_000);

  it("replace a copy that is long overdue before the outage is known, as after a restart", async () => {
    await at("2026-12-24T10:00:00Z");
    web({ charts: envelope("2026-12-24T00:00Z", 23) });
    await charts.dayAheadPrice("BE", range);
    vi.setSystemTime(Date.parse("2026-12-25T12:00:00Z"));
    web({ charts: () => new Response("slow", { status: 503, headers: { "retry-after": "60" } }) });
    const frame = await charts.dayAheadPrice("BE", range);
    expect((await import("../cache")).hostOutages()).toHaveLength(0);
    expect(frame.provenance.map((p) => p.source)).toEqual(["SMARD.de (Bundesnetzagentur)"]);
  }, 20_000);

  it("name both sources when a closed month is stored and the current one is not", async () => {
    await at("2026-08-20T10:00:00Z");
    web({ charts: envelope("2026-05-31T00:00Z", 24) });
    await charts.dayAheadPrice("BE", { start: Date.parse("2026-05-31T00:00Z"), end: Date.parse("2026-06-01T00:00Z") });
    web({});
    const frame = await charts.dayAheadPrice("BE", { start: Date.parse("2026-05-31T00:00Z"), end: Date.parse("2026-06-02T00:00Z") });
    expect(frame.provenance.map((p) => p.source)).toEqual(["Energy-Charts (Fraunhofer ISE)", "SMARD.de (Bundesnetzagentur)"]);
    expect(frame.resolutionMinutes).toBe(60);
    expect(frame.quality.missingPoints).toBe(0);
    expect(frame.series[0].values[0]).toBe(1000);
    // Monday 1 June, 2:00 in Berlin: quarter-hours 8 to 11.
    expect(frame.series[0].values[24]).toBe(9.5);
  }, 20_000);
});
