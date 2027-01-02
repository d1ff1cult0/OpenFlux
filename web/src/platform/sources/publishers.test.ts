import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// No network access: `fetch` is stubbed, and the store is a temporary directory. The numbers here are made up.

const HOUR = 3_600_000;
const LICENCE = "<p>The data provided on this website are governed by Creative Commons Attribution 4.0 International Public License.</p>";
const TERMS = `<main><p>Data from the section <a href="/x">Market data visuals</a>, which can be downloaded showing longer periods of time from the <a>Download</a> section, is
  licensed under a <a>Creative Commons Attribution 4.0 International Licence</a>.</p><p>We are currently conducting a thorough examination of legal licensing issues relating to wholesale prices as part
  of the ongoing HEDWIG determination proceedings.</p><p>More information about the HEDWIG determination proceedings can be found <a>here</a> (in German). We are aiming to develop a new concept for the
  use of the data.</p><h2>CC-BY 4.0</h2><p>Data under a CC BY 4.0 licence may be shared, redistributed and adapted as long as appropriate credit is given.</p></main>`;
const FUELS: [string, number | null][] = [["Nuclear", 3000], ["Hydro Run-of-river and poundage", 50], ["Hydro Pumped Storage", null], ["Biomass", 150], ["Fossil Gas", 2000], ["Waste", 200], ["Wind Offshore", 1000], ["Wind Onshore", 500], ["Solar", 100], ["Energy Storage", -20], ["Fossil Oil", 0], ["Other", 0]];

let dir: string;
let charts: typeof import("./energyCharts");
beforeAll(() => void (dir = fs.mkdtempSync(path.join(os.tmpdir(), "openflux-publishers-test-"))));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

async function at(now: string) {
  vi.useFakeTimers({ now: Date.parse(now), shouldAdvanceTime: true, advanceTimeDelta: 500 });
  process.env.OPENFLUX_CACHE_DIR = fs.mkdtempSync(path.join(dir, "store-"));
  (globalThis as { __openfluxOutages?: unknown }).__openfluxOutages = undefined;
  vi.resetModules();
  charts = await import("./energyCharts");
}

/** Quarter-hours of the week that a request of Elia names, until a time. */
function quarters(url: string, until: number) {
  const [a, b] = [...new URL(url).searchParams.get("where")!.matchAll(/'([^']+)'/g)].map((m) => Date.parse(m[1]));
  const times: string[] = [];
  for (let t = a; t < Math.min(b, until); t += HOUR / 4) times.push(new Date(t).toISOString());
  return times;
}

function web({ own, until, licence = LICENCE }: { own?: (url: string) => Response; until: string; licence?: string }) {
  const asked: string[] = [];
  const end = Date.parse(until);
  vi.stubGlobal("fetch", async (url: string) => {
    asked.push(url);
    if (url.includes("api.energy-charts.info")) return own?.(url) ?? new Response("down", { status: 503 });
    if (url.includes("elia.be/pages/licence")) return new Response(licence);
    if (url.endsWith("/datennutzung")) return new Response(TERMS);
    if (url.includes("/ods201/")) return Response.json(quarters(url, end).flatMap((datetime) => FUELS.map(([fueltypeentsoe, generatedpower]) => ({ datetime, fueltypeentsoe, generatedpower }))));
    if (url.includes("/ods001/")) return Response.json(quarters(url, end + 6 * HOUR).map((datetime) => ({ datetime, totalload: 8000 })));
    if (url.includes("/ods026/")) return Response.json(quarters(url, end).flatMap((datetime) => [{ datetime, controlarea: "France", physicalflowatborder: -1500 }, { datetime, controlarea: "Netherlands", physicalflowatborder: 500 }]));
    const [, series, start] = /\/(\d+)_\w+_quarterhour_(\d+)\.json/.exec(url)!;
    return Response.json({ series: Array.from({ length: 672 }, (_, i) => [Number(start) + (i * HOUR) / 4, Number(start) + (i * HOUR) / 4 < end - (series === "4068" ? 12 * HOUR : 0) ? Number(series) : null]) });
  });
  return asked;
}

const own = (from: string, hours: number, unit = "MW", id = "nuclear", name = "Nuclear") => () =>
  Response.json({
    endpoint: "x", timezone: "UTC", interval_minutes: 60, unit, license: "CC BY 4.0", series: [{ id, name }],
    data: Array.from({ length: hours }, (_, i) => ({ timestamp: new Date(Date.parse(from) + i * HOUR).toISOString(), values: { [id]: 1 } })),
  });
const range = { start: Date.parse("2026-12-24T00:00Z"), end: Date.parse("2026-12-27T00:00Z") };
const values = (f: { series: { key: string; values: (number | null)[] }[] }, key: string) => f.series.find((s) => s.key === key)!.values;

beforeEach(() => vi.stubEnv("OPENFLUX_ELIA", "on"));

describe("generation while Energy-Charts is down", () => {
  it("goes on from the stored hours with data of Elia, and names both", async () => {
    await at("2026-12-24T04:10:00Z");
    let asked = web({ own: own("2026-12-24T00:00Z", 4), until: "2026-12-26T00:00Z" });
    await charts.publicPower("be", range);
    expect(asked.some((u) => u.includes("elia"))).toBe(false);

    vi.setSystemTime(Date.parse("2026-12-26T12:00:00Z"));
    asked = web({ until: "2026-12-26T00:00Z" });
    const f = await charts.publicPower("be", range);
    expect(f.resolutionMinutes).toBe(60);
    expect(values(f, "Nuclear").slice(0, 6)).toEqual([1, 1, 1, 1, 3000, 3000]);
    // Hours with a load but no generation yet are left out.
    expect(values(f, "Nuclear").filter((v) => v !== null)).toHaveLength(48);
    expect(values(f, "Load").filter((v) => v !== null)).toHaveLength(44);
    expect(values(f, "Hydro pumped storage")[10]).toBe(0);
    expect(values(f, "Residual load")[10]).toBe(6400);
    expect(values(f, "Renewable share of load")[10]).toBeCloseTo((100 * 1900) / 8000);
    expect(values(f, "Renewable share of generation")[10]).toBeCloseTo((100 * 1900) / 6980);
    expect(f.series.find((s) => s.key === "Renewable share of load")!.unit).toBe("%");
    expect(f.provenance.map((p) => p.source)).toEqual(["Energy-Charts (Fraunhofer ISE)", "Elia Open Data"]);
    expect(new Set(f.provenance.map((p) => p.dataset)).size).toBe(1);
    expect(f.provenance.every((p) => p.license.class === "open")).toBe(true);
  }, 20_000);

  it("comes from SMARD for Germany and Austria, in MW, with several series in Others", async () => {
    await at("2026-12-26T12:00:00Z");
    const asked = web({ until: "2026-12-26T10:00Z" });
    const f = await charts.publicPower("de", range);
    expect(f.provenance.map((p) => p.source)).toEqual(["SMARD.de (Bundesnetzagentur)"]);
    expect(values(f, "Load")[0]).toBe(4 * 410);
    expect(values(f, "Others")[0]).toBe(4 * (1227 + 1228));
    // The sun comes twelve hours later than the rest: until then those hours are left out, as their sums would be wrong.
    expect(values(f, "Fossil gas").filter((v) => v !== null)).toHaveLength(4 * 46);
    expect(f.series.some((s) => s.key.startsWith("Renewable share"))).toBe(false);
    await charts.publicPower("at", range);
    expect(asked.some((u) => u.includes("/1225/DE/"))).toBe(true);
    expect(asked.some((u) => u.includes("/1225/AT/"))).toBe(false);
  }, 40_000);

  it("leaves the start of a month empty on a dashboard while nobody has it, and fails for whoever needs all of it", async () => {
    const newYear = { start: Date.parse("2026-12-30T00:00Z"), end: Date.parse("2027-01-03T00:00Z") };
    await at("2026-12-31T23:10:00Z");
    web({ own: own("2026-12-30T00:00Z", 47), until: "2026-12-26T00:00Z" });
    await charts.publicPower("nl", { start: newYear.start, end: Date.parse("2026-12-31T23:00Z") });
    vi.setSystemTime(Date.parse("2027-01-02T12:00:00Z"));
    web({ until: "2026-12-26T00:00Z" });
    await expect(charts.publicPower("nl", newYear)).rejects.toThrow(/503/);
    const f = await charts.publicPower("nl", newYear, { partial: true });
    expect(f.timestamps).toHaveLength(96);
    expect(values(f, "Nuclear").filter((v) => v !== null)).toHaveLength(47);
    // Until noon of 2 January; the time to come is not missing.
    expect(f.quality.missingPoints).toBe(38);
  }, 30_000);

  it("uses the weeks that SMARD has when a series has no file for the last one yet", async () => {
    await at("2026-12-29T12:00:00Z");
    web({ until: "2026-12-29T10:00Z" });
    const all = globalThis.fetch as unknown as (url: string) => Promise<Response>;
    const last = Date.parse("2026-12-27T23:00Z");
    vi.stubGlobal("fetch", async (url: string) => (url.includes(`/4068_DE_quarterhour_${last}`) ? new Response("", { status: 404 }) : all(url)));
    const f = await charts.publicPower("de", { start: Date.parse("2026-12-26T00:00Z"), end: Date.parse("2026-12-30T00:00Z") });
    expect(values(f, "Load").findLastIndex((v) => v !== null)).toBe(4 * 47 - 1);
  }, 40_000);

  it("does not ask Elia unless it is switched on", async () => {
    await at("2026-12-26T12:00:00Z");
    vi.stubEnv("OPENFLUX_ELIA", undefined);
    const asked = web({ until: "2026-12-26T00:00Z" });
    await expect(charts.publicPower("be", range)).rejects.toThrow(/responded 503/);
    await expect(charts.crossBorderFlows("be", range)).rejects.toThrow(/responded 503/);
    expect(asked.some((u) => u.includes("elia"))).toBe(false);
  }, 20_000);

  it("fails as before for a country without a substitute, or when the licence has changed", async () => {
    await at("2026-12-26T12:00:00Z");
    vi.spyOn(console, "warn").mockImplementation(() => {});
    web({ until: "2026-12-26T00:00Z", licence: "<p>All rights reserved</p>" });
    await expect(charts.publicPower("nl", range)).rejects.toThrow(/responded 503/);
    await expect(charts.publicPower("be", range)).rejects.toThrow(/responded 503/);
  }, 20_000);
});

describe("flows while Energy-Charts is down", () => {
  it("come from Elia with imports as positive", async () => {
    await at("2026-12-24T04:10:00Z");
    web({ own: own("2026-12-24T00:00Z", 4, "GW", "france", "France"), until: "2026-12-26T00:00Z" });
    await charts.crossBorderFlows("be", range);
    vi.setSystemTime(Date.parse("2026-12-26T12:00:00Z"));
    web({ until: "2026-12-26T00:00Z" });
    const f = await charts.crossBorderFlows("be", range);
    expect(values(f, "france").slice(3, 5)).toEqual([1000, 1500]);
    expect(values(f, "netherlands")[4]).toBe(-500);
    expect(values(f, "sum")[4]).toBe(1000);
    expect(f.series.every((s) => s.unit === "MW")).toBe(true);
  }, 20_000);
});
