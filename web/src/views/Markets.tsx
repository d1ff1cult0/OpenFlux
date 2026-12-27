"use client";

import { useMemo, useState } from "react";
import { Announce } from "@/components/Announce";
import { Chart, withTable } from "@/components/Chart";
import "@/components/chartsSoon";
import { DataTable, fmt } from "@/components/DataTable";
import { Figure, OutdatedNotice, Placeholder, QualityLine, SourceLine, WithheldNotice } from "@/components/Figure";
import { pricesOfTomorrow, RangeControl, rangeForLink, rangeFromLink, type DayRange, type Query } from "@/components/RangeControl";
import { PageHead } from "@/components/Shell";
import { download } from "@/engine/client";
import { useApi } from "@/components/useApi";
import { UseData } from "@/components/UseData";
import { READ_CSV } from "@/platform/examples";
import { useQueryInAddress } from "@/components/useQuery";
import { TZ_NOTE, timeTooltip } from "@/components/series";
import { OPEN_PRICE_ZONES } from "@/platform/catalog";
import { dailyAggregates, dayHourMatrix, durationCurve, negativePrices, summarize, volatility } from "@/platform/analytics";
import { priceColors } from "@/platform/priceColors";
import { resample } from "@/platform/quality";
import { DAY, deliveryDayStart, MINUTE, parseDay } from "@/platform/time";
import { isWithheld, type Frame, type FrameOrWithheld } from "@/platform/types";

const ZONE_COLORS = ["#0d5ea6", "#d9853b", "#2d7a4a", "#7a5195", "#b3261e", "#3b8ea5", "#8a6d1f", "#5b5f66"];
const TZ = "Europe/Brussels";
const HOURS = Array.from({ length: 24 }, (_, h) => `${String(h).padStart(2, "0")}:00`);
const HEAT_HEIGHT = 400;
/** "Sat 26 Dec" */
const dayLabel = (day: string) => new Date(parseDay(day)).toLocaleDateString("en-GB", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" }).replace(",", "");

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

/** In the afternoon the shortest one is today and tomorrow. */
const PERIODS = [
  { label: "2 d", days: 2 },
  { label: "7 d", days: 7 },
  { label: "30 d", days: 30 },
  { label: "90 d", days: 90 },
  { label: "1 y", days: 365 },
];
const DEFAULT_ZONES = ["BE", "NL", "FR", "DE-LU"];

export function MarketsView({ query }: { query: Query }) {
  const [zones, setZones] = useState<string[]>(() => {
    const asked = typeof query.zones === "string" ? [...new Set(query.zones.toUpperCase().split(","))].filter((c) => OPEN_PRICE_ZONES.some((z) => z.code === c)).slice(0, 8) : [];
    return asked.length ? asked : DEFAULT_ZONES;
  });
  const [now] = useState(() => Date.now());
  const tomorrow = pricesOfTomorrow(now);
  const [range, setRange] = useState<DayRange>(() => rangeFromLink(query, 30, 400, tomorrow));
  const [res, setRes] = useState<Res>(query.resolution === "native" ? "native" : query.resolution === "daily" ? "1440" : "60");
  const [focus, setFocus] = useState(zones[0]);
  useQueryInAddress({
    zones: zones.join() === DEFAULT_ZONES.join() ? null : zones.join(),
    resolution: res === "60" ? null : res === "1440" ? "daily" : "native",
    ...rangeForLink(range, 30, tomorrow),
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
      grid: { left: 56, right: 16, top: shown.length > 5 ? 64 : 46, bottom: 58 },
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
        markLine: z === shown[0][0] ? { symbol: "none", silent: true, label: { show: false }, lineStyle: { color: "#9a9a92" }, data: [{ yAxis: 0 }, ...(f.timestamps[0] <= now && now < f.timestamps[f.timestamps.length - 1] ? [{ xAxis: now, label: { show: true, formatter: "now", color: "#5b5f66", fontSize: 11 } }] : [])] } : undefined,
      })),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [shown, res, now],
  );

  const durationOption = useMemo(
    () => withTable({
      grid: { left: 56, right: 16, top: frames.length > 5 ? 64 : 46, bottom: 40 },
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
    // As a table, with a row per day.
    const rows = heat.days.map((day) => [day, ...HOURS.map(() => null)] as (string | number | null)[]);
    for (const [h, d, v] of heat.cells) rows[d][h + 1] = v;
    return withTable({
      animation: false,
      grid: { left: 44, right: 8, top: 10, bottom: 66 },
      tooltip: { formatter: (p: { value: [number, number, number] }) => `${dayLabel(heat.days[p.value[0]])}, ${HOURS[p.value[1]]}<br/><b>${fmt(p.value[2], 1)} EUR/MWh</b>` },
      // A column per day: as high for a year as for a week.
      xAxis: { type: "category", data: heat.days.map((d) => (heat.days.length > 100 ? dayLabel(d).slice(4) : dayLabel(d))) },
      yAxis: { type: "category", data: HOURS, inverse: true, axisLabel: { fontSize: 10, interval: 2 } },
      visualMap: {
        min: Math.min(0, lo),
        max: hi,
        orient: "horizontal",
        left: "center",
        bottom: 0,
        itemHeight: 160,
        itemWidth: 10,
        text: [`${highest > hi ? "≥ " : ""}${fmt(hi, 0)}`, `${fmt(Math.min(0, lo), 0)} EUR/MWh`],
        textStyle: { fontSize: 10, fontFamily: "IBM Plex Mono" },
        inRange: { color: priceColors(Math.min(0, lo), hi) },
      },
      series: [{ type: "heatmap", data: heat.cells.map(([h, d, v]) => [d, h, v]), progressive: 0, itemStyle: { borderColor: "#fff", borderWidth: heat.days.length > 100 ? 0 : 0.5 } }],
    }, { columns: ["Day", ...HOURS], rows });
  }, [heat]);

  const dailyOption = useMemo(() => {
    if (!focusFrame) return null;
    const d = dailyAggregates(focusFrame.timestamps, focusFrame.series[0].values, TZ);
    const table = { columns: ["Day", "Mean (EUR/MWh)", "Lowest", "Highest"], rows: d.map((x) => [x.day, x.mean, x.min, x.max]) };
    // Stacked whatever the sign: by default a range on top of a lowest price below zero would be drawn from zero.
    const band = { type: "line", stack: "band", stackStrategy: "all", lineStyle: { opacity: 0 }, symbol: "none" };
    return withTable({
      grid: { left: 56, right: 16, top: 46, bottom: 30 },
      tooltip: {
        trigger: "axis",
        formatter: (ps: { dataIndex: number }[]) => {
          const x = d[ps[0]?.dataIndex];
          return x ? `${dayLabel(x.day)}<br/>mean <b>${fmt(x.mean, 1)} EUR/MWh</b><br/>from ${fmt(x.min, 1)} to ${fmt(x.max, 1)}` : "";
        },
      },
      legend: { top: 0, left: 0, data: ["mean", "lowest to highest"] },
      xAxis: { type: "category", data: d.map((x) => dayLabel(x.day)) },
      yAxis: { type: "value", name: "EUR/MWh", nameLocation: "end", nameGap: 8, nameTextStyle: { align: "left" } },
      series: [
        { ...band, name: "lowest", data: d.map((x) => x.min) },
        { ...band, name: "lowest to highest", color: "#b9d0e4", data: d.map((x) => x.max - x.min), areaStyle: { color: "rgba(13,94,166,0.14)" } },
        { name: "mean", type: "line", data: d.map((x) => x.mean), color: "#0d5ea6", symbol: "none" },
      ],
    }, table);
  }, [focusFrame]);

  const stats = frames.map(([z, f]) => {
    const v = f.series[0].values;
    const s = summarize(v);
    const neg = negativePrices(v, f.resolutionMinutes);
    const vol = volatility(f.timestamps, v, TZ);
    return { zone: z, s, neg, vol };
  });

  const provenance = frames.flatMap(([, f]) => f.provenance);

  return (
    <>
      <PageHead title="Market explorer" lead={"Compare the day-ahead prices of up to eight price zones, with those of tomorrow from about 1\u00a0pm: over time, by hour of the day, and how often they are below zero."} />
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
        <RangeControl value={range} onChange={setRange} maxDays={400} presets={PERIODS} includeTomorrow={tomorrow} />
        <div className="sep" />
        <div className="tool-group">
          <label>Resolution</label>
          <div className="segmented" role="group" aria-label="Resolution">
            <button aria-pressed={res === "native"} onClick={() => setRes("native")}>As traded</button>
            <button aria-pressed={res === "60"} onClick={() => setRes("60")}>Hourly</button>
            <button aria-pressed={res === "1440"} onClick={() => setRes("1440")}>Daily</button>
          </div>
        </div>
        <div className="tool-group" style={{ marginLeft: "auto" }}>
          <button disabled={!frames.length} onClick={() => download(`openflux-prices-${range.start}-${range.end}.csv`, csv(shown), "text/csv")}>Export CSV</button>
        </div>
      </div>
      <div className="content">
        <Announce>{data.loading ? "" : `Prices of ${frames.map(([z]) => z).join(", ") || "no zone"}, ${range.start} to ${range.end}.`}</Announce>
        <OutdatedNotice provenance={provenance} end={range.end} />
        {withheld.map((w, i) => <WithheldNotice key={i} w={w} />)}
        {Object.entries(data.data?.errors ?? {}).map(([z, e]) => (
          <div key={z} className="notice bad">The prices of {z} could not be loaded: {e}</div>
        ))}
        {data.error && <div className="notice bad" role="alert">The prices could not be loaded: {data.error}</div>}
        <Figure
          title="Day-ahead prices"
          sub={res === "native" ? "as traded: per quarter-hour since 1 October 2025" : res === "60" ? "hourly means" : "daily means"}
          loading={data.loading}
          foot={frames.length ? <><SourceLine provenance={provenance.slice(0, 1)} />{frames.filter(([, f]) => f.quality.missingPoints > 0).map(([z, f]) => <span key={z}>{z}: <QualityLine frame={f} /></span>)}<span>{TZ_NOTE}</span></> : undefined}
        >
          {frames.length ? <Chart option={priceOption} height={360} ariaLabel="Day-ahead price time series by bidding zone" credit={provenance} /> : <Placeholder height={data.loading ? 360 : undefined}>{data.loading ? "Loading prices…" : zones.length ? "No prices" : "Choose at least one zone"}</Placeholder>}
        </Figure>
        <Figure title="The zones in numbers" sub={`EUR/MWh, ${range.start} to ${range.end}`} loading={data.loading}>
          <DataTable
            rows={stats}
            rowKey={(r) => r.zone}
            initialSort={{ key: "mean", dir: "desc" }}
            onRowClick={(r) => setFocus(r.zone)}
            selectedKey={focusZone ?? null}
            columns={[
              { key: "zone", label: "Zone", value: (r) => r.zone, format: (v) => <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}><span style={{ width: 9, height: 9, background: color(v as string) }} />{v}<span className="zone-name">{OPEN_PRICE_ZONES.find((z) => z.code === v)?.name}</span></span> },
              { key: "mean", label: "Mean", align: "r", value: (r) => r.s.mean, format: (v) => fmt(v as number, 1) },
              { key: "p05", label: "P5", title: "5 % of the time the price is lower", align: "r", value: (r) => r.s.p05, format: (v) => fmt(v as number, 1) },
              { key: "p50", label: "Median", align: "r", value: (r) => r.s.p50, format: (v) => fmt(v as number, 1) },
              { key: "p95", label: "P95", title: "5 % of the time the price is higher", align: "r", value: (r) => r.s.p95, format: (v) => fmt(v as number, 1) },
              { key: "min", label: "Min", align: "r", value: (r) => r.s.min, format: (v) => fmt(v as number, 1), className: (r) => (r.s.min < 0 ? "bad" : undefined) },
              { key: "max", label: "Max", align: "r", value: (r) => r.s.max, format: (v) => fmt(v as number, 1) },
              { key: "negh", label: "Hours below 0", align: "r", value: (r) => r.neg.hours, format: (v) => fmt(v as number, 1) },
              { key: "spread", label: "Daily spread", title: "Highest minus lowest price of a day, averaged over the days", align: "r", value: (r) => r.vol.meanDailySpread, format: (v) => fmt(v as number, 1) },
            ]}
          />
          <div style={{ fontSize: 11, color: "var(--text-3)", marginTop: 6 }}>P5 and P95: the price is lower, or higher, during 5 % of the time. Daily spread: highest minus lowest price of a day, on average. Choose a row to see that zone in the charts by day and by hour.</div>
        </Figure>
        <div className="grid cols-2">
          <Figure title="Price duration curve" sub="how much of the time the price was at least this high" loading={data.loading}>
            {frames.length ? <Chart option={durationOption} height={300} ariaLabel="Price duration curves" credit={provenance} /> : <Placeholder height={data.loading ? 300 : undefined}>{data.loading ? "Loading prices…" : "No data"}</Placeholder>}
          </Figure>
          <Figure title={`${focusZone ?? focus}: price per day`} sub="mean, and lowest to highest price" loading={data.loading}>
            {dailyOption ? <Chart option={dailyOption} height={300} ariaLabel="Mean price per day with the range from lowest to highest" credit={provenance} /> : <Placeholder height={data.loading ? 300 : undefined}>{data.loading ? "Loading prices…" : "No data"}</Placeholder>}
          </Figure>
        </div>
        <Figure title={`${focusZone ?? focus}: price by day and hour`} sub="hourly means, Brussels time" loading={data.loading}>
          {heatOption ? <Chart option={heatOption} height={HEAT_HEIGHT} ariaLabel="Heatmap of price by day and hour" credit={provenance} /> : <Placeholder height={data.loading ? HEAT_HEIGHT : undefined}>{data.loading ? "Loading prices…" : "No data"}</Placeholder>}
        </Figure>
        {zones.length > 0 && (
          <UseData
            provenance={provenance}
            path="/explore/markets"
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
