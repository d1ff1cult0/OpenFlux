import { describe, expect, it } from "vitest";
import { commonDay, commonHours, deliveryDays } from "./analytics";
import { DAY, HOUR, parseDay } from "./time";

describe("deliveryDays", () => {
  /** Hourly prices in a period, each the number of the hour since its start. */
  const hourly = (from: string, to: string) => {
    const start = Date.parse(from);
    const timestamps = Array.from({ length: (Date.parse(to) - start) / HOUR }, (_, i) => start + i * HOUR);
    return { timestamps, values: timestamps.map((_, i) => i) };
  };
  const days = (last: string) => [0, 1, 2].map((i) => parseDay(last) - i * DAY);

  it("runs from midnight to midnight in Brussels", () => {
    const { timestamps, values } = hourly("2026-12-25T00:00Z", "2026-12-26T23:00Z");
    // 26 December begins at 23:00 UTC on the 25th.
    expect(deliveryDays(timestamps, values, HOUR, days("2026-12-26"))[0]).toEqual({ day: "2026-12-26", mean: 34.5, min: 23, max: 46 });
  });

  it("passes over a day without its prices", () => {
    const { timestamps, values } = hourly("2026-12-24T23:00Z", "2026-12-26T10:00Z");
    expect(deliveryDays(timestamps, values, HOUR, days("2026-12-26"))[0]).toMatchObject({ day: "2026-12-25", min: 0, max: 23 });
    expect(deliveryDays(timestamps, values.map(() => null), HOUR, days("2026-12-26"))).toEqual([]);
  });

  it("has 25 or 23 hours when the clock changes", () => {
    const autumn = hourly("2026-10-24T22:00Z", "2026-10-26T23:00Z");
    expect(deliveryDays(autumn.timestamps, autumn.values, HOUR, days("2026-10-25"))[0]).toMatchObject({ day: "2026-10-25", min: 0, max: 24 });
    const spring = hourly("2026-03-28T23:00Z", "2026-03-30T22:00Z");
    expect(deliveryDays(spring.timestamps, spring.values, HOUR, days("2026-03-29"))[0]).toMatchObject({ day: "2026-03-29", min: 0, max: 22 });
  });
});

describe("commonDay", () => {
  const has = (...days: string[]) => days.map((day) => ({ day }));
  it("is the latest day that nearly all zones have", () => {
    const late = has("2027-01-01", "2026-12-31");
    expect(commonDay([has("2027-01-02", ...late.map((d) => d.day)), late, late, late])).toBe("2027-01-01");
    expect(commonDay([has("2027-01-02"), has("2027-01-02"), has("2027-01-02"), has("2027-01-02"), has("2027-01-01"), []])).toBe("2027-01-02");
  });
  it("is the one that most of them have when there is no such day", () => {
    expect(commonDay([has("2027-01-02"), has("2027-01-01"), has("2027-01-01")])).toBe("2027-01-01");
    expect(commonDay([[], []])).toBeNull();
  });
});

describe("commonHours", () => {
  it("keeps the whole hours that both frames have, whatever their resolution", () => {
    const frame = (key: string, minutes: number, values: (number | null)[]) => ({
      timestamps: values.map((_, i) => i * minutes * 60_000), resolutionMinutes: minutes, series: [{ key, label: key, unit: "MW", values }],
      provenance: [], quality: { expectedPoints: 0, presentPoints: 0, missingPoints: 0, duplicateTimestamps: 0, implausibleValues: 0, gaps: [], notes: [] },
    });
    const c = commonHours(frame("Load", 60, [1, null, 3, 4]), "Load", frame("sum", 15, [1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4]), "sum");
    expect(c.hours).toBe(2);
    expect(c.a.series[0].values).toEqual([1, null, 3, null]);
    expect(c.b.series[0].values).toEqual([1, 1, 1, 1, null, null, null, null, 3, 3, 3, 3, null, null]);
  });
});
