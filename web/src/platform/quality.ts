/**
 * Data-quality assessment and alignment of irregular source data onto a
 * regular UTC grid.
 */

import type { Frame, QualityReport, Series } from "./types";
import { HOUR, MINUTE } from "./time";

export interface RawPoint {
  t: number;
  v: number | null;
}

/** Plausible physical ranges per unit; values outside are flagged, not removed. */
const PLAUSIBLE: Record<string, [number, number]> = {
  "EUR/MWh": [-1000, 5000], // harmonised max/min clearing prices are within this band
  MW: [-200_000, 200_000],
  "%": [-1, 101],
  "°C": [-60, 60],
  "km/h": [0, 300],
  "W/m²": [0, 1500],
};

/**
 * Places points on the regular grid [start, end) with step `resMin`. Points
 * not on the grid are snapped to the containing interval; duplicates keep the
 * last value and are counted.
 */
export function alignToGrid(
  points: RawPoint[],
  start: number,
  end: number,
  resMin: number,
): { timestamps: number[]; values: (number | null)[]; duplicates: number } {
  const step = resMin * MINUTE;
  const n = Math.max(0, Math.ceil((end - start) / step));
  const timestamps = Array.from({ length: n }, (_, i) => start + i * step);
  const values: (number | null)[] = new Array(n).fill(null);
  const seen = new Uint8Array(n);
  let duplicates = 0;
  for (const p of points) {
    if (p.t < start || p.t >= end) continue;
    const i = Math.floor((p.t - start) / step);
    if (seen[i]) duplicates++;
    seen[i] = 1;
    values[i] = p.v === null || !Number.isFinite(p.v) ? null : p.v;
  }
  return { timestamps, values, duplicates };
}

export function assess(timestamps: number[], series: Series[], duplicates = 0, cutoff = Date.now()): QualityReport {
  // Only intervals that should already be published count as expected.
  const expectedIdx = timestamps.map((t, i) => (t < cutoff ? i : -1)).filter((i) => i >= 0);
  let missing = 0;
  let implausible = 0;
  const gaps: [number, number][] = [];
  const step = timestamps.length > 1 ? timestamps[1] - timestamps[0] : 0;
  for (const s of series) {
    const range = PLAUSIBLE[s.unit];
    let gapStart: number | null = null;
    for (const i of expectedIdx) {
      const v = s.values[i];
      if (v === null) {
        missing++;
        if (gapStart === null) gapStart = timestamps[i];
      } else {
        if (gapStart !== null) {
          gaps.push([gapStart, timestamps[i]]);
          gapStart = null;
        }
        if (range && (v < range[0] || v > range[1])) implausible++;
      }
    }
    if (gapStart !== null) gaps.push([gapStart, timestamps[expectedIdx[expectedIdx.length - 1]] + step]);
  }
  const expected = expectedIdx.length * series.length;
  const notes: string[] = [];
  if (missing > 0) notes.push(`${missing} of ${expected} expected values are missing`);
  if (duplicates > 0) notes.push(`${duplicates} duplicate timestamps in the source (last value kept)`);
  if (implausible > 0) notes.push(`${implausible} values outside the plausible range for their unit`);
  return {
    expectedPoints: expected,
    presentPoints: expected - missing,
    missingPoints: missing,
    gaps: mergeGaps(gaps),
    duplicateTimestamps: duplicates,
    implausibleValues: implausible,
    notes,
  };
}

function mergeGaps(g: [number, number][]): [number, number][] {
  const sorted = [...g].sort((a, b) => a[0] - b[0]);
  const out: [number, number][] = [];
  for (const x of sorted) {
    const last = out[out.length - 1];
    if (last && x[0] <= last[1]) last[1] = Math.max(last[1], x[1]);
    else out.push([x[0], x[1]]);
  }
  return out;
}

/** Publishers are some hours late; from this on it is a gap that a reader has to know about. */
const LATE_MS = 12 * HOUR;

/** The time up to now for which a frame has no value in any series, if that is longer than data are usually late. */
export function noDataSince(frame: Frame, now: number): { start: number; end: number } | null {
  const step = frame.resolutionMinutes * MINUTE;
  const last = frame.timestamps.findLastIndex((_, i) => frame.series.some((s) => s.values[i] != null));
  if (last < 0) return null;
  const start = frame.timestamps[last] + step;
  const end = Math.min(now, frame.timestamps[frame.timestamps.length - 1] + step);
  return end - start > LATE_MS ? { start, end } : null;
}

/** Aggregates a regular series to a coarser resolution by averaging (power, prices). */
export function resample(
  timestamps: number[],
  values: (number | null)[],
  fromMin: number,
  toMin: number,
): { timestamps: number[]; values: (number | null)[] } {
  if (toMin === fromMin) return { timestamps, values };
  if (toMin % fromMin !== 0) throw new Error(`cannot resample ${fromMin} min to ${toMin} min`);
  const k = toMin / fromMin;
  const ts: number[] = [];
  const vs: (number | null)[] = [];
  for (let i = 0; i < timestamps.length; i += k) {
    let sum = 0;
    let n = 0;
    for (let j = i; j < Math.min(i + k, values.length); j++) {
      const v = values[j];
      if (v !== null) {
        sum += v;
        n++;
      }
    }
    ts.push(timestamps[i]);
    // Require full coverage; a partial hour average would be biased.
    vs.push(n === k ? sum / n : null);
  }
  return { timestamps: ts, values: vs };
}
