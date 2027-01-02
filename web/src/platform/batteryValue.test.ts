import { describe, expect, it } from "vitest";
import { batteryDay, batteryValue, behindMeter, lastMonths, totals, wholeDay } from "./batteryValue";
import { deliveryDay, type Prices } from "./dayPrices";
import { HOUR } from "./time";

/** Hourly prices of whole delivery days: 10 at night, and `peak` from 18:00 to 19:00. */
function prices(first: string, last: string, peak: (i: number) => number): Prices {
  const [start, end] = [deliveryDay(first).start, deliveryDay(last).end];
  const points = Array.from({ length: (end - start) / HOUR }, (_, i) => ({ t: start + i * HOUR, v: i % 24 === 18 ? peak(Math.floor(i / 24)) : i % 24 < 6 ? 10 : 50 }));
  return { step: HOUR, points };
}
const one = { hours: 1, efficiency: 100, cost: 0 };

describe("the value of a battery over a period", () => {
  it("takes the whole months before this one", () => {
    expect(lastMonths("2027-01-02", 12)).toEqual({ start: "2026-01-01", end: "2026-12-31" });
    expect(lastMonths("2026-03-31", 1)).toEqual({ start: "2026-02-01", end: "2026-02-28" });
  });

  it("adds the days, and compares with the schedule of the day before", () => {
    const p = prices("2026-01-01", "2026-01-03", (i) => [100, 110, 40][i]);
    const v = batteryValue(p, { start: "2026-01-02", end: "2026-01-03" }, one);
    expect(v.incomplete).toBe(0);
    expect(v.days.map((d) => d.earned)).toEqual([100, 50]);
    // On the third the hour at 110 costs 40: best is to sell at 50 twice and to buy in that hour, and the schedule of the second sells then all the same.
    expect(v.days.map((d) => d.repeated)).toEqual([100, 30]);
    expect(totals(v, 1)).toEqual({ perYear: 365 * 75, repeated: 365 * 65, cycles: 365 * 1.5, days: 2 });
  });

  it("leaves out a day without all of its prices, and repeats nothing after it", () => {
    const p = prices("2026-01-01", "2026-01-03", () => 100);
    p.points.splice(30, 1);
    const v = batteryValue(p, { start: "2026-01-01", end: "2026-01-03" }, one);
    expect(v.incomplete).toBe(1);
    expect(v.days.map((d) => [d.day, d.earned, d.repeated])).toEqual([["2026-01-01", 90, 0], ["2026-01-03", 90, 0]]);
    expect(wholeDay(p, "2026-01-02")).toBeNull();
    expect(batteryDay(p, "2026-01-02", one)).toBeNull();
  });

  it("knows days of 23 and 25 hours", () => {
    expect(wholeDay(prices("2026-03-28", "2026-03-30", () => 100), "2026-03-29")).toHaveLength(23);
    expect(wholeDay(prices("2026-10-24", "2026-10-26", () => 100), "2026-10-25")).toHaveLength(25);
    expect(batteryValue(prices("2026-03-28", "2026-03-30", () => 100), { start: "2026-03-28", end: "2026-03-30" }, one).incomplete).toBe(0);
  });
});

describe("a battery behind a meter", () => {
  it("earns less when it sells to the grid than when somebody uses what it delivers", () => {
    const p = prices("2026-01-01", "2026-01-01", () => 200);
    const day = (ownUse: boolean) => batteryValue(p, { start: "2026-01-01", end: "2026-01-01" }, behindMeter({ hours: 1, efficiency: 80 }, { wear: 5, fee: 100, ownUse })).days[0].earned;
    // Buys 1.25 MWh at 110 and delivers 1 MWh at 200, or saves 300 with it; 5 for wear.
    expect(day(false)).toBeCloseTo(200 - 1.25 * 110 - 5, 9);
    expect(day(true)).toBeCloseTo(300 - 1.25 * 110 - 5, 9);
  });
});
