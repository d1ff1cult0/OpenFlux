import { describe, expect, it } from "vitest";
import { alignToGrid, assess, noDataSince, resample } from "./quality";
import { HOUR, MINUTE } from "./time";
import type { Series } from "./types";

// All inputs below are synthetic.
const T0 = Date.UTC(2026, 0, 1);

function series(values: (number | null)[], unit = "MW"): Series {
  return { key: "x", label: "x", unit, values };
}

describe("noDataSince", () => {
  const frame = (values: (number | null)[]) => ({
    timestamps: values.map((_, i) => T0 + i * HOUR),
    resolutionMinutes: 60,
    series: [series(values), series(values.map(() => null))],
    provenance: [],
    quality: assess([], []),
  });
  const stops = frame(Array.from({ length: 48 }, (_, i) => (i < 10 ? 1 : null)));

  it("runs from the last value to now, or to the end of the period", () => {
    expect(noDataSince(stops, T0 + 30 * HOUR)).toEqual({ start: T0 + 10 * HOUR, end: T0 + 30 * HOUR });
    expect(noDataSince(stops, T0 + 300 * HOUR)).toEqual({ start: T0 + 10 * HOUR, end: T0 + 48 * HOUR });
  });
  it("is nothing for data that are a few hours late, for hours to come, or without any data", () => {
    expect(noDataSince(stops, T0 + 20 * HOUR)).toBeNull();
    expect(noDataSince(frame([null, null]), T0 + 30 * HOUR)).toBeNull();
  });
});

describe("alignToGrid", () => {
  it("places points on a regular grid and leaves absent intervals empty", () => {
    const r = alignToGrid(
      [
        { t: T0, v: 1 },
        { t: T0 + 2 * HOUR, v: 3 },
      ],
      T0,
      T0 + 4 * HOUR,
      60,
    );
    expect(r.timestamps).toEqual([T0, T0 + HOUR, T0 + 2 * HOUR, T0 + 3 * HOUR]);
    expect(r.values).toEqual([1, null, 3, null]);
    expect(r.duplicates).toBe(0);
  });

  it("snaps off-grid points to the containing interval", () => {
    const r = alignToGrid([{ t: T0 + 59 * MINUTE, v: 7 }], T0, T0 + 2 * HOUR, 60);
    expect(r.values).toEqual([7, null]);
  });

  it("counts duplicate timestamps and keeps the last value", () => {
    const r = alignToGrid(
      [
        { t: T0, v: 1 },
        { t: T0, v: 2 },
        { t: T0 + 10 * MINUTE, v: 3 },
      ],
      T0,
      T0 + HOUR,
      60,
    );
    expect(r.values).toEqual([3]);
    expect(r.duplicates).toBe(2);
  });

  it("drops points outside [start, end) and turns non-finite values into gaps", () => {
    const r = alignToGrid(
      [
        { t: T0 - HOUR, v: 9 },
        { t: T0, v: Number.NaN },
        { t: T0 + HOUR, v: Number.POSITIVE_INFINITY },
        { t: T0 + 2 * HOUR, v: 9 },
      ],
      T0,
      T0 + 2 * HOUR,
      60,
    );
    expect(r.values).toEqual([null, null]);
    expect(r.duplicates).toBe(0);
  });

  it("returns an empty grid for an empty range", () => {
    expect(alignToGrid([{ t: T0, v: 1 }], T0, T0, 15).timestamps).toEqual([]);
  });
});

describe("assess", () => {
  const ts = Array.from({ length: 6 }, (_, i) => T0 + i * HOUR);
  const future = T0 + 100 * HOUR;

  it("reports a complete series as complete", () => {
    const q = assess(ts, [series([1, 2, 3, 4, 5, 6])], 0, future);
    expect(q).toMatchObject({ expectedPoints: 6, presentPoints: 6, missingPoints: 0, gaps: [], implausibleValues: 0 });
    expect(q.notes).toEqual([]);
  });

  it("detects gaps, including one that runs to the end of the series", () => {
    const q = assess(ts, [series([1, null, null, 4, 5, null])], 0, future);
    expect(q.missingPoints).toBe(3);
    expect(q.presentPoints).toBe(3);
    expect(q.gaps).toEqual([
      [T0 + HOUR, T0 + 3 * HOUR],
      [T0 + 5 * HOUR, T0 + 6 * HOUR],
    ]);
    expect(q.notes).toContain("3 of 6 expected values are missing");
  });

  it("merges overlapping gaps of different series", () => {
    const q = assess(ts, [series([1, null, null, 4, 5, 6]), series([1, 2, null, null, 5, 6])], 0, future);
    expect(q.expectedPoints).toBe(12);
    expect(q.missingPoints).toBe(4);
    expect(q.gaps).toEqual([[T0 + HOUR, T0 + 4 * HOUR]]);
  });

  it("only expects intervals that start before the cutoff", () => {
    const q = assess(ts, [series([1, 2, 3, null, null, null])], 0, T0 + 3 * HOUR);
    expect(q.expectedPoints).toBe(3);
    expect(q.missingPoints).toBe(0);
    expect(q.gaps).toEqual([]);
  });

  it("flags values outside the plausible range of their unit without removing them", () => {
    const values = [50, -1500, 6000, 100, null, 4999];
    const q = assess(ts, [series(values, "EUR/MWh")], 0, future);
    expect(q.implausibleValues).toBe(2);
    expect(q.presentPoints).toBe(5);
    expect(values).toEqual([50, -1500, 6000, 100, null, 4999]);
    expect(q.notes).toContain("2 values outside the plausible range for their unit");
  });

  it("does not flag values of units without a plausible range", () => {
    const q = assess(ts, [series([1e12, -1e12, 0, 0, 0, 0], "unknown")], 0, future);
    expect(q.implausibleValues).toBe(0);
  });

  it("records duplicate timestamps passed in by the connector", () => {
    const q = assess(ts, [series([1, 2, 3, 4, 5, 6])], 4, future);
    expect(q.duplicateTimestamps).toBe(4);
    expect(q.notes).toContain("4 duplicate timestamps in the source (last value kept)");
  });
});

describe("resample", () => {
  const ts = Array.from({ length: 8 }, (_, i) => T0 + i * 15 * MINUTE);

  it("averages complete blocks", () => {
    const r = resample(ts, [1, 2, 3, 4, 10, 10, 10, 10], 15, 60);
    expect(r.timestamps).toEqual([T0, T0 + HOUR]);
    expect(r.values).toEqual([2.5, 10]);
  });

  it("marks a block with any missing value as missing", () => {
    expect(resample(ts, [1, 2, null, 4, 10, 10, 10, 10], 15, 60).values).toEqual([null, 10]);
  });

  it("marks a trailing partial block as missing", () => {
    expect(resample(ts.slice(0, 6), [1, 1, 1, 1, 2, 2], 15, 60).values).toEqual([1, null]);
  });

  it("returns the input unchanged for equal resolutions", () => {
    const values = [1, null, 3, 4, 5, 6, 7, 8];
    const r = resample(ts, values, 15, 15);
    expect(r.values).toBe(values);
  });

  it("refuses a target resolution that is not a multiple of the source", () => {
    expect(() => resample(ts, [1, 2, 3, 4, 5, 6, 7, 8], 15, 40)).toThrow(/cannot resample/);
  });
});
