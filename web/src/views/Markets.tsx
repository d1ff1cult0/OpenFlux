"use client";

import { useMemo, useState } from "react";
import { Chart, withTable } from "@/components/Chart";
import { DataTable, fmt } from "@/components/DataTable";
import { Figure, OutdatedNotice, Placeholder, QualityLine, SourceLine, WithheldNotice } from "@/components/Figure";
import { RangeControl, rangeForLink, rangeFromLink, type DayRange, type Query } from "@/components/RangeControl";
import { PageHead } from "@/components/Shell";
import { download } from "@/engine/client";
import { useApi } from "@/components/useApi";
import { UseData } from "@/components/UseData";
import { READ_CSV } from "@/platform/examples";
import { useQueryInAddress } from "@/components/useQuery";
import { timeTooltip } from "@/components/series";
import { OPEN_PRICE_ZONES } from "@/platform/catalog";
import { dailyAggregates, dayHourMatrix, durationCurve, negativePrices, summarize, volatility } from "@/platform/analytics";
import { priceColors } from "@/platform/priceColors";
import { resample } from "@/platform/quality";
import { DAY, deliveryDayStart, MINUTE, parseDay } from "@/platform/time";
import { isWithheld, type Frame, type FrameOrWithheld } from "@/platform/types";

const ZONE_COLORS = ["#0d5ea6", "#d9853b", "#2d7a4a", "#7a5195", "#b3261e", "#3b8ea5", "#8a6d1f", "#5b5f66"];
const TZ = "Europe/Brussels";

type Res = "native" | "60" | "1440";

function toResolution(f: Frame, minutes: number): Frame {
  if (f.resolutionMinutes >= minutes) return f;
  const s = f.series[0];
  if (minutes === 1440) {
    // Days in Brussels, of which two a year do not have 24 hours. A day with missing prices has no mean.
    const days = dailyAggregates(f.timestamps, s.values, TZ).map((d) => {
      const day = parseDay(d.day);
      const start = deliveryDayStart(day);
      return { start, mean: d.n * f.resolutionMinutes * MINUTE === deliveryDayStart(day + DAY) - start ? d.mean : null };
    });
    return { ...f, timestamps: days.map((d) => d.start), resolutionMinutes: minutes, series: [{ ...s, values: days.map((d) => d.mean) }] };
  }
  const r = resample(f.timestamps, s.values, f.resolutionMinutes, minutes);
  return { ...f, timestamps: r.timestamps, resolutionMinutes: minutes, series: [{ ...s, values: r.values }] };
}

function csv(frames: [string, Frame][]): string {
  const times = [...new Set(frames.flatMap(([, f]) => f.timestamps))].sort((a, b) => a - b);
  const idx = frames.map(([, f]) => new Map(f.timestamps.map((t, i) => [t, f.series[0].values[i]])));
  const head = ["timestamp_utc", ...frames.map(([z]) => `${z}_eur_per_mwh`)].join(",");
  const attribution = [...new Set(frames.flatMap(([, f]) => f.provenance.map((p) => p.license.attribution)))].join("; ");
  const lines = times.map((t) => [new Date(t).toISOString(), ...idx.map((m) => m.get(t) ?? "")].join(","));
  return `# Source: ${attribution}. Licence: CC BY 4.0. Exported from OpenFlux.\n${head}\n${lines.join("\n")}\n`;
}

const DEFAULT_ZONES = ["BE", "NL", "FR", "DE-LU"];

export function MarketsView({ query }: { query: Query }) {
  const [zones, setZones] = useState<string[]>(() => {
    const asked = typeof query.zones === "string" ? [...new Set(query.zones.split(","))].filter((c) => OPEN_PRICE_ZONES.some((z) => z.code === c)).slice(0, 8) : [];
    return asked.length ? asked : DEFAULT_ZONES;
  });
  const [range, setRange] = useState<DayRange>(() => rangeFromLink(query, 30, 400));
  const [res, setRes] = useState<Res>(query.resolution === "native" ? "native" : query.resolution === "daily" ? "1440" : "60");
  const [focus, setFocus] = useState(zones[0]);
  useQueryInAddress({
    zones: zones.join() === DEFAULT_ZONES.join() ? null : zones.join(),
    resolution: res === "60" ? null : res === "1440" ? "daily" : "native",
    ...rangeForLink(range, 30),
  });
  const url = zones.length ? `/api/data/prices?zones=${zones.join(",")}&start=${range.start}&end=${range.end}` : null;
  const data = useApi<{ frames: Record<string, FrameOrWithheld>; errors: Record<string, string> }>(url);

  const frames = useMemo(() => {
    const out: [string, Frame][] = [];
    for (const z of zones) {
      const f = data.data?.frames[z];
      if (f && !isWithheld(f)) out.push([z, f]);
    }
    return out;
  }, [data.data, zones]);
  const withheld = zones.map((z) => data.data?.frames[z]).filter((f): f is Exclude<FrameOrWithheld, Frame> => !!f && isWithheld(f));
  const shown = useMemo(() => frames.map(([z, f]) => [z, res === "native" ? f : toResolution(f, Number(res))] as [string, Frame]), [frames, res]);
  const focusFrame = frames.find(([z]) => z === focus)?.[1] ?? frames[0]?.[1];
  const focusZone = frames.find(([z]) => z === focus)?.[0] ?? frames[0]?.[0];
  const color = (z: string) => ZONE_COLORS[zones.indexOf(z) % ZONE_COLORS.length];

  const priceOption = useMemo(
    () => ({
      grid: { left: 56, right: 16, top: 46, bottom: 58 },
      legend: { top: 0, left: 0 },
      tooltip: { trigger: "axis", formatter: timeTooltip("EUR/MWh", 2) },
      xAxis: { type: "time" },
      yAxis: { type: "value", name: "EUR/MWh", nameLocation: "end", nameGap: 8, nameTextStyle: { align: "left" } },
      dataZoom: [{ type: "inside" }, { type: "slider", height: 16, bottom: 6 }],
      series: shown.map(([z, f]) => ({
        name: z,
        type: "line",
        step: res === "1440" ? undefined : "start",
        color: color(z),
        lineStyle: { width: 1.2 },
        data: f.timestamps.map((t, i) => [t, f.series[0].values[i]]),
        markLine: z === shown[0][0] ? { symbol: "none", silent: true, label: { show: false }, lineStyle: { color: "#9a9a92" }, data: [{ yAxis: 0 }] } : undefined,
      })),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [shown, res],
  );

  const durationOption = useMemo(
    () => withTable({
      grid: { left: 56, right: 16, top: 46, bottom: 40 },
      legend: { top: 0, left: 0 },
      tooltip: { trigger: "axis", valueFormatter: (v: number) => `${fmt(v, 1)} EUR/MWh` },
      xAxis: { type: "value", name: "share of time (%)", nameLocation: "middle", nameGap: 26, min: 0, max: 100 },
      yAxis: { type: "value", name: "EUR/MWh", nameLocation: "end", nameGap: 8, nameTextStyle: { align: "left" } },
      series: frames.map(([z, f]) => ({ name: z, type: "line", color: color(z), data: durationCurve(f.series[0].values) })),
    }, durationTable(frames.map(([z, f]) => [z, f.series[0].values]))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [frames],
  );

  const heat = useMemo(() => (focusFrame ? dayHourMatrix(focusFrame.timestamps, focusFrame.series[0].values, TZ) : null), [focusFrame]);
  const heatOption = useMemo(() => {
    if (!heat) return null;
    const vals = heat.cells.map((c) => c[2]);
    const lo = Math.min(...vals);
    // One hour of scarcity would leave all others in the same light colour, so the darkest one starts at the price that 1 % exceeds.
    const sorted = vals.toSorted((a, b) => a - b);
    const highest = sorted[sorted.length - 1];
    const usual = Math.ceil(sorted[Math.floor(0.99 * (sorted.length - 1))] / 10) * 10;
    const hi = highest > 1.2 * usual && usual > 0 ? usual : highest;
    return {
      grid: { left: 78, right: 70, top: 10, bottom: 30 },
      tooltip: { formatter: (p: { value: [number, number, number] }) => `${heat.days[p.value[1]]} ${String(p.value[0]).padStart(2, "0")}:00<br/><b>${fmt(p.value[2], 1)} EUR/MWh</b>` },
      xAxis: { type: "category", data: Array.from({ length: 24 }, (_, h) => String(h).padStart(2, "0")), splitArea: { show: false }, name: "hour (Brussels)", nameLocation: "middle", nameGap: 22 },
      yAxis: { type: "category", data: heat.days, inverse: true, axisLabel: { fontSize: 10 } },
      visualMap: {
        min: Math.min(0, lo),
        max: hi,
        right: 0,
        top: "middle",
        itemHeight: 160,
        itemWidth: 10,
        calculable: true,
        formatter: (v: number) => `${v >= hi && highest > hi ? "≥ " : ""}${fmt(v, 0)}`,
        textStyle: { fontSize: 10, fontFamily: "IBM Plex Mono" },
        inRange: { color: priceColors(Math.min(0, lo), hi) },
      },
      series: [{ type: "heatmap", data: heat.cells, progressive: 0, itemStyle: { borderColor: "#fff", borderWidth: 0.5 } }],
    };
  }, [heat]);

  const dailyOption = useMemo(() => {
    if (!focusFrame) return null;
    const d = dailyAggregates(focusFrame.timestamps, focusFrame.series[0].values, TZ);
    const table = { columns: ["Day", "Mean (EUR/MWh)", "Min", "Max"], rows: d.map((x) => [x.day, x.mean, x.min, x.max]) };
    return withTable({
      grid: { left: 56, right: 16, top: 46, bottom: 30 },
      tooltip: { trigger: "axis", valueFormatter: (v: number) => `${fmt(v, 1)} EUR/MWh` },
      legend: { top: 0, left: 0, data: ["daily mean", "daily range"] },
      xAxis: { type: "category", data: d.map((x) => x.day.slice(5)) },
      yAxis: { type: "value", name: "EUR/MWh", nameLocation: "end", nameGap: 8, nameTextStyle: { align: "left" } },
      series: [
        { name: "min", type: "line", stack: "band", data: d.map((x) => x.min), lineStyle: { opacity: 0 }, symbol: "none", tooltip: { show: true } },
        { name: "daily range", type: "line", stack: "band", color: "#b9d0e4", data: d.map((x) => x.max - x.min), lineStyle: { opacity: 0 }, areaStyle: { color: "rgba(13,94,166,0.14)" }, symbol: "none", tooltip: { show: false } },
        { name: "daily mean", type: "line", data: d.map((x) => x.mean), color: "#0d5ea6", symbol: "none" },
      ],
    }, table);
  }, [focusFrame]);

  const stats = frames.map(([z, f]) => {
    const v = f.series[0].values;
    const s = summarize(v);
    const neg = negativePrices(v, f.resolutionMinutes);
    const vol = volatility(f.timestamps, v, TZ);
    return { zone: z, res: f.resolutionMinutes, s, neg, vol };
  });

  const provenance = frames.flatMap(([, f]) => f.provenance);

  return (
    <>
      <PageHead title="Market explorer" lead="Day-ahead prices for bidding zones whose data is openly licensed. Compare zones, study price formation by hour, negative prices and volatility, and export what you see as CSV with attribution." />
      <div className="toolbar">
        <div className="tool-group" style={{ flexWrap: "wrap" }}>
          <label>Zones</label>
          <div className="chips" role="group" aria-label="Bidding zones">
            {OPEN_PRICE_ZONES.map((z) => {
              const on = zones.includes(z.code);
              return (
                <button
                  key={z.code}
                  className="chip"
                  aria-pressed={on}
                  title={z.name}
                  onClick={() => setZones((zs) => (on ? zs.filter((x) => x !== z.code) : zs.length >= 8 ? zs : [...zs, z.code]))}
                >
                  {on && <span className="swatch" style={{ background: color(z.code) }} />}
                  {z.code}
                </button>
              );
            })}
          </div>
        </div>
      </div>
      <div className="toolbar">
        <RangeControl value={range} onChange={setRange} maxDays={400} />
        <div className="sep" />
        <div className="tool-group">
          <label>Resolution</label>
          <div className="segmented" role="group" aria-label="Resolution">
            <button aria-pressed={res === "native"} onClick={() => setRes("native")}>Native</button>
            <button aria-pressed={res === "60"} onClick={() => setRes("60")}>Hourly</button>
            <button aria-pressed={res === "1440"} onClick={() => setRes("1440")}>Daily</button>
          </div>
        </div>
        <div className="tool-group" style={{ marginLeft: "auto" }}>
          <button disabled={!frames.length} onClick={() => download(`openflux-prices-${range.start}-${range.end}.csv`, csv(shown), "text/csv")}>Export CSV</button>
        </div>
      </div>
      <div className="content">
        <OutdatedNotice provenance={provenance} end={range.end} />
        {withheld.map((w, i) => <WithheldNotice key={i} w={w} />)}
        {Object.entries(data.data?.errors ?? {}).map(([z, e]) => (
          <div key={z} className="notice bad">{z}: {e}</div>
        ))}
        {data.error && <div className="notice bad">{data.error}</div>}
        <Figure
          title="Day-ahead prices"
          sub={res === "native" ? "native market time unit (15 min since 1 Oct 2025)" : res === "60" ? "hourly means" : "daily means"}
          loading={data.loading}
          foot={frames.length ? <><SourceLine provenance={provenance.slice(0, 1)} />{frames.map(([z, f]) => <span key={z}>{z}: <QualityLine frame={f} /></span>)}</> : undefined}
        >
          {frames.length ? <Chart option={priceOption} height={360} ariaLabel="Day-ahead price time series by bidding zone" credit={provenance} /> : <Placeholder>{data.loading ? "Loading prices…" : "Select at least one zone"}</Placeholder>}
        </Figure>
        <Figure title="Statistics" sub={`${range.start} to ${range.end}; Brussels local days`} loading={data.loading}>
          <DataTable
            rows={stats}
            rowKey={(r) => r.zone}
            initialSort={{ key: "mean", dir: "desc" }}
            onRowClick={(r) => setFocus(r.zone)}
            selectedKey={focusZone ?? null}
            columns={[
              { key: "zone", label: "Zone", value: (r) => r.zone, format: (v) => <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}><span style={{ width: 9, height: 9, background: color(v as string) }} />{v}<span style={{ color: "var(--ink-3)" }}>{OPEN_PRICE_ZONES.find((z) => z.code === v)?.name}</span></span> },
              { key: "mean", label: "Mean", align: "r", value: (r) => r.s.mean, format: (v) => fmt(v as number, 1) },
              { key: "p05", label: "P5", align: "r", value: (r) => r.s.p05, format: (v) => fmt(v as number, 1) },
              { key: "p50", label: "Median", align: "r", value: (r) => r.s.p50, format: (v) => fmt(v as number, 1) },
              { key: "p95", label: "P95", align: "r", value: (r) => r.s.p95, format: (v) => fmt(v as number, 1) },
              { key: "min", label: "Min", align: "r", value: (r) => r.s.min, format: (v) => fmt(v as number, 1), className: (r) => (r.s.min < 0 ? "bad" : undefined) },
              { key: "max", label: "Max", align: "r", value: (r) => r.s.max, format: (v) => fmt(v as number, 1) },
              { key: "negh", label: "Hours below 0", align: "r", value: (r) => r.neg.hours, format: (v) => fmt(v as number, 1) },
              { key: "negrun", label: "Longest run below 0 (h)", align: "r", value: (r) => r.neg.longestRunHours, format: (v) => fmt(v as number, 2) },
              { key: "spread", label: "Mean daily spread", align: "r", value: (r) => r.vol.meanDailySpread, format: (v) => fmt(v as number, 1) },
              { key: "sd", label: "Std. dev. of changes", align: "r", value: (r) => r.vol.stdOfChanges, format: (v) => fmt(v as number, 1) },
              { key: "res", label: "Step (min)", align: "r", value: (r) => r.res },
            ]}
          />
          <div style={{ fontSize: 11, color: "var(--text-3)", marginTop: 6 }}>All prices in EUR/MWh. Click a row to focus the charts below on that zone.</div>
        </Figure>
        <div className="grid cols-2">
          <Figure title="Price duration curve" sub="share of time the price exceeds a level" loading={data.loading}>
            {frames.length ? <Chart option={durationOption} height={300} ariaLabel="Price duration curves" credit={provenance} /> : <Placeholder>{data.loading ? "Loading prices…" : "No data"}</Placeholder>}
          </Figure>
          <Figure title={`${focusZone ?? focus}: daily mean and range`} loading={data.loading}>
            {dailyOption ? <Chart option={dailyOption} height={300} ariaLabel="Daily mean price with min–max band" credit={provenance} /> : <Placeholder>{data.loading ? "Loading prices…" : "No data"}</Placeholder>}
          </Figure>
        </div>
        <Figure title={`${focusZone ?? focus}: price by day and hour`} sub="hourly means, Brussels time" loading={data.loading}>
          {heatOption ? <Chart option={heatOption} height={Math.max(260, (heat?.days.length ?? 10) * 13 + 50)} ariaLabel="Heatmap of price by day and hour" credit={provenance} /> : <Placeholder>{data.loading ? "Loading prices…" : "No data"}</Placeholder>}
        </Figure>
        {zones.length > 0 && (
          <UseData
            links={zones.map((z) => ({ label: z, path: `/api/v1/prices/day-ahead?zone=${z}&start=${range.start}&end=${range.end}` }))}
            python={(url) => `import pandas as pd

${READ_CSV}

url = "${url(`/api/v1/prices/day-ahead?zone={}&start=${range.start}&end=${range.end}`)}"
prices = pd.concat([read(url.format(zone)) for zone in ${JSON.stringify(zones).replaceAll(",", ", ")}], axis=1)  # EUR/MWh
prices.resample("1h").mean().plot()`}
          />
        )}
      </div>
    </>
  );
}

/** Price level per zone that is exceeded during 0, 5, ..., 100 % of the time: the duration curves as a table. */
function durationTable(zones: [string, (number | null)[]][]) {
  const sorted = zones.map(([, v]) => v.filter((x): x is number => x !== null && Number.isFinite(x)).sort((a, b) => b - a));
  const shares = Array.from({ length: 21 }, (_, i) => i * 5);
  return {
    columns: ["Share of time (%)", ...zones.map(([z]) => `${z} (EUR/MWh)`)],
    rows: shares.map((p) => [p, ...sorted.map((v) => (v.length ? v[Math.min(v.length - 1, Math.floor((p / 100) * v.length))] : null))]),
  };
}
