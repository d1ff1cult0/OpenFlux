import { describe, expect, it } from "vitest";
import { backfillMonths } from "./ingest";
import { DAY, MINUTE, archiveTtl, calendarMonths, monthLabel } from "./time";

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
});

describe("backfillMonths", () => {
  it("lists closed months newest first, excluding the current month", () => {
    const m = backfillMonths(3, utc("2026-12-09"));
    expect(m.map((x) => monthLabel(x.start))).toEqual(["2026-11", "2026-10", "2026-09"]);
  });
});
