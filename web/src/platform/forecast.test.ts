/**
 * Unit tests for the forecasting framework. ALL DATA IN THIS FILE IS
 * SYNTHETIC: generated series and matrices constructed to have known
 * properties. None of it is real market or grid data.
 */

import { describe, expect, it } from "vitest";
import {
  QUANTILES,
  backtest,
  calendarFeatures,
  choleskySolve,
  coverage,
  derivedProvenance,
  naive168,
  naive24,
  pinball,
  profileMean,
  residualQuantiles,
  ridgeFit,
  ridgeForecaster,
  standardModels,
  type ForecastContext,
  type Forecaster,
} from "./forecast";
import type { Provenance } from "./types";

const H = 3_600_000;
const T0 = Date.UTC(2025, 0, 6); // a Monday, 00:00 UTC

/** Deterministic pseudo-random numbers (LCG) for synthetic data. */
function rng(seed = 1) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

/** Synthetic hourly context of `days` days built from a generator. */
function synthetic(days: number, f: (i: number) => number | null, exog: Record<string, (i: number) => number> = {}): ForecastContext {
  const timestamps = Array.from({ length: days * 24 }, (_, i) => T0 + i * H);
  return {
    timestamps,
    y: timestamps.map((_, i) => f(i)),
    exog: Object.fromEntries(Object.entries(exog).map(([k, g]) => [k, timestamps.map((_, i) => g(i))])),
    calendar: calendarFeatures(timestamps, "UTC"),
  };
}

describe("naive-24h", () => {
  it("has zero error on a synthetic series with an exact 24 h period", () => {
    // Synthetic: a daily sine profile, identical every day.
    const ctx = synthetic(40, (i) => 50 + 20 * Math.sin((2 * Math.PI * (i % 24)) / 24));
    const r = backtest(ctx, [naive24], { firstIssue: 10 * 24, issues: 30, trainHours: 7 * 24 });
    const m = r.models[0].metrics;
    expect(m.n).toBe(30 * 24);
    expect(m.mae).toBeCloseTo(0, 10);
    expect(m.rmse).toBeCloseTo(0, 10);
    expect(m.coverage90).toBe(1); // zero residuals: degenerate interval contains the actual
  });

  it("refuses a horizon longer than its lag (would leak)", () => {
    const ctx = synthetic(10, () => 1);
    expect(() => naive24.fitPredict(ctx, 5 * 24, 25, 48)).toThrow();
  });
});

describe("ridge regression", () => {
  it("recovers known coefficients on synthetic noise-free linear data", () => {
    // Synthetic: y = 2 + 3 x1 − 1.5 x2 + 0.5 x3 with random features of different scales.
    const r = rng(42);
    const X: number[][] = [];
    const y: number[] = [];
    for (let i = 0; i < 400; i++) {
      const x = [r() * 10, r() * 1000 - 500, r() - 0.5];
      X.push(x);
      y.push(2 + 3 * x[0] - 1.5 * x[1] + 0.5 * x[2]);
    }
    const m = ridgeFit(X, y, 1e-8);
    expect(m.coef[0]).toBeCloseTo(3, 5);
    expect(m.coef[1]).toBeCloseTo(-1.5, 5);
    expect(m.coef[2]).toBeCloseTo(0.5, 4);
    expect(m.intercept).toBeCloseTo(2, 4);
  });

  it("shrinks coefficients towards zero as lambda grows", () => {
    // Synthetic: y = 4 x with uniform x.
    const r = rng(7);
    const X = Array.from({ length: 200 }, () => [r()]);
    const y = X.map((x) => 4 * x[0]);
    const small = ridgeFit(X, y, 1e-6).coef[0];
    const large = ridgeFit(X, y, 1e4).coef[0];
    expect(Math.abs(large)).toBeLessThan(Math.abs(small));
  });

  it("solves a small SPD system by Cholesky", () => {
    // Synthetic 3×3 SPD matrix with known solution x = [1, −2, 3].
    const A = new Float64Array([4, 12, -16, 12, 37, -43, -16, -43, 98]);
    const x = [1, -2, 3];
    const b = new Float64Array(3);
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) b[i] += A[i * 3 + j] * x[j];
    const sol = choleskySolve(A, b, 3);
    sol.forEach((v, i) => expect(v).toBeCloseTo(x[i], 10));
  });

  it("ridge forecaster recovers a synthetic lagged process with exogenous input", () => {
    // Synthetic: y(t) = 0.6 y(t−24) + 2 temp(t) + noise-free daily pattern.
    const r = rng(3);
    const temp = Array.from({ length: 60 * 24 }, () => r() * 10);
    const y: number[] = [];
    for (let i = 0; i < temp.length; i++) y.push((i >= 24 ? 0.6 * y[i - 24] : 10) + 2 * temp[i] + 5 * ((i % 24) / 24));
    const ctx = synthetic(60, (i) => y[i], { temp: (i) => temp[i] });
    const r1 = backtest(ctx, [naive24, ridgeForecaster({ exogKeys: ["temp"], lambda: 1e-6 })], {
      firstIssue: 40 * 24,
      issues: 10,
      trainHours: 28 * 24,
    });
    expect(r1.models[1].metrics.mae).toBeLessThan(1e-3);
    expect(r1.models[1].metrics.skillMae).toBeGreaterThan(0.99);
  });
});

describe("pinball loss", () => {
  it("matches hand-computed values", () => {
    // y = 10, q = 8: under-forecast by 2.
    expect(pinball(10, 8, 0.9)).toBeCloseTo(1.8, 12);
    expect(pinball(10, 8, 0.1)).toBeCloseTo(0.2, 12);
    // y = 10, q = 13: over-forecast by 3.
    expect(pinball(10, 13, 0.9)).toBeCloseTo(0.3, 12);
    expect(pinball(10, 13, 0.1)).toBeCloseTo(2.7, 12);
    expect(pinball(10, 10, 0.5)).toBe(0);
  });

  it("is averaged over quantile levels in the backtest metrics", () => {
    // Synthetic: constant series, naive forecast exact => pinball 0.
    const ctx = synthetic(20, () => 7);
    const m = backtest(ctx, [naive24], { firstIssue: 10 * 24, issues: 5, trainHours: 5 * 24 }).models[0].metrics;
    expect(m.pinball).toBe(0);
  });
});

describe("leakage", () => {
  // Synthetic: zero until a jump to 100 at day 30, 12:00 UTC.
  const JUMP = 30 * 24 + 12;
  const ctx = synthetic(45, (i) => (i >= JUMP ? 100 : 0));

  it("forecasts issued before a jump cannot know it", () => {
    const r = backtest(ctx, standardModels(), { firstIssue: 25 * 24, issues: 10, trainHours: 14 * 24 });
    for (const m of r.models) {
      const day30 = m.forecasts.find((f) => f.issueTime === T0 + 30 * 24 * H)!;
      for (const v of day30.point) expect(v === null || Math.abs(v) < 1e-6).toBe(true);
      for (const row of day30.quantiles) for (const v of row) expect(v === null || Math.abs(v) < 1e-6).toBe(true);
    }
    // After the jump, naive-24h sees it one day later.
    const n24 = r.models.find((m) => m.name === "naive-24h")!;
    const day31 = n24.forecasts.find((f) => f.issueTime === T0 + 31 * 24 * H)!;
    expect(day31.point[11]).toBe(0);
    expect(day31.point[12]).toBe(100);
  });

  it("models never see target values at or after the issue time", () => {
    let violations = 0;
    let calls = 0;
    const spy: Forecaster = {
      name: "spy",
      label: "spy",
      description: "records the latest visible index",
      exogKeys: [],
      fitPredict(c, issue, horizon) {
        calls++;
        for (let i = issue; i < c.y.length; i++) if (c.y[i] !== null) violations++;
        return { point: new Array(horizon).fill(0), residuals: [0] };
      },
    };
    backtest(ctx, [spy], { firstIssue: 10 * 24, issues: 30, trainHours: 7 * 24 });
    expect(calls).toBe(30);
    expect(violations).toBe(0);
  });

  it("naive-168h and the ridge lags stay strictly before the issue time", () => {
    const issue = 30 * 24;
    const f = naive168.fitPredict({ ...ctx, y: ctx.y.map((v, i) => (i < issue ? v : null)) }, issue, 24, 7 * 24);
    expect(f.point.every((v) => v !== null)).toBe(true);
  });
});

describe("quantiles", () => {
  it("are monotone non-decreasing across levels", () => {
    // Synthetic noisy series with weekly structure.
    const r = rng(11);
    const ctx = synthetic(70, (i) => 40 + 15 * Math.sin((2 * Math.PI * i) / 24) + 5 * ((i / 24) % 7) + 10 * (r() - 0.5));
    const res = backtest(ctx, standardModels(), { firstIssue: 40 * 24, issues: 20, trainHours: 28 * 24 });
    for (const m of res.models) {
      for (const f of m.forecasts) {
        for (let h = 0; h < 24; h++) {
          for (let k = 1; k < QUANTILES.length; k++) {
            const a = f.quantiles[k - 1][h];
            const b = f.quantiles[k][h];
            if (a !== null && b !== null) expect(b).toBeGreaterThanOrEqual(a);
          }
        }
      }
      // Hit rates are non-decreasing too.
      for (let k = 1; k < QUANTILES.length; k++) expect(m.metrics.quantileHit[k]).toBeGreaterThanOrEqual(m.metrics.quantileHit[k - 1]);
    }
  });

  it("adds empirical residual quantiles to the point forecast", () => {
    // Synthetic residuals 0..100 => q0.05 = 5, q0.5 = 50, q0.95 = 95.
    const residuals = Array.from({ length: 101 }, (_, i) => i);
    const q = residualQuantiles([1000, null], residuals);
    expect(q[0][0]).toBeCloseTo(1005, 10);
    expect(q[3][0]).toBeCloseTo(1050, 10);
    expect(q[6][0]).toBeCloseTo(1095, 10);
    expect(q[3][1]).toBeNull();
  });
});

describe("coverage", () => {
  it("counts outcomes inside inclusive intervals and skips missing values", () => {
    // Synthetic: 4 valid cases, 2 inside (one on the boundary), plus one missing.
    const y = [1, 5, 10, 0, null];
    const lo = [0, 6, 10, 1, 0];
    const hi = [2, 8, 12, 3, 1];
    expect(coverage(y, lo, hi)).toBe(0.5);
  });

  it("backtest coverage is near nominal for i.i.d. noise around a fixed profile", () => {
    // Synthetic: fixed hour-of-week profile plus i.i.d. uniform noise.
    const r = rng(5);
    const ctx = synthetic(120, (i) => 100 + 10 * Math.cos((2 * Math.PI * i) / 168) + 20 * (r() - 0.5));
    const m = backtest(ctx, [profileMean], { firstIssue: 60 * 24, issues: 60, trainHours: 56 * 24 }).models[0].metrics;
    expect(m.coverage80).toBeGreaterThan(0.72);
    expect(m.coverage80).toBeLessThan(0.88);
    expect(m.coverage90).toBeGreaterThan(m.coverage80);
    expect(m.coverage50).toBeLessThan(m.coverage80);
  });
});

describe("licence propagation", () => {
  const p = (cls: "open" | "restricted"): Provenance => ({
    source: "synthetic",
    dataset: "synthetic",
    endpoint: "",
    retrievedAt: "2025-01-01T00:00:00Z",
    status: "historical",
    license: { text: cls === "open" ? "CC BY 4.0" : "internal use only", class: cls, attribution: cls },
  });

  it("is open only if every input is open, and has status model", () => {
    const open = derivedProvenance([{ provenance: [p("open")] }, { provenance: [p("open")] }], { dataset: "x", endpoint: "" });
    expect(open.license.class).toBe("open");
    expect(open.status).toBe("model");
    const mixed = derivedProvenance([{ provenance: [p("open")] }, { provenance: [p("restricted")] }], { dataset: "x", endpoint: "" });
    expect(mixed.license.class).toBe("restricted");
  });
});
