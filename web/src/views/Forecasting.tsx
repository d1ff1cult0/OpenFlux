"use client";

import { useMemo, useState } from "react";
import { Announce } from "@/components/Announce";
import { Chart, withTable } from "@/components/Chart";
import "@/components/chartsSoon";
import { timeLabel } from "@/components/chartTable";
import { DataTable, fmt, type Column } from "@/components/DataTable";
import { Figure, Placeholder, SourceLine, StatusTag, WithheldNotice } from "@/components/Figure";
import { PageHead } from "@/components/Shell";
import { TZ_NOTE, fmtTime, noDataArea } from "@/components/series";
import type { Query } from "@/components/RangeControl";
import { useApi } from "@/components/useApi";
import { useQueryInAddress } from "@/components/useQuery";
import { UseData } from "@/components/UseData";
import { READ_CSV } from "@/platform/examples";
import { download } from "@/engine/client";
import { MIX_COUNTRIES, OPEN_PRICE_ZONES } from "@/platform/catalog";
import type { Provenance, QualityReport, Withheld } from "@/platform/types";

// ───────────────────────────── API types ─────────────────────────────

interface Metrics {
  n: number;
  mae: number | null;
  rmse: number | null;
  bias: number | null;
  pinball: number | null;
  coverage50: number | null;
  coverage80: number | null;
  coverage90: number | null;
  quantileHit: (number | null)[];
  skillMae: number | null;
  skillPinball: number | null;
  maeByHorizon: (number | null)[];
}

interface ModelResult {
  name: string;
  label: string;
  description: string;
  exogKeys: string[];
  metrics: Metrics;
}

interface DayForecast {
  issueTime: number;
  point: (number | null)[];
  quantiles: (number | null)[][];
}

interface BacktestResponse {
  withheld?: Withheld;
  target: "price" | "load";
  zone: string;
  country: string;
  unit: string;
  period: { start: string; end: string; days: number };
  trainDays: number;
  horizon: number;
  calendarTimeZone: string;
  weather: { requested: boolean; used: boolean; coverage: number | null };
  quantiles: number[];
  models: ModelResult[];
  actual: { start: number; stepMinutes: number; values: (number | null)[] };
  forecasts: { model: string; days: DayForecast[] }[];
  provenance: { inputs: Provenance[]; model: Provenance };
  quality: { target: QualityReport; weather: QualityReport | null };
  assumptions: string[];
  warnings: string[];
  generatedAt: string;
  computeMs: number;
}

// ───────────────────────────── constants ─────────────────────────────

const DAY = 86_400_000;
const HOUR = 3_600_000;

/** Fixed colour per model, so a model keeps its colour in every figure. */
const MODEL_COLORS: Record<string, string> = {
  "naive-24h": "#5b5f66",
  "naive-168h": "#8a6d1f",
  "profile-mean": "#7a5195",
  ridge: "#0d5ea6",
  "ridge-weather": "#2d7a4a",
};
/** What a model does, in words; the exported file and the method below the charts have its technical name. */
const MODEL_NAMES: Record<string, string> = {
  "naive-24h": "Same as the day before",
  "naive-168h": "Same as a week before",
  "profile-mean": "Mean of that hour of the week",
  ridge: "Regression",
  "ridge-weather": "Regression with weather",
};
const ACTUAL_COLOR = "#1b1d1f";
const modelColor = (name: string) => MODEL_COLORS[name] ?? "#3b8ea5";

/** Zones offered for load: one per country with generation-mix data. */
const LOAD_ZONES = MIX_COUNTRIES.map((c) => {
  const z = OPEN_PRICE_ZONES.find((x) => x.country === c.code);
  return z ? { code: z.code, name: c.name } : null;
}).filter((x): x is { code: string; name: string } => x !== null);

const PERIODS = [30, 60, 90];
const TRAIN_WINDOWS = [14, 28, 56];

function isoDay(ms: number) {
  return new Date(ms).toISOString().slice(0, 10);
}

/** Evaluation period of `days` days ending yesterday (UTC). */
function period(days: number) {
  const end = Math.floor(Date.now() / DAY) * DAY - DAY;
  return { start: isoDay(end - (days - 1) * DAY), end: isoDay(end) };
}

const pct = (v: number | null | undefined, digits = 1) => (v === null || v === undefined || !Number.isFinite(v) ? "–" : `${fmt(100 * v, digits)} %`);

// ───────────────────────────── metrics table ─────────────────────────────

type Better = "low" | "high" | { target: number } | "absLow";

function bestOf(rows: ModelResult[], get: (m: Metrics) => number | null, better: Better): number | null {
  let best: number | null = null;
  let bestScore = Infinity;
  for (const r of rows) {
    const v = get(r.metrics);
    if (v === null || !Number.isFinite(v)) continue;
    const score = better === "low" ? v : better === "high" ? -v : better === "absLow" ? Math.abs(v) : Math.abs(v - better.target);
    if (score < bestScore) {
      bestScore = score;
      best = v;
    }
  }
  return best;
}

function MetricsTable({
  models,
  unit,
  all,
  selected,
  onSelect,
}: {
  models: ModelResult[];
  unit: string;
  /** Every measure, and not only those that answer the question. */
  all: boolean;
  selected: string;
  onSelect: (name: string) => void;
}) {
  const columns = useMemo<Column<ModelResult>[]>(() => {
    const metric = (
      key: string,
      label: string,
      get: (m: Metrics) => number | null,
      better: Better,
      format: (v: number | null) => string,
      title: string,
    ): Column<ModelResult> => {
      const best = bestOf(models, get, better);
      return {
        key,
        label,
        align: "r",
        title,
        value: (r) => get(r.metrics),
        format: (v) => format(v as number | null),
        className: (r) => (best !== null && get(r.metrics) === best ? "ok" : undefined),
      };
    };
    const against = (v: number | null) => (v === null ? "–" : Math.abs(v) < 0.005 ? "the same" : `${pct(Math.abs(v), 0)} ${v > 0 ? "smaller" : "larger"}`);
    const num = (d: number) => (v: number | null) => fmt(v, d);
    return [
      {
        key: "model",
        label: "Forecast",
        value: (r) => r.label,
        format: (v, r) => (
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }} title={r.description}>
            <span style={{ width: 9, height: 9, background: modelColor(r.name) }} />
            {v}
          </span>
        ),
      },
      metric("mae", all ? "MAE" : "Average error", (m) => m.mae, "low", num(1), `Mean absolute error, ${unit}`),
      ...(all
        ? [
            metric("rmse", "RMSE", (m) => m.rmse, "low", num(1), `Root mean squared error, ${unit}`),
            metric("bias", "Bias", (m) => m.bias, "absLow", num(1), `Mean error (forecast − actual), ${unit}; best = closest to 0`),
            metric("pinball", "Pinball", (m) => m.pinball, "low", num(2), `Pinball loss averaged over the 7 quantile levels, ${unit}`),
          ]
        : []),
      {
        ...metric("skill", all ? "Skill MAE" : "Against the day before", (m) => m.skillMae, "high", (v) => pct(v), "1 − MAE / MAE(naive-24h), on hours both models forecast"),
        format: (v: number | string | null, r: ModelResult) => (r.name === "naive-24h" ? "reference" : all ? pct(v as number | null) : against(v as number | null)),
      },
      ...(all
        ? [
            {
              ...metric("skillp", "Skill pinball", (m) => m.skillPinball, "high", (v) => pct(v), "1 − pinball / pinball(naive-24h), on hours both models forecast"),
              format: (v: number | string | null, r: ModelResult) => (r.name === "naive-24h" ? "reference" : pct(v as number | null)),
            },
          ]
        : []),
      metric("cov80", all ? "Cov. 80 %" : "In its 80 % band", (m) => m.coverage80, { target: 0.8 }, (v) => pct(v, all ? 1 : 0), "Share of actuals inside the 10–90 % interval; best = closest to 80 %"),
      ...(all ? [metric("cov90", "Cov. 90 %", (m) => m.coverage90, { target: 0.9 }, (v) => pct(v), "Share of actuals inside the 5–95 % interval; best = closest to 90 %")] : []),
    ];
  }, [models, unit, all]);

  return (
    <DataTable
      rows={models}
      columns={columns}
      rowKey={(r) => r.name}
      initialSort={{ key: "mae", dir: "asc" }}
      onRowClick={(r) => onSelect(r.name)}
      selectedKey={selected}
      caption="Backtest metrics per model"
    />
  );
}

/** The table in one sentence. */
function Result({ best, unit }: { best: ModelResult; unit: string }) {
  const { mae, skillMae } = best.metrics;
  if (mae === null) return null;
  return (
    <p className="fc-result">
      <strong>{best.label}</strong> came closest: {fmt(mae, 1)} {unit} off on average
      {best.name === "naive-24h" ? ". No model did better than repeating the day before." : skillMae !== null && skillMae > 0 ? `, ${skillMae < 0.02 ? "hardly" : pct(skillMae, 0)} less than repeating the day before.` : "."}
      {best.name === "ridge-weather" && " It uses the weather as if it were known in advance, so its score is optimistic."}
    </p>
  );
}

// ───────────────────────────── charts ─────────────────────────────

/** The hours at the end of the charted days for which the source has no actual value. */
function actualGap(d: BacktestResponse) {
  const { start, values } = d.actual;
  const last = values.findLastIndex((v) => v !== null);
  // A few hours are too narrow for the reason that is written in it.
  return last < 0 || last >= values.length - 6 ? null : { start: start + (last + 1) * HOUR, end: start + values.length * HOUR };
}

function fanOption(d: BacktestResponse, model: string) {
  const fc = d.forecasts.find((f) => f.model === model);
  if (!fc || !fc.days.length) return null;
  const qi = (q: number) => d.quantiles.indexOf(q);
  const [i10, i25, i75, i90] = [qi(0.1), qi(0.25), qi(0.75), qi(0.9)];
  const t: number[] = [];
  const point: (number | null)[] = [];
  const q10: (number | null)[] = [];
  const q25: (number | null)[] = [];
  const q75: (number | null)[] = [];
  const q90: (number | null)[] = [];
  for (const day of fc.days) {
    for (let h = 0; h < day.point.length; h++) {
      t.push(day.issueTime + h * HOUR);
      point.push(day.point[h]);
      q10.push(day.quantiles[i10]?.[h] ?? null);
      q25.push(day.quantiles[i25]?.[h] ?? null);
      q75.push(day.quantiles[i75]?.[h] ?? null);
      q90.push(day.quantiles[i90]?.[h] ?? null);
    }
  }
  const actualAt = new Map(d.actual.values.map((v, i) => [d.actual.start + i * HOUR, v]));
  const actual = t.map((x) => actualAt.get(x) ?? null);
  const diff = (a: (number | null)[], b: (number | null)[]) => a.map((v, i) => (v === null || b[i] === null ? null : (v as number) - (b[i] as number)));
  const color = modelColor(model);
  const label = d.models.find((m) => m.name === model)?.label ?? model;
  const xy = (vals: (number | null)[]) => vals.map((v, i) => [t[i], v]);
  const band = { type: "line", symbol: "none", lineStyle: { opacity: 0 }, stackStrategy: "all", silent: true, tooltip: { show: false } };
  const n = (v: number | null) => (v === null ? "–" : `${fmt(v, 1)} ${d.unit}`);
  const table = {
    columns: ["Time (Europe/Brussels)", `Actual (${d.unit})`, label, "10 %", "25 %", "75 %", "90 %"],
    rows: t.map((x, i) => [timeLabel(x), actual[i], point[i], q10[i], q25[i], q75[i], q90[i]]),
  };
  return withTable({
    grid: { left: 60, right: 16, top: 64, bottom: 58 },
    legend: { top: 0, left: 0, data: ["Actual", label, "25–75 %", "10–90 %"] },
    tooltip: {
      trigger: "axis",
      formatter: (params: unknown) => {
        const ps = params as { dataIndex: number }[];
        if (!ps.length) return "";
        const i = ps[0].dataIndex;
        const row = (k: string, v: string) => `<div style="display:flex;gap:14px;justify-content:space-between"><span>${k}</span><span style="font-family:IBM Plex Mono">${v}</span></div>`;
        return (
          `<div style="color:#63676d;margin-bottom:3px">${fmtTime(t[i])} · ${((t[i] - fc.days[0].issueTime) / HOUR) % 24 + 1} h ahead</div>` +
          row("Actual", n(actual[i])) +
          row(label, n(point[i])) +
          row("25–75 %", `${fmt(q25[i], 1)} … ${fmt(q75[i], 1)}`) +
          row("10–90 %", `${fmt(q10[i], 1)} … ${fmt(q90[i], 1)}`)
        );
      },
    },
    xAxis: { type: "time" },
    yAxis: { type: "value", name: d.unit, nameLocation: "end", nameGap: 8, nameTextStyle: { align: "left" }, scale: true },
    dataZoom: [{ type: "inside" }, { type: "slider", height: 16, bottom: 6 }],
    series: [
      { ...band, name: "10–90 % base", stack: "outer", data: xy(q10) },
      { ...band, name: "10–90 %", stack: "outer", data: xy(diff(q90, q10)), areaStyle: { color, opacity: 0.12 }, itemStyle: { color, opacity: 0.12 }, color },
      { ...band, name: "25–75 % base", stack: "inner", data: xy(q25) },
      { ...band, name: "25–75 %", stack: "inner", data: xy(diff(q75, q25)), areaStyle: { color, opacity: 0.22 }, itemStyle: { color, opacity: 0.22 }, color },
      { name: label, type: "line", symbol: "none", color, lineStyle: { width: 1.3 }, data: xy(point) },
      {
        name: "Actual",
        type: "line",
        symbol: "none",
        color: ACTUAL_COLOR,
        lineStyle: { width: 1.2 },
        data: xy(actual),
        markArea: noDataArea(actualGap(d), `actual ${d.target}\nnot received yet`, "insideTop"),
        markLine: {
          symbol: "none",
          silent: true,
          label: { show: false },
          lineStyle: { color: "#e0e0da", type: "solid", width: 1 },
          data: fc.days.map((day) => ({ xAxis: day.issueTime })),
        },
      },
    ],
  }, table);
}

function coverageOption(d: BacktestResponse, mode: "intervals" | "quantiles") {
  const lowest = Math.min(...d.models.map((m) => m.metrics.coverage50 ?? 1)) * 100;
  const lo = mode === "intervals" ? Math.min(40, Math.floor(lowest / 10) * 10) : 0;
  const diag = [[lo, lo], [100, 100]];
  return {
    grid: { left: 52, right: 16, top: 64, bottom: 40 },
    legend: { top: 0, left: 0, data: d.models.map((m) => m.label) },
    tooltip: { trigger: "item", formatter: (p: { seriesName: string; value: [number, number] }) => `${p.seriesName}<br/>nominal ${fmt(p.value[0], 0)} % · observed <b>${fmt(p.value[1], 1)} %</b>` },
    xAxis: {
      type: "value",
      name: mode === "intervals" ? "nominal coverage of central interval (%)" : "quantile level (%)",
      nameLocation: "middle",
      nameGap: 26,
      min: diag[0][0],
      max: 100,
    },
    yAxis: { type: "value", name: mode === "intervals" ? "observed coverage (%)" : "observed share below (%)", nameLocation: "end", nameGap: 8, nameTextStyle: { align: "left" }, min: diag[0][0], max: 100 },
    series: [
      { name: "ideal", type: "line", data: diag, symbol: "none", silent: true, color: "#9a9a92", lineStyle: { type: "dashed", width: 1 }, tooltip: { show: false } },
      ...d.models.map((m) => ({
        name: m.label,
        type: "line",
        color: modelColor(m.name),
        symbol: "circle",
        symbolSize: 5,
        lineStyle: { width: 1.2 },
        data:
          mode === "intervals"
            ? [
                [50, m.metrics.coverage50],
                [80, m.metrics.coverage80],
                [90, m.metrics.coverage90],
              ].map(([x, y]) => [x, y === null ? null : 100 * (y as number)])
            : d.quantiles.map((q, k) => [100 * q, m.metrics.quantileHit[k] === null ? null : 100 * (m.metrics.quantileHit[k] as number)]),
      })),
    ],
  };
}

function horizonOption(d: BacktestResponse) {
  return {
    grid: { left: 56, right: 16, top: 64, bottom: 40 },
    legend: { top: 0, left: 0 },
    tooltip: { trigger: "axis", valueFormatter: (v: number) => `${fmt(v, 1)} ${d.unit}` },
    xAxis: { type: "category", data: Array.from({ length: d.horizon }, (_, h) => String(h + 1)), name: "hours ahead (= UTC hour + 1)", nameLocation: "middle", nameGap: 26 },
    yAxis: { type: "value", name: `MAE, ${d.unit}`, nameLocation: "end", nameGap: 8, nameTextStyle: { align: "left" } },
    series: d.models.map((m) => ({
      name: m.label,
      type: "line",
      color: modelColor(m.name),
      symbol: "none",
      lineStyle: { width: 1.3 },
      data: m.metrics.maeByHorizon,
    })),
  };
}

// ───────────────────────────── view ─────────────────────────────

/** The number in a link, if it is one of the choices. */
const choice = (v: Query[string], choices: number[], other: number) => choices.find((c) => String(c) === v) ?? other;

export function ForecastingView({ query }: { query: Query }) {
  const [target, setTarget] = useState<"price" | "load">(query.target === "load" ? "load" : "price");
  const [zone, setZone] = useState(() => (query.target === "load" ? LOAD_ZONES : OPEN_PRICE_ZONES).find((z) => z.code === query.zone)?.code ?? "BE");
  const [days, setDays] = useState(() => choice(query.days, PERIODS, 60));
  const [trainDays, setTrainDays] = useState(() => choice(query.train, TRAIN_WINDOWS, 28));
  const [weather, setWeather] = useState(query.weather !== "0");
  // Until one is chosen: the model with the smallest error.
  const [model, setModel] = useState<string | null>(typeof query.model === "string" ? query.model : null);
  const [all, setAll] = useState(query.measures === "all");
  const [covMode, setCovMode] = useState<"intervals" | "quantiles">("intervals");

  const range = useMemo(() => period(days), [days]);
  const weatherOn = weather && zone === "BE";
  const url = `/api/forecast/backtest?target=${target}&zone=${encodeURIComponent(zone)}&start=${range.start}&end=${range.end}&train_days=${trainDays}&weather=${weatherOn ? 1 : 0}`;
  const res = useApi<BacktestResponse>(url);
  const d = res.data && !res.data.withheld ? { ...res.data, models: res.data.models.map((m) => ({ ...m, label: MODEL_NAMES[m.name] ?? m.label })) } : null;
  const withheld = res.data?.withheld;
  const zones = target === "price" ? OPEN_PRICE_ZONES.map((z) => ({ code: z.code, name: z.name })) : LOAD_ZONES;
  const best = d?.models.reduce((a, b) => ((b.metrics.mae ?? Infinity) < (a.metrics.mae ?? Infinity) ? b : a));
  const shown = d?.models.find((m) => m.name === model) ?? best;
  const selectedModel = shown?.name ?? "";
  const selectedLabel = shown?.label ?? "";
  useQueryInAddress({
    target: target === "load" ? target : null,
    zone: zone === "BE" ? null : zone,
    days: days === 60 ? null : String(days),
    train: trainDays === 28 ? null : String(trainDays),
    weather: weather ? null : "0",
    measures: all ? "all" : null,
    model,
  });

  const fan = d ? fanOption(d, selectedModel) : null;
  const cov = d ? coverageOption(d, covMode) : null;
  const hor = d ? horizonOption(d) : null;
  const scored = d ? Math.max(...d.models.map((m) => m.metrics.n)) : 0;
  const gap = d && actualGap(d);

  // From the first training day on.
  const pricePath = d ? `/api/v1/prices/day-ahead?zone=${encodeURIComponent(zone)}&start=${isoDay(Date.parse(d.period.start) - d.trainDays * 86_400_000)}&end=${d.period.end}` : "";
  const provenance = d ? [d.provenance.model, ...d.provenance.inputs] : [];
  const foot = d ? <SourceLine provenance={provenance} /> : res.loading ? <span>Sources follow with the result</span> : undefined;
  // The sources are with the first figure; the others rest on the same.
  const same = d ? <><StatusTag status="model" /><span>Sources as in the table above</span></> : undefined;
  const what = target === "price" ? "day-ahead price" : "load";
  const loadingNote = "Running the backtest…";

  const switchTarget = (t: "price" | "load") => {
    setTarget(t);
    if (t === "load" && !LOAD_ZONES.some((z) => z.code === zone)) {
      const country = OPEN_PRICE_ZONES.find((z) => z.code === zone)?.country;
      setZone(LOAD_ZONES.find((z) => OPEN_PRICE_ZONES.find((x) => x.code === z.code)?.country === country)?.code ?? "BE");
    }
  };

  return (
    <>
      <PageHead
        title="Forecasting lab"
        lead="How far off simple forecasts of the day-ahead price or the load would have been, day after day. A benchmark for better methods, not trading advice."
      />
      <div className="toolbar">
        <div className="tool-group">
          <label>Forecast</label>
          <div className="segmented" role="group" aria-label="Forecast target">
            <button aria-pressed={target === "price"} onClick={() => switchTarget("price")}>Price</button>
            <button aria-pressed={target === "load"} onClick={() => switchTarget("load")}>Load</button>
          </div>
        </div>
        <div className="tool-group">
          <label htmlFor="fc-zone">{target === "price" ? "Zone" : "Country"}</label>
          <select id="fc-zone" value={zone} onChange={(e) => setZone(e.target.value)}>
            {zones.map((z) => (
              <option key={z.code} value={z.code}>
                {target === "price" ? `${z.code} · ${z.name}` : z.name}
              </option>
            ))}
          </select>
        </div>
        <div className="sep" />
        <div className="tool-group">
          <label>Tested on</label>
          <div className="segmented" role="group" aria-label="Evaluation period">
            {PERIODS.map((p) => (
              <button key={p} aria-pressed={days === p} onClick={() => setDays(p)}>{p} d</button>
            ))}
          </div>
        </div>
        <div className="tool-group">
          <label>Trained on</label>
          <div className="segmented" role="group" aria-label="Training window">
            {TRAIN_WINDOWS.map((w) => (
              <button key={w} aria-pressed={trainDays === w} onClick={() => setTrainDays(w)}>{w} d</button>
            ))}
          </div>
        </div>
        {/* Weather is there for Belgium alone. */}
        {zone === "BE" && (
          <div className="tool-group">
            <label htmlFor="fc-weather" style={{ display: "inline-flex", gap: 6, alignItems: "center", cursor: "pointer" }}>
              <input id="fc-weather" type="checkbox" checked={weather} onChange={(e) => setWeather(e.target.checked)} />
              Weather inputs
            </label>
          </div>
        )}
      </div>
      <div className="content">
        <Announce>{d && !res.loading ? `Backtest of ${what} ${d.zone} ready, ${d.period.days} days.` : ""}</Announce>
        {withheld && <WithheldNotice w={withheld} />}
        {res.error && <div className="notice bad" role="alert">The forecasts could not be tested: {res.error}</div>}
        {d?.warnings.map((w, i) => (
          <div key={i} className="notice warn">{w}</div>
        ))}

        <Figure
          title={`Which forecast came closest: ${what} ${d?.zone ?? zone}`}
          sub={d ? `${d.period.start} to ${d.period.end}, a forecast of 24 hours every day, made from the ${d.trainDays} days before` : res.loading ? `the last ${days} days, a forecast of 24 hours every day, made from the ${trainDays} days before` : undefined}
          loading={res.loading}
          actions={<><div className="segmented" role="group" aria-label="Measures"><button aria-pressed={!all} onClick={() => setAll(false)}>In short</button><button aria-pressed={all} onClick={() => setAll(true)}>All measures</button></div><button disabled={!d} onClick={() => d && download(`openflux-backtest-${d.target}-${d.zone}-${d.period.start}-${d.period.end}.json`, res.data!)}>Export JSON</button></>}
          foot={foot}
        >
          {d ? (
            <>
              {scored < 0.99 * d.period.days * d.horizon && (
                <div className="notice">
                  {scored.toLocaleString("en-GB")} of the {(d.period.days * d.horizon).toLocaleString("en-GB")} hours are scored. For the others the {what}, or what the forecasts need, is missing
                  {gap ? `: the source has given no ${what} after ${fmtTime(gap.start)}` : ""}. Nothing is estimated in its place.
                </div>
              )}
              {best && <Result best={best} unit={d.unit} />}
              <MetricsTable models={d.models} unit={d.unit} all={all} selected={selectedModel} onSelect={setModel} />
              <div style={{ fontSize: 11, color: "var(--text-3)", marginTop: 6 }}>
                {all
                  ? "MAE: mean absolute error. Skill: how much smaller the error is than that of “same as the day before”. Cov.: share of the hours inside a band. Best value per column in green (coverage: closest to nominal; bias: closest to zero). "
                  : `Errors in ${d.unit}, also compared with the error of “same as the day before”. Every forecast comes with a band that should contain 80 % of the hours. Best value per column in green. `}
                Choose a row to see that forecast below.
              </div>
            </>
          ) : (
            <Placeholder height={res.loading ? 290 : undefined}>{res.loading ? loadingNote : withheld ? "Input data withheld" : "No result"}</Placeholder>
          )}
        </Figure>

        <Figure
          title={selectedLabel ? `Forecast and what happened: ${selectedLabel.toLowerCase()}` : "Forecast and what happened"}
          sub={d ? `last ${d.forecasts[0]?.days.length ?? 0} days · bands: half, and 80 %, of the hours should fall inside · ${TZ_NOTE}` : res.loading ? "bands: half, and 80 %, of the hours should fall inside" : undefined}
          loading={res.loading}
          actions={
            (d || res.loading) && (
              <select aria-label="Model shown" value={selectedModel} disabled={!d} onChange={(e) => setModel(e.target.value)}>
                {!d && <option value="">Loading the models…</option>}
                {d?.models.map((m) => (
                  <option key={m.name} value={m.name}>{m.label}</option>
                ))}
              </select>
            )
          }
          foot={same}
        >
          {fan ? (
            <Chart option={fan} height={340} credit={provenance} ariaLabel={`Actual ${what} and ${selectedLabel} forecast with 25–75 % and 10–90 % quantile bands`} />
          ) : (
            <Placeholder height={res.loading ? 340 : undefined}>{res.loading ? loadingNote : "No forecasts"}</Placeholder>
          )}
        </Figure>

        <div className="grid cols-2">
          <Figure
            title="How reliable the bands are"
            sub={covMode === "intervals" ? "how often the actual value was inside each band; on the dashed line is ideal" : "how often the actual value was below each quantile; on the dashed line is ideal"}
            loading={res.loading}
            actions={
              <div className="segmented" role="group" aria-label="Calibration view">
                <button aria-pressed={covMode === "intervals"} onClick={() => setCovMode("intervals")}>Intervals</button>
                <button aria-pressed={covMode === "quantiles"} onClick={() => setCovMode("quantiles")}>Quantiles</button>
              </div>
            }
            foot={same}
          >
            {cov ? <Chart option={cov} height={300} credit={provenance} ariaLabel="Reliability diagram: nominal versus observed coverage per model" /> : <Placeholder height={res.loading ? 300 : undefined}>{res.loading ? loadingNote : "No data"}</Placeholder>}
          </Figure>
          <Figure title="Error by hour ahead" sub="mean absolute error" loading={res.loading} foot={same}>
            {hor ? <Chart option={hor} height={300} credit={provenance} ariaLabel="Mean absolute error by forecast horizon per model" /> : <Placeholder height={res.loading ? 300 : undefined}>{res.loading ? loadingNote : "No data"}</Placeholder>}
          </Figure>
        </div>

        {target === "price" && d && (
          <UseData
            provenance={provenance}
            path="/engineer/forecasting"
            guide={{ href: "/learn/guides/price-forecast-python", label: "a price forecast that beats the naive one, tested without look-ahead" }}
            links={[{ label: `Prices of ${zone} in this period, with the training days before it`, path: pricePath }]}
            python={(url) => `import pandas as pd

${READ_CSV}

price = read("${url(pricePath)}")["${zone}"].resample("1h").mean()

issued = price["${d.period.start}":"${d.period.end}"]
naive = price.shift(24).reindex(issued.index)      # the forecast to beat
print("MAE of naive 24 h:", (issued - naive).abs().mean().round(1), "EUR/MWh")`}
          />
        )}
        <details className="method">
          <summary>
            <h2>Method and assumptions</h2>
            <span>how the forecasts are made and scored, and why the ones with weather look too good</span>
          </summary>
          <div className="prose in-columns">
          <p>
            <strong>These are baselines for benchmarking, not trading advice.</strong> They are deliberately simple, transparent models that any serious
            forecasting method should beat. Results describe past performance over the selected period only.
          </p>
          <p>
            <strong>Backtest.</strong> Rolling origin: one forecast per day, issued at 00:00 UTC for the next 24 hourly steps. At each issue time the target
            values from that moment onwards are hidden from the models, and lagged features use lags of 24 h or more only, so there is no look-ahead.
            Each model is refitted daily on the preceding {trainDays} days. This is a 1–24 h ahead benchmark; it does not mimic the day-ahead auction,
            where bids are due at 12:00 CET on the day before delivery.
          </p>
          <p>
            <strong>Models.</strong> <em>Same as the day before</em> (naive 24 h): the value at the same hour yesterday (the reference for skill scores). <em>Same as a week before</em> (naive 168 h): same hour
            last week. <em>Mean of that hour of the week</em> (profile mean): mean by local hour of week over the training window. <em>Regression</em>: ridge regression on standardised features
            (values at t−24, t−48 and t−168 h, hour-of-day and day-of-week dummies), solved by the normal equations with a Cholesky factorisation.
            <em> Regression with weather</em> (Belgium only) adds same-hour temperature, wind speed at 100 m and shortwave radiation for Brussels.
          </p>
          <p>
            <strong>Weather inputs are optimistic.</strong> They are Open-Meteo model analyses and short-range forecasts, used as perfect-foresight
            stand-ins for weather forecasts that would have been available at issue time. A single point (Brussels) stands in for the whole country.
          </p>
          <p>
            <strong>Quantiles.</strong> Each model&apos;s quantiles are its point forecast plus empirical quantiles of its residuals over the training window.
            This simple calibration method assumes errors are distributed the same way for every hour and horizon; regression residuals are
            in-sample and understate uncertainty somewhat. The calibration chart shows how well that holds.
          </p>
          <p>
            <strong>Metrics.</strong> MAE and RMSE of the point forecast; bias (forecast − actual); pinball loss averaged over the quantile levels{" "}
            {d ? d.quantiles.map((q) => q.toFixed(2)).join(", ") : "0.05 … 0.95"}; observed coverage of the 80 % (10–90 %) and 90 % (5–95 %) intervals; skill
            = 1 − score / score of naive-24h on the hours both models forecast. Because issue time is 00:00 UTC, hours ahead coincide with UTC hour of day.
          </p>
          {d && (
            <>
              <details>
                <summary>Assumptions as they are in the exported file</summary>
                <ul>
                  {d.assumptions.map((a, i) => (
                    <li key={i}>{a}</li>
                  ))}
                </ul>
              </details>
              <p>
                <strong>Licence.</strong> Forecasts are derived data and inherit the most restrictive licence of their inputs: {d.provenance.model.license.text}. Attribution:{" "}
                {d.provenance.model.license.attribution}.
              </p>
            </>
          )}
          </div>
        </details>
      </div>
    </>
  );
}
