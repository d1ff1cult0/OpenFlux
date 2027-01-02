import { describe, expect, it } from "vitest";
import { addDays, cheapestWindow, clock, dayOf, deliveryDay, deliveryMonth, hourly, meanOf, monthsBefore, nothingNewer, summarizeDay, summarizeMonth, type Prices } from "./dayPrices";
import { HOUR } from "./time";
import type { Frame } from "./types";

const quarters = (start: number, end: number, price: (i: number) => number): Prices => ({
  step: HOUR / 4,
  points: Array.from({ length: (end - start) / (HOUR / 4) }, (_, i) => ({ t: start + (i * HOUR) / 4, v: price(i) })),
});

describe("days in Brussels", () => {
  it("names the day by the clock in Brussels", () => {
    expect(dayOf(Date.parse("2026-12-25T23:30Z"))).toBe("2026-12-26");
    expect(clock(Date.parse("2026-07-01T10:15Z"))).toBe("12:15");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(monthsBefore("2026-02-10", 3)).toEqual(["2026-01", "2025-12", "2025-11"]);
    expect(deliveryMonth("2026-03")).toEqual({ start: Date.parse("2026-02-28T23:00Z"), end: Date.parse("2026-03-31T22:00Z") });
  });
  it("has 23 and 25 hours when the clock changes", () => {
    const length = (day: string) => (deliveryDay(day).end - deliveryDay(day).start) / HOUR;
    expect([length("2026-03-29"), length("2026-10-25"), length("2026-12-25")]).toEqual([23, 25, 24]);
    const day = deliveryDay("2026-10-25");
    const labels = hourly(quarters(day.start, day.end, () => 1)).map((h) => h.label);
    expect(labels.slice(1, 5)).toEqual(["01:00", "02:00", "02:00 again", "03:00"]);
    expect(new Set(labels).size).toBe(25);
  });
});

describe("prices of a day", () => {
  const day = deliveryDay("2026-12-25");
  it("averages quarter-hours and finds the cheapest and dearest hour", () => {
    const s = summarizeDay(quarters(day.start, day.end, (i) => i), day)!;
    expect(s.hours).toHaveLength(24);
    expect(s.cheapest).toMatchObject({ label: "00:00", price: 1.5 });
    expect(s.dearest).toMatchObject({ label: "23:00", price: 93.5 });
    expect(s.mean).toBe(47.5);
  });
  it("gives no summary of a day that is not published yet", () => {
    expect(summarizeDay(quarters(day.start, day.start + 3 * HOUR, () => 1), day)).toBeNull();
  });
  it("leaves out an hour with a missing quarter", () => {
    const p = quarters(day.start, day.end, () => 1);
    p.points.splice(5, 1);
    expect(hourly(p).map((h) => h.label)).not.toContain("01:00");
  });
});

describe("whether newer prices can exist", () => {
  it("knows when the auction of today has its results", () => {
    const [noon, two] = [Date.UTC(2027, 0, 2, 11), Date.UTC(2027, 0, 2, 13)];
    expect(nothingNewer({}, null, noon)).toBe(true);
    expect(nothingNewer({}, null, two)).toBe(false);
    expect(nothingNewer({}, {}, two)).toBe(true);
    expect(nothingNewer(null, {}, noon)).toBe(false);
  });
});

describe("the mean of a period", () => {
  const [a, b] = [deliveryDay("2026-12-24"), deliveryDay("2026-12-25")];
  it("takes only the prices of the period, and needs nearly all of them", () => {
    const p = quarters(a.start, b.end, (i) => (i < 96 ? 10 : 20));
    expect([meanOf(p, a), meanOf(p, b), meanOf(p, { start: a.start, end: b.end })]).toEqual([10, 20, 15]);
    expect(meanOf(quarters(a.start, b.start, () => 10), { start: a.start, end: b.end })).toBeNull();
  });
});

describe("cheapest hours in a row", () => {
  const start = deliveryDay("2026-12-25").start;
  const p = quarters(start, start + 24 * HOUR, (i) => Math.abs(i - 10));
  it("starts at a quarter when that is cheaper", () => {
    expect(cheapestWindow(p, 1, start)).toEqual({ start: start + 2 * HOUR, end: start + 3 * HOUR, mean: 1 });
    expect(cheapestWindow(p, 1, start + 5 * HOUR)!.start).toBe(start + 5 * HOUR);
  });
  it("does not run over a gap, or past the last price", () => {
    expect(cheapestWindow({ ...p, points: p.points.filter((_, i) => i !== 10) }, 1, start)!.start).toBe(start + 1.5 * HOUR); // as cheap as 2.75 h, and earlier
    expect(cheapestWindow(p, 2, start + 23 * HOUR)).toBeNull();
  });
});

it("a month in numbers", () => {
  const frame = (values: (number | null)[]): Frame => ({
    timestamps: values.map((_, i) => i * 900_000), resolutionMinutes: 15, series: [{ key: "BE", label: "", unit: "", values }], provenance: [],
    quality: { expectedPoints: 0, presentPoints: 0, missingPoints: 0, gaps: [], duplicateTimestamps: 0, implausibleValues: 0, notes: [] },
  });
  expect(summarizeMonth("2026-01", frame([-10, -5, 0, 35]))).toEqual({ month: "2026-01", mean: 5, min: -10, max: 35, negativeHours: 0.5 });
  expect(summarizeMonth("2026-01", frame([1, null, null, 2]))).toBeNull();
});
