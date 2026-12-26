import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { pricesOfTomorrow, rangeForLink, rangeFromLink } from "./RangeControl";

beforeEach(() => void vi.useFakeTimers({ now: Date.parse("2026-07-10T11:30:00Z") }));
afterEach(() => void vi.useRealTimers());

test("the prices of tomorrow are out from 13 h in Brussels, in summer and in winter", () => {
  expect(pricesOfTomorrow(Date.parse("2026-07-10T10:59:00Z"))).toBe(false);
  expect(pricesOfTomorrow(Date.parse("2026-07-10T11:00:00Z"))).toBe(true);
  expect(pricesOfTomorrow(Date.parse("2026-01-10T11:59:00Z"))).toBe(false);
  expect(pricesOfTomorrow(Date.parse("2026-01-10T12:00:00Z"))).toBe(true);
});

test("a link to the last days ends tomorrow once those prices are out", () => {
  expect(rangeFromLink({ days: "2" }, 30, 400, true)).toEqual({ start: "2026-07-10", end: "2026-07-11" });
  expect(rangeFromLink({ days: "2" }, 30, 400)).toEqual({ start: "2026-07-09", end: "2026-07-10" });
});

test("the last days stay a number of days in the address, other periods their dates", () => {
  for (const tomorrow of [true, false]) {
    const range = rangeFromLink({ days: "7" }, 30, 400, tomorrow);
    expect(rangeForLink(range, 30, tomorrow)).toEqual({ days: "7", start: null, end: null });
    expect(rangeForLink(range, 7, tomorrow).days).toBeNull();
  }
  expect(rangeForLink({ start: "2026-07-01", end: "2026-07-05" }, 30, true)).toEqual({ days: null, start: "2026-07-01", end: "2026-07-05" });
});
