/**
 * Forecasting framework: baseline models, probabilistic output, rolling-origin
 * backtests and evaluation metrics. Pure and dependency-free (no Node or
 * browser APIs beyond `Intl`), so it runs on the server, in the browser and
 * under vitest.
 *
 * Purpose
 * -------
 * These are BASELINES for benchmarking: simple, transparent reference models
 * that any serious forecasting method has to beat. They are not trading
 * advice and are not tuned for any market.
 *
 * Data model
 * ----------
 * A `ForecastContext` is an hourly UTC grid with the target `y`, optional
 * exogenous series (aligned to the same grid) and calendar features in a
 * stated time zone. Missing values are `null` and are never imputed: rows with
 * a missing target or feature are skipped in training, and forecasts that need
 * a missing input are `null`.
 *
 * Leakage control
 * ---------------
 * The backtest issues a forecast at index `o` (00:00 UTC of each evaluation
 * day) for indices o … o+H−1 (H = 24). Before calling a model it MASKS the
 * target: every y[i] with i ≥ o is replaced by null. A model therefore cannot
 * see the values it forecasts, whatever it does internally. Lagged target
 * features use lags ≥ 24 h only, so that with H = 24 every lag of every
 * forecast hour lies strictly before the issue time.
 *
 * Exogenous inputs (weather) are NOT masked: they are passed for the forecast
 * hours as if they were known in advance ("perfect foresight"). When those
 * inputs are model analyses or observations rather than forecasts issued
 * before `o`, results are optimistic; callers must label them as such.
 *
 * Probabilistic output
 * --------------------
 * Every model produces a point forecast; quantiles are obtained by adding
 * empirical quantiles of the model's residuals over the training window to
 * the point forecast ("residual bootstrap" / empirical error quantiles). This
 * is a simple calibration method: it assumes the error distribution is the
 * same for every hour and horizon and stable between the training window and
 * the forecast day, and it uses in-sample residuals for the regression model
 * (which understates uncertainty slightly).
 *
 * Licences
 * --------
 * Forecasts are derived data. `derivedProvenance` gives them the most
 * restrictive licence class of all inputs (see licensing.ts, rule 3) and the
 * status "model".
 */

import { combinedClass } from "./licensing";
import type { License, Provenance } from "./types";

export const HOUR_MS = 3_600_000;
export const DAY_MS = 24 * HOUR_MS;

/** Quantile levels produced by every model (ascending; includes the median). */
export const QUANTILES = [0.05, 0.1, 0.25, 0.5, 0.75, 0.9, 0.95] as const;

/** Central prediction intervals evaluated for coverage: [nominal, lower q, upper q]. */
export const INTERVALS: [number, number, number][] = [
  [0.5, 0.25, 0.75],
  [0.8, 0.1, 0.9],
  [0.9, 0.05, 0.95],
];

const INTERVAL_IDX = INTERVALS.map(([, lo, hi]) => [
  (QUANTILES as readonly number[]).indexOf(lo),
  (QUANTILES as readonly number[]).indexOf(hi),
]);

// ───────────────────────────── data model ─────────────────────────────

export interface Calendar {
  /** Local hour of day 0–23 per timestamp. */
  hour: number[];
  /** Local day of week 0–6 (0 = Monday) per timestamp. */
  dow: number[];
}

export interface ForecastContext {
  /** Hourly interval starts, Unix ms UTC, strictly increasing with step 1 h. */
  timestamps: number[];
  /** Target values; in a backtest, values at and after the issue index are null. */
  y: (number | null)[];
  /** Exogenous series aligned to `timestamps` (e.g. temperature_2m). */
  exog: Record<string, (number | null)[]>;
  calendar: Calendar;
}

export interface FittedModel {
  /** Point forecasts for indices issue … issue+horizon−1 (null if inputs missing). */
  point: (number | null)[];
  /** Residuals y − ŷ over the training window (finite values only). */
  residuals: number[];
}

export interface Forecaster {
  name: string;
  label: string;
  description: string;
  /** Exogenous series keys the model requires (empty = none). */
  exogKeys: string[];
  /**
   * Fits on the `trainHours` hours before `issue` (using only y[i] for i <
   * issue) and predicts `horizon` steps from `issue`.
   */
  fitPredict(ctx: ForecastContext, issue: number, horizon: number, trainHours: number): FittedModel;
}

export interface ProbabilisticForecast {
  issueTime: number;
  /** Point forecast per step. */
  point: (number | null)[];
  /** quantiles[k][h]: level QUANTILES[k] at step h. Non-decreasing in k. */
  quantiles: (number | null)[][];
}

// ───────────────────────────── calendar ─────────────────────────────

const WEEKDAY: Record<string, number> = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 };

/** Local hour and weekday for each timestamp in `timeZone` (default UTC). */
export function calendarFeatures(timestamps: number[], timeZone = "UTC"): Calendar {
  const f = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", weekday: "short", hourCycle: "h23" });
  const hour: number[] = [];
  const dow: number[] = [];
  for (const t of timestamps) {
    let h = 0;
    let d = 0;
    for (const p of f.formatToParts(t)) {
      if (p.type === "hour") h = Number(p.value) % 24;
      else if (p.type === "weekday") d = WEEKDAY[p.value] ?? 0;
    }
    hour.push(h);
    dow.push(d);
  }
  return { hour, dow };
}

// ───────────────────────────── statistics ─────────────────────────────

function isNum(v: number | null | undefined): v is number {
  return v !== null && v !== undefined && Number.isFinite(v);
}

/** Linear-interpolated quantile of an ascending array. */
export function quantileOfSorted(sorted: number[], q: number): number {
  if (sorted.length === 0) return NaN;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

/**
 * Turns a point forecast into quantile forecasts by adding empirical residual
 * quantiles. Output is non-decreasing across levels by construction.
 */
export function residualQuantiles(
  point: (number | null)[],
  residuals: number[],
  levels: readonly number[] = QUANTILES,
): (number | null)[][] {
  const sorted = residuals.filter(Number.isFinite).sort((a, b) => a - b);
  const offsets = levels.map((q) => (sorted.length ? quantileOfSorted(sorted, q) : NaN));
  return offsets.map((off) => point.map((p) => (p === null || !Number.isFinite(off) ? null : p + off)));
}

// ───────────────────────────── ridge regression ─────────────────────────────

/**
 * Cholesky decomposition and solve of A x = b for a symmetric positive
 * definite matrix A (row-major n×n). Throws if A is not positive definite.
 */
export function choleskySolve(A: Float64Array, b: Float64Array, n: number): Float64Array {
  const L = new Float64Array(n * n);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let s = A[i * n + j];
      for (let k = 0; k < j; k++) s -= L[i * n + k] * L[j * n + k];
      if (i === j) {
        if (!(s > 0)) throw new Error("matrix is not positive definite");
        L[i * n + i] = Math.sqrt(s);
      } else {
        L[i * n + j] = s / L[j * n + j];
      }
    }
  }
  // Forward substitution L z = b, then back substitution Lᵀ x = z.
  const z = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let s = b[i];
    for (let k = 0; k < i; k++) s -= L[i * n + k] * z[k];
    z[i] = s / L[i * n + i];
  }
  const x = new Float64Array(n);
  for (let i = n - 1; i >= 0; i--) {
    let s = z[i];
    for (let k = i + 1; k < n; k++) s -= L[k * n + i] * x[k];
    x[i] = s / L[i * n + i];
  }
  return x;
}

export interface RidgeModel {
  /** Coefficients on the original (unstandardised) feature scale. */
  coef: number[];
  intercept: number;
}

/**
 * Ridge regression via the normal equations on standardised features:
 * β = (ZᵀZ + λI)⁻¹ Zᵀ(y − ȳ), with Z the column-standardised design matrix.
 * The intercept is not penalised. Constant columns get zero coefficients.
 */
export function ridgeFit(X: ArrayLike<number>[], y: ArrayLike<number>, lambda = 1): RidgeModel {
  const n = X.length;
  const p = n ? X[0].length : 0;
  if (n === 0) throw new Error("ridgeFit: no rows");
  const mean = new Float64Array(p);
  const sd = new Float64Array(p);
  let ym = 0;
  for (let i = 0; i < n; i++) {
    ym += y[i];
    for (let j = 0; j < p; j++) mean[j] += X[i][j];
  }
  ym /= n;
  for (let j = 0; j < p; j++) mean[j] /= n;
  for (let i = 0; i < n; i++) for (let j = 0; j < p; j++) sd[j] += (X[i][j] - mean[j]) ** 2;
  for (let j = 0; j < p; j++) {
    sd[j] = Math.sqrt(sd[j] / n);
    if (!(sd[j] > 1e-12)) sd[j] = 0; // constant column
  }
  const A = new Float64Array(p * p);
  const b = new Float64Array(p);
  const z = new Float64Array(p);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < p; j++) z[j] = sd[j] ? (X[i][j] - mean[j]) / sd[j] : 0;
    const yc = y[i] - ym;
    for (let j = 0; j < p; j++) {
      const zj = z[j];
      if (zj === 0) continue;
      b[j] += zj * yc;
      const row = j * p;
      for (let k = 0; k <= j; k++) A[row + k] += zj * z[k];
    }
  }
  for (let j = 0; j < p; j++) {
    for (let k = 0; k < j; k++) A[k * p + j] = A[j * p + k];
    A[j * p + j] += lambda > 0 ? lambda : 1e-9;
  }
  const beta = choleskySolve(A, b, p);
  const coef = Array.from(beta, (bj, j) => (sd[j] ? bj / sd[j] : 0));
  const intercept = ym - coef.reduce((s, c, j) => s + c * mean[j], 0);
  return { coef, intercept };
}

export function ridgePredict(m: RidgeModel, x: ArrayLike<number>): number {
  let s = m.intercept;
  for (let j = 0; j < m.coef.length; j++) s += m.coef[j] * x[j];
  return s;
}

// ───────────────────────────── baseline models ─────────────────────────────

function trainStart(issue: number, trainHours: number): number {
  return Math.max(0, issue - trainHours);
}

/** Seasonal naive: ŷ(t) = y(t − lag). Valid for horizon ≤ lag. */
export function seasonalNaive(lag: number, name: string, label: string, description: string): Forecaster {
  return {
    name,
    label,
    description,
    exogKeys: [],
    fitPredict(ctx, issue, horizon, trainHours) {
      if (horizon > lag) throw new Error(`${name}: horizon ${horizon} exceeds lag ${lag} (would leak)`);
      const { y } = ctx;
      const residuals: number[] = [];
      for (let t = Math.max(lag, trainStart(issue, trainHours)); t < issue; t++) {
        const a = y[t];
        const f = y[t - lag];
        if (isNum(a) && isNum(f)) residuals.push(a - f);
      }
      const point: (number | null)[] = [];
      for (let h = 0; h < horizon; h++) {
        const v = y[issue + h - lag];
        point.push(isNum(v) ? v : null);
      }
      return { point, residuals };
    },
  };
}

export const naive24 = seasonalNaive(24, "naive-24h", "Naive 24 h", "Same hour on the previous day.");
export const naive168 = seasonalNaive(168, "naive-168h", "Naive 168 h", "Same hour one week earlier.");

/**
 * Hour-of-week profile: mean of all training-window values with the same
 * local weekday and hour. Training residuals are leave-one-out (each value is
 * compared with the mean of the other values in its bucket).
 */
export const profileMean: Forecaster = {
  name: "profile-mean",
  label: "Profile mean",
  description: "Mean by local hour of week over the training window.",
  exogKeys: [],
  fitPredict(ctx, issue, horizon, trainHours) {
    const { y, calendar } = ctx;
    const sum = new Float64Array(168);
    const cnt = new Float64Array(168);
    const s0 = trainStart(issue, trainHours);
    const bucket = (i: number) => calendar.dow[i] * 24 + calendar.hour[i];
    for (let t = s0; t < issue; t++) {
      const v = y[t];
      if (!isNum(v)) continue;
      sum[bucket(t)] += v;
      cnt[bucket(t)] += 1;
    }
    const residuals: number[] = [];
    for (let t = s0; t < issue; t++) {
      const v = y[t];
      if (!isNum(v)) continue;
      const b = bucket(t);
      if (cnt[b] > 1) residuals.push(v - (sum[b] - v) / (cnt[b] - 1));
    }
    const point: (number | null)[] = [];
    for (let h = 0; h < horizon; h++) {
      const i = issue + h;
      const b = i < calendar.dow.length ? bucket(i) : -1;
      point.push(b >= 0 && cnt[b] > 0 ? sum[b] / cnt[b] : null);
    }
    return { point, residuals };
  },
};

/** Target lags (hours) used by the regression model. All ≥ 24 h to avoid leakage at H = 24. */
export const RIDGE_LAGS = [24, 48, 168];

export interface RidgeOptions {
  name?: string;
  label?: string;
  lambda?: number;
  /** Exogenous series keys used as same-hour features. */
  exogKeys?: string[];
}

/**
 * Ridge regression on lagged target values (t−24, t−48, t−168), hour-of-day
 * and day-of-week one-hot dummies (local time) and optional same-hour
 * exogenous features.
 */
export function ridgeForecaster(opts: RidgeOptions = {}): Forecaster {
  const exogKeys = opts.exogKeys ?? [];
  const lambda = opts.lambda ?? 1;
  const nLag = RIDGE_LAGS.length;
  const p = nLag + 24 + 7 + exogKeys.length;
  const maxLag = Math.max(...RIDGE_LAGS);

  /** Feature row for target index t, or null if an input is missing. */
  function features(ctx: ForecastContext, t: number, out: Float64Array): boolean {
    if (t - maxLag < 0) return false;
    out.fill(0);
    for (let k = 0; k < nLag; k++) {
      const v = ctx.y[t - RIDGE_LAGS[k]];
      if (!isNum(v)) return false;
      out[k] = v;
    }
    out[nLag + ctx.calendar.hour[t]] = 1;
    out[nLag + 24 + ctx.calendar.dow[t]] = 1;
    for (let e = 0; e < exogKeys.length; e++) {
      const v = ctx.exog[exogKeys[e]]?.[t];
      if (!isNum(v)) return false;
      out[nLag + 31 + e] = v;
    }
    return true;
  }

  return {
    name: opts.name ?? (exogKeys.length ? "ridge-weather" : "ridge"),
    label: opts.label ?? (exogKeys.length ? "Ridge + weather" : "Ridge"),
    description:
      `Ridge regression (λ = ${lambda}, standardised features) on lags ${RIDGE_LAGS.map((l) => `t−${l}`).join(", ")}, ` +
      `hour-of-day and day-of-week dummies` +
      (exogKeys.length ? ` and same-hour ${exogKeys.join(", ")}` : "") +
      ".",
    exogKeys,
    fitPredict(ctx, issue, horizon, trainHours) {
      const rows: Float64Array[] = [];
      const targets: number[] = [];
      for (let t = trainStart(issue, trainHours); t < issue; t++) {
        const v = ctx.y[t];
        if (!isNum(v)) continue;
        const x = new Float64Array(p);
        if (!features(ctx, t, x)) continue;
        rows.push(x);
        targets.push(v);
      }
      // Require at least one week of complete rows; otherwise abstain.
      if (rows.length < Math.max(168, 2 * p)) return { point: new Array(horizon).fill(null), residuals: [] };
      const model = ridgeFit(rows, targets, lambda);
      const residuals = rows.map((x, i) => targets[i] - ridgePredict(model, x));
      const x = new Float64Array(p);
      const point: (number | null)[] = [];
      for (let h = 0; h < horizon; h++) point.push(features(ctx, issue + h, x) ? ridgePredict(model, x) : null);
      return { point, residuals };
    },
  };
}

// ───────────────────────────── metrics ─────────────────────────────

/** Pinball (quantile) loss of quantile forecast q at level tau for outcome y. */
export function pinball(y: number, q: number, tau: number): number {
  const d = y - q;
  return d >= 0 ? tau * d : (tau - 1) * d;
}

/** Fraction of outcomes inside [lo, hi] (inclusive), over non-missing triples. */
export function coverage(y: (number | null)[], lo: (number | null)[], hi: (number | null)[]): number {
  let n = 0;
  let inside = 0;
  for (let i = 0; i < y.length; i++) {
    const a = y[i];
    const l = lo[i];
    const u = hi[i];
    if (!isNum(a) || !isNum(l) || !isNum(u)) continue;
    n++;
    if (a >= l && a <= u) inside++;
  }
  return n ? inside / n : NaN;
}

export interface Metrics {
  /** Number of evaluated hours (actual and forecast both present). */
  n: number;
  mae: number;
  rmse: number;
  /** Mean error (forecast − actual); positive = over-forecast. */
  bias: number;
  /** Pinball loss averaged over all quantile levels and hours. */
  pinball: number;
  /** Empirical coverage of the central 50 %, 80 % and 90 % intervals. */
  coverage50: number;
  coverage80: number;
  coverage90: number;
  /** Observed frequency of actual ≤ quantile, per level in QUANTILES. */
  quantileHit: number[];
  /** 1 − MAE / MAE(naive-24h) on the hours both models forecast. */
  skillMae: number | null;
  /** 1 − pinball / pinball(naive-24h) on the hours both models forecast. */
  skillPinball: number | null;
  /** MAE by step ahead (index 0 = first hour after issue). */
  maeByHorizon: (number | null)[];
}

interface Obs {
  y: number;
  point: number;
  q: number[];
  h: number;
  key: number; // global index, used to pair models for skill scores
}

function scores(obs: Obs[]): { mae: number; pinball: number } {
  let ae = 0;
  let pl = 0;
  for (const o of obs) {
    ae += Math.abs(o.point - o.y);
    for (let k = 0; k < QUANTILES.length; k++) pl += pinball(o.y, o.q[k], QUANTILES[k]);
  }
  return { mae: ae / obs.length, pinball: pl / (obs.length * QUANTILES.length) };
}

function computeMetrics(obs: Obs[], horizon: number, ref: Obs[] | null): Metrics {
  const n = obs.length;
  if (n === 0) {
    return {
      n: 0, mae: NaN, rmse: NaN, bias: NaN, pinball: NaN, coverage50: NaN, coverage80: NaN, coverage90: NaN,
      quantileHit: QUANTILES.map(() => NaN), skillMae: null, skillPinball: null, maeByHorizon: new Array(horizon).fill(null),
    };
  }
  let se = 0;
  let err = 0;
  const hits = new Array(QUANTILES.length).fill(0);
  const cov = INTERVALS.map(() => 0);
  const hAe = new Array(horizon).fill(0);
  const hN = new Array(horizon).fill(0);
  for (const o of obs) {
    const e = o.point - o.y;
    se += e * e;
    err += e;
    hAe[o.h] += Math.abs(e);
    hN[o.h] += 1;
    for (let k = 0; k < QUANTILES.length; k++) if (o.y <= o.q[k]) hits[k]++;
    INTERVAL_IDX.forEach(([lo, hi], j) => {
      if (o.y >= o.q[lo] && o.y <= o.q[hi]) cov[j]++;
    });
  }
  const s = scores(obs);
  let skillMae: number | null = null;
  let skillPinball: number | null = null;
  if (ref) {
    const refByKey = new Map(ref.map((r) => [r.key, r]));
    const mine = obs.filter((o) => refByKey.has(o.key));
    const theirs = mine.map((o) => refByKey.get(o.key)!);
    if (mine.length) {
      const a = scores(mine);
      const b = scores(theirs);
      skillMae = b.mae > 0 ? 1 - a.mae / b.mae : null;
      skillPinball = b.pinball > 0 ? 1 - a.pinball / b.pinball : null;
    }
  }
  return {
    n,
    mae: s.mae,
    rmse: Math.sqrt(se / n),
    bias: err / n,
    pinball: s.pinball,
    coverage50: cov[0] / n,
    coverage80: cov[1] / n,
    coverage90: cov[2] / n,
    quantileHit: hits.map((x) => x / n),
    skillMae,
    skillPinball,
    maeByHorizon: hAe.map((x, h) => (hN[h] ? x / hN[h] : null)),
  };
}

// ───────────────────────────── backtest ─────────────────────────────

export interface BacktestOptions {
  /** Index of the first issue time (must be 00:00 UTC for a daily schedule). */
  firstIssue: number;
  /** Number of daily issues. */
  issues: number;
  /** Steps per forecast (default 24). */
  horizon?: number;
  /** Training window in hours (default 28 days). */
  trainHours?: number;
  /** Hours between issues (default 24). */
  step?: number;
}

export interface ModelBacktest {
  name: string;
  label: string;
  description: string;
  exogKeys: string[];
  metrics: Metrics;
  forecasts: ProbabilisticForecast[];
}

export interface BacktestResult {
  horizon: number;
  trainHours: number;
  quantiles: number[];
  issueTimes: number[];
  models: ModelBacktest[];
}

/**
 * Rolling-origin backtest. At each issue index o the target is masked from o
 * onwards (see module notes), every model is fitted on the `trainHours` before
 * o and forecasts o … o+horizon−1. Metrics are computed per model over all
 * hours where both the actual and that model's forecast exist; skill scores
 * pair each model with naive-24h on the hours both forecast.
 */
export function backtest(ctx: ForecastContext, models: Forecaster[], opts: BacktestOptions): BacktestResult {
  const horizon = opts.horizon ?? 24;
  const trainHours = opts.trainHours ?? 28 * 24;
  const step = opts.step ?? 24;
  const N = ctx.y.length;
  const issueIdx: number[] = [];
  for (let k = 0; k < opts.issues; k++) {
    const o = opts.firstIssue + k * step;
    if (o >= N) break;
    issueIdx.push(o);
  }
  const masked: (number | null)[] = new Array(N).fill(null);
  const view: ForecastContext = { ...ctx, y: masked };
  const obsBy = new Map<string, Obs[]>();
  const fcBy = new Map<string, ProbabilisticForecast[]>();
  for (const m of models) {
    obsBy.set(m.name, []);
    fcBy.set(m.name, []);
  }
  let visible = 0; // masked[i] = y[i] for i < visible
  for (const o of issueIdx) {
    // Reveal data up to (not including) the issue index. Issues are increasing,
    // so everything at or after o has never been revealed and is still null.
    for (let i = visible; i < o; i++) masked[i] = ctx.y[i];
    visible = Math.max(visible, o);
    for (const m of models) {
      const fit = m.fitPredict(view, o, horizon, trainHours);
      const point = fit.point.slice(0, horizon).map((v, h) => (o + h < N ? v : null));
      const quantiles = residualQuantiles(point, fit.residuals);
      fcBy.get(m.name)!.push({ issueTime: ctx.timestamps[o], point, quantiles });
      const obs = obsBy.get(m.name)!;
      for (let h = 0; h < horizon && o + h < N; h++) {
        const a = ctx.y[o + h];
        const p = point[h];
        if (!isNum(a) || !isNum(p)) continue;
        const q = quantiles.map((row) => row[h] as number);
        if (q.some((v) => !isNum(v))) continue;
        obs.push({ y: a, point: p, q, h, key: o + h });
      }
    }
  }
  const ref = obsBy.get(naive24.name) ?? null;
  return {
    horizon,
    trainHours,
    quantiles: [...QUANTILES],
    issueTimes: issueIdx.map((o) => ctx.timestamps[o]),
    models: models.map((m) => ({
      name: m.name,
      label: m.label,
      description: m.description,
      exogKeys: m.exogKeys,
      metrics: computeMetrics(obsBy.get(m.name)!, horizon, m.name === naive24.name ? null : ref),
      forecasts: fcBy.get(m.name)!,
    })),
  };
}

/** The standard model set; the weather model is included when `weatherKeys` is non-empty. */
export function standardModels(weatherKeys: string[] = []): Forecaster[] {
  const ms: Forecaster[] = [naive24, naive168, profileMean, ridgeForecaster()];
  if (weatherKeys.length) ms.push(ridgeForecaster({ exogKeys: weatherKeys }));
  return ms;
}

// ───────────────────────────── licence propagation ─────────────────────────────

/**
 * Provenance of model output derived from `inputs`. The licence class is the
 * most restrictive of all inputs (restricted if any input is restricted); the
 * attribution names every input source.
 */
export function derivedProvenance(
  inputs: { provenance: Provenance[] }[],
  meta: { dataset: string; endpoint: string; note?: string; generatedAt?: number },
): Provenance {
  const cls = combinedClass(inputs);
  const all = inputs.flatMap((f) => f.provenance);
  const attributions = [...new Set(all.map((p) => p.license.attribution).filter(Boolean))];
  const restricted = all.find((p) => p.license.class !== "open");
  const license: License =
    cls === "open"
      ? {
          text: `Derived from inputs licensed under: ${[...new Set(all.map((p) => p.license.text))].join("; ")}`,
          class: "open",
          attribution: `OpenFlux model output derived from ${attributions.join("; ")}`,
          url: all.find((p) => p.license.url)?.license.url,
        }
      : {
          text: `Restricted: derived from restricted input (${restricted?.license.text ?? "unknown licence"}). Derived data inherits the input's terms.`,
          class: "restricted",
          attribution: `OpenFlux model output derived from ${attributions.join("; ")} (restricted)`,
          url: restricted?.license.url,
        };
  const oldest = all.map((p) => Date.parse(p.retrievedAt)).filter(Number.isFinite);
  return {
    source: "OpenFlux forecasting lab",
    dataset: meta.dataset,
    endpoint: meta.endpoint,
    retrievedAt: new Date(meta.generatedAt ?? (oldest.length ? Math.min(...oldest) : Date.now())).toISOString(),
    status: "model",
    license,
    note: meta.note,
  };
}
