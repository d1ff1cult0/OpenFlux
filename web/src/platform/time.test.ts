import { describe, expect, it } from "vitest";
import { backfillMonths } from "./ingest";
import {
  DAY,
  HOUR,
  deliveryDay,
  deliveryRange,
  MINUTE,
  archiveTtl,
  calendarMonths,
  formatDay,
  monthLabel,
  parseDay,
  rangeFromQuery,
  startOfDayUtc,
} from "./time";

const utc = (s: string) => Date.parse(`${s}T00:00:00Z`);

describe("calendarMonths", () => {
  it("expands any range to the whole months it touches", () => {
    const m = calendarMonths({ start: utc("2026-11-10"), end: utc("2026-12-09") });
    expect(m.map((x) => monthLabel(x.start))).toEqual(["2026-11", "2026-12"]);
    expect(m[0]).toEqual({ start: utc("2026-11-01"), end: utc("2026-12-01") });
    expect(m[1].end).toBe(utc("2027-01-01"));
  });
  it("gives the same months for overlapping queries on different days", () => {
    const a = calendarMonths({ start: utc("2026-11-10"), end: utc("2026-12-09") });
    const b = calendarMonths({ start: utc("2026-11-11"), end: utc("2026-12-10") });
    expect(a).toEqual(b);
  });
  it("does not add a month when the range ends exactly on a month boundary", () => {
    const m = calendarMonths({ start: utc("2024-02-01"), end: utc("2024-03-01") });
    expect(m).toEqual([{ start: utc("2024-02-01"), end: utc("2024-03-01") }]);
    expect((m[0].end - m[0].start) / DAY).toBe(29); // leap year
  });
  it("crosses year boundaries and covers the range with contiguous months", () => {
    const r = { start: utc("2023-11-20") + 13 * 3_600_000, end: utc("2026-01-05") };
    const m = calendarMonths(r);
    expect(m).toHaveLength(27);
    expect(m[0].start).toBeLessThanOrEqual(r.start);
    expect(m[m.length - 1].end).toBeGreaterThanOrEqual(r.end);
    for (let i = 1; i < m.length; i++) expect(m[i].start).toBe(m[i - 1].end);
    expect(monthLabel(m[1].start)).toBe("2023-12");
    expect(monthLabel(m[2].start)).toBe("2024-01");
  });
  it("returns no months for an empty range", () => {
    expect(calendarMonths({ start: utc("2026-05-03"), end: utc("2026-05-03") })).toEqual([]);
  });
});

describe("archiveTtl", () => {
  const now = utc("2026-12-09");
  it("refreshes the current month every 15 minutes", () => {
    expect(archiveTtl({ start: utc("2026-12-01"), end: utc("2027-01-01") }, now)).toBe(15 * MINUTE);
  });
  it("re-checks recently closed months daily for revisions", () => {
    expect(archiveTtl({ start: utc("2026-11-01"), end: utc("2026-12-01") }, now)).toBe(DAY);
  });
  it("keeps older months permanently", () => {
    expect(archiveTtl({ start: utc("2026-09-01"), end: utc("2026-10-01") }, now)).toBeNull();
  });
  it("switches tiers exactly at 3 and 60 days after the month ended", () => {
    const month = (end: number) => ({ start: end - 30 * DAY, end });
    expect(archiveTtl(month(now - 3 * DAY + 1), now)).toBe(15 * MINUTE);
    expect(archiveTtl(month(now - 3 * DAY), now)).toBe(DAY);
    expect(archiveTtl(month(now - 60 * DAY + 1), now)).toBe(DAY);
    expect(archiveTtl(month(now - 60 * DAY), now)).toBeNull();
  });
});

describe("backfillMonths", () => {
  it("lists closed months newest first, excluding the current month", () => {
    const m = backfillMonths(3, utc("2026-12-09"));
    expect(m.map((x) => monthLabel(x.start))).toEqual(["2026-11", "2026-10", "2026-09"]);
  });
});

describe("parseDay / formatDay / startOfDayUtc", () => {
  it("parses YYYY-MM-DD as midnight UTC and formats it back", () => {
    expect(parseDay("2026-03-29")).toBe(Date.parse("2026-03-29T00:00:00Z"));
    expect(formatDay(Date.parse("2026-03-29T23:59:59Z"))).toBe("2026-03-29");
    expect(startOfDayUtc(Date.parse("2026-03-29T17:45:00Z"))).toBe(utc("2026-03-29"));
  });
  it("rejects other formats and impossible dates", () => {
    expect(() => parseDay("2026-3-29")).toThrow(/expected YYYY-MM-DD/);
    expect(() => parseDay("29/03/2026")).toThrow(/expected YYYY-MM-DD/);
    expect(() => parseDay("2026-13-01")).toThrow(/invalid date/);
  });
});

describe("rangeFromQuery", () => {
  it("makes the end day inclusive", () => {
    const r = rangeFromQuery(new URLSearchParams("start=2026-01-01&end=2026-01-31"), 7);
    expect(r).toEqual({ start: utc("2026-01-01"), end: utc("2026-02-01") });
  });
  it("uses the default length when start is absent", () => {
    const r = rangeFromQuery(new URLSearchParams("end=2026-01-31"), 7);
    expect((r.end - r.start) / DAY).toBe(7);
  });
  it("rejects reversed and overlong ranges", () => {
    expect(() => rangeFromQuery(new URLSearchParams("start=2026-02-01&end=2026-01-01"), 7)).toThrow(/before end/);
    expect(() => rangeFromQuery(new URLSearchParams("start=2024-01-01&end=2026-01-01"), 7, 400)).toThrow(/longer than 400/);
  });
});

describe("delivery days", () => {
  it("run from midnight to midnight in Brussels", () => {
    const hours = (start: string, end: string) => {
      const r = deliveryRange({ start: utc(start), end: utc(end) });
      return [new Date(r.start).toISOString(), (r.end - r.start) / HOUR];
    };
    expect(hours("2026-12-25", "2026-12-26")).toEqual(["2026-12-24T23:00:00.000Z", 24]);
    expect(hours("2026-07-01", "2026-07-02")).toEqual(["2026-06-30T22:00:00.000Z", 24]);
    // The days on which the clock changes.
    expect(hours("2026-03-29", "2026-03-30")).toEqual(["2026-03-28T23:00:00.000Z", 23]);
    expect(hours("2026-10-25", "2026-10-26")).toEqual(["2026-10-24T22:00:00.000Z", 25]);
  });
  it("hold the last hours before midnight UTC of the day before", () => {
    expect(deliveryDay(Date.parse("2026-12-24T23:00:00Z"))).toBe(utc("2026-12-25"));
    expect(deliveryDay(Date.parse("2026-12-24T22:59:00Z"))).toBe(utc("2026-12-24"));
  });
});
