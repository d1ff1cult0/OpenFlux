"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { Announce } from "@/components/Announce";
import { Chart } from "@/components/Chart";
import "@/components/chartsSoon";
import { loadEcharts } from "@/components/loadEcharts";
import { Figure, OutdatedNotice, Placeholder, QualityLine, SourceLine, WithheldNotice } from "@/components/Figure";
import { DataTable, fmt } from "@/components/DataTable";
import { PageHead } from "@/components/Shell";
import { RangeControl, isoDay, lastDays, rangeForLink, rangeFromLink, type DayRange, type Query } from "@/components/RangeControl";
import { useApi } from "@/components/useApi";
import { UseData } from "@/components/UseData";
import { READ_CSV } from "@/platform/examples";
import { useQueryInAddress } from "@/components/useQuery";
import { TZ_NOTE, noDataArea, pairs, timeTooltip } from "@/components/series";
import { LUXEMBOURG_ISO, MIX_COUNTRIES, OPEN_PRICE_ZONES, PRODUCTION_TYPES, PUBLIC_POWER_SPECIAL, productionType } from "@/platform/catalog";
import { carbonIntensity, finite, commonHours, mixTotals, summarize } from "@/platform/analytics";
import { priceColors } from "@/platform/priceColors";
import { noDataSince, resample } from "@/platform/quality";
import { DAY, deliveryDay, deliveryDayStart } from "@/platform/time";
import { isWithheld, type Frame, type FrameOrWithheld, type Provenance, type Series, type Withheld } from "@/platform/types";

interface LatestZone {
  code: string;
  name: string;
  current?: number | null;
  day?: { day: string; mean: number; min: number; max: number } | null;
  provenance?: Provenance[];
  withheld?: Withheld;
  error?: string;
}

/* Lambert azimuthal equal-area projection centred on Europe (10°E, 52°N). */
const L0 = (10 * Math.PI) / 180;
const P0 = (52 * Math.PI) / 180;
const laea = {
  project([lon, lat]: number[]) {
    const l = (lon * Math.PI) / 180 - L0;
    const p = (lat * Math.PI) / 180;
    const k = Math.sqrt(2 / (1 + Math.sin(P0) * Math.sin(p) + Math.cos(P0) * Math.cos(p) * Math.cos(l)));
    return [k * Math.cos(p) * Math.sin(l) * 1000, -k * (Math.cos(P0) * Math.sin(p) - Math.sin(P0) * Math.cos(p) * Math.cos(l)) * 1000];
  },
  unproject([x0, y0]: number[]) {
    const x = x0 / 1000;
    const y = -y0 / 1000;
    const rho = Math.hypot(x, y);
    if (rho === 0) return [10, 52];
    const c = 2 * Math.asin(Math.min(1, rho / 2));
    const p = Math.asin(Math.cos(c) * Math.sin(P0) + (y * Math.sin(c) * Math.cos(P0)) / rho);
    const l = L0 + Math.atan2(x * Math.sin(c), rho * Math.cos(P0) * Math.cos(c) - y * Math.sin(P0) * Math.sin(c));
    return [(l * 180) / Math.PI, (p * 180) / Math.PI];
  },
};

const dayMonth = (ms: number) => new Date(ms).toLocaleString("en-GB", { timeZone: "Europe/Brussels", day: "numeric", month: "short" });

/** Hourly means of every series (for readability of multi-day charts). */
function toHourly(f: Frame): Frame {
  const series = f.series.map((s) => ({ ...s, values: resample(f.timestamps, s.values, f.resolutionMinutes, 60).values }));
  return { ...f, timestamps: resample(f.timestamps, f.series[0]?.values ?? [], f.resolutionMinutes, 60).timestamps, resolutionMinutes: 60, series };
}

function useEuropeMap(): boolean {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (ready) return;
    Promise.all([loadEcharts(), fetch("/geo/europe.json").then((r) => r.json())]).then(([echarts, geo]) => {
      echarts.registerMap("europe", geo);
      setReady(true);
    });
  }, [ready]);
  return ready;
}

function PriceMap({ selected, onSelect }: { selected: string; onSelect: (code: string) => void }) {
  const ready = useEuropeMap();
  const latest = useApi<{ generatedAt: string; zones: LatestZone[] }>("/api/data/latest-prices");
  const [metric, setMetric] = useState<"day" | "current">("day");

  const zones = useMemo(() => latest.data?.zones ?? [], [latest.data]);
  const value = (z: LatestZone) => (metric === "day" ? (z.day?.mean ?? null) : (z.current ?? null));
  const option = useMemo(() => {
    const data: { name: string; value: number | null; zone: LatestZone }[] = [];
    for (const z of zones) {
      const meta = OPEN_PRICE_ZONES.find((m) => m.code === z.code);
      if (!meta?.isoNumeric) continue;
      data.push({ name: meta.isoNumeric, value: value(z), zone: z });
      if (z.code === "DE-LU") data.push({ name: LUXEMBOURG_ISO, value: value(z), zone: z });
    }
    const vals = data.map((d) => d.value).filter((v): v is number => v !== null);
    const max = vals.length ? Math.ceil(Math.max(...vals) / 50) * 50 : 300;
    const min = Math.min(0, ...vals);
    return {
      tooltip: {
        trigger: "item",
        formatter: (p: { data?: { zone: LatestZone; value: number | null }; name: string }) => {
          if (!p.data) return `<span style="color:#63676d">No openly licensed price data</span>`;
          const z = p.data.zone;
          const note = OPEN_PRICE_ZONES.find((m) => m.code === z.code)?.mapNote;
          return `<b>${z.name}</b> <span style="color:#63676d">${z.code}</span><br/>
            ${metric === "day" ? `Daily mean ${z.day?.day ?? ""}` : "Now"}:
            <span style="font-family:IBM Plex Mono">${fmt(p.data.value, 2)} EUR/MWh</span>
            ${z.day ? `<br/><span style="color:#63676d">range ${fmt(z.day.min, 1)} … ${fmt(z.day.max, 1)}</span>` : ""}
            ${note ? `<br/><i style="color:#63676d">${note}</i>` : ""}`;
        },
      },
      visualMap: {
        type: "continuous",
        min,
        max,
        orient: "horizontal",
        left: 12,
        bottom: 8,
        itemWidth: 10,
        itemHeight: 140,
        text: [`${max}`, `${min} EUR/MWh`],
        textStyle: { fontSize: 10, color: "#4d5156", fontFamily: "IBM Plex Mono" },
        inRange: { color: priceColors(min, max) },
        calculable: false,
      },
      series: [
        {
          type: "map",
          map: "europe",
          nameProperty: "iso",
          projection: laea,
          roam: true,
          scaleLimit: { min: 1, max: 8 },
          center: [12, 53.5],
          zoom: 2.15,
          selectedMode: false,
          itemStyle: { areaColor: "#e3e7ea", borderColor: "#ffffff", borderWidth: 0.8 },
          emphasis: { label: { show: false }, itemStyle: { areaColor: undefined, borderColor: "#1b1d1f", borderWidth: 1.2 } },
          label: { show: false },
          data: data.map((d) => ({
            ...d,
            itemStyle: d.zone.code === selected ? { borderColor: "#1b1d1f", borderWidth: 1.6 } : undefined,
          })),
        },
      ],
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zones, metric, selected]);

  const onEvent = useMemo(
    () => ({
      click: (p: unknown) => {
        const d = (p as { data?: { zone: LatestZone } }).data;
        if (d) onSelect(d.zone.code);
      },
    }),
    [onSelect],
  );

  const ranked = zones.filter((z) => value(z) !== null).sort((a, b) => (value(b) ?? 0) - (value(a) ?? 0));
  const provenance = zones.flatMap((z) => z.provenance ?? []);
  // Zones can have different sources; one line for each, not for each zone.
  const sources = provenance
    .filter((p, i) => provenance.findIndex((x) => x.license.attribution === p.license.attribution) === i)
    .map((p) => ({ ...p, dataset: p.dataset.replace(/, .*/, "") }));
  const latestDay = zones.flatMap((z) => z.day?.day ?? []).sort().at(-1);

  return (
    <Figure
      title="Day-ahead prices across Europe"
      sub={metric === "day" ? `mean of ${latestDay ? dayMonth(Date.parse(latestDay)) : "the latest day"}` : "price at this moment"}
      loading={latest.loading || !ready}
      actions={
        <div className="segmented" role="group" aria-label="Map metric">
          <button aria-pressed={metric === "day"} onClick={() => setMetric("day")}>
            Daily mean
          </button>
          <button aria-pressed={metric === "current"} onClick={() => setMetric("current")}>
            Now
          </button>
        </div>
      }
      foot={
        <>
          <SourceLine provenance={sources} />
          <span>Grey: no openly licensed day-ahead price. Drag to pan, scroll to zoom, click a zone to inspect it.</span>
        </>
      }
    >
      <OutdatedNotice provenance={provenance} end={lastDays(1).end} />
      {latest.error && <div className="notice bad">The prices could not be loaded: {latest.error}</div>}
      {(() => {
        const withDay = zones.filter((z) => z.day);
        if (!latest.loading && withDay.length < 2) return null;
        // While they load, the line is there with a dash for each number, so that the map does not move.
        const hi = ranked[0];
        const lo = ranked[ranked.length - 1];
        const neg = withDay.filter((z) => z.day!.min < 0);
        return (
          <div className="readings map-readings" style={{ paddingBottom: 8 }}>
            <div className="reading"><span className="k">Most expensive</span><span className="v">{hi?.name} {fmt(hi ? value(hi) : null, 0)}<small>EUR/MWh</small></span></div>
            <div className="reading"><span className="k">Cheapest</span><span className="v">{lo?.name} {fmt(lo ? value(lo) : null, 0)}<small>EUR/MWh</small></span></div>
            <div className="reading"><span className="k">Below zero at some time that day</span><span className="v" style={{ color: neg.length ? "var(--bad)" : undefined }}>{latestDay ? neg.length : "–"}<small>{neg.length > 3 ? "zones" : neg.map((z) => z.name).join(", ") || "zones"}</small></span></div>
          </div>
        );
      })()}
      <div className="grid map-and-zones">
        {ready && (latest.data || latest.error) ? (
          <div>
            <Chart option={option} height={430} ariaLabel="Choropleth map of day-ahead electricity prices by bidding zone" onEvent={onEvent} table={false} credit={provenance} />
          </div>
        ) : (
          <Placeholder height={430}>Loading the prices of {OPEN_PRICE_ZONES.length} zones…</Placeholder>
        )}
        <div className="table-wrap" style={{ maxHeight: 430, minHeight: latest.loading ? 430 : undefined }}>
          <table className="data">
            <thead>
              <tr>
                <th>Zone</th>
                <th className="r">EUR/MWh</th>
              </tr>
            </thead>
            <tbody>
              {ranked.map((z) => (
                <tr key={z.code} data-selected={z.code === selected || undefined} onClick={() => onSelect(z.code)} style={{ cursor: "pointer" }}>
                  <td>
                    {/* The row's click handler receives the bubbled click (mouse, Enter or Space). */}
                    <button type="button" className="row-select" aria-current={z.code === selected || undefined}>
                      {z.name}
                    </button>
                  </td>
                  <td className={`r ${(value(z) ?? 0) < 0 ? "bad" : ""}`}>{fmt(value(z), 1)}</td>
                </tr>
              ))}
              {zones
                .filter((z) => z.error || z.withheld)
                .map((z) => (
                  <tr key={z.code}>
                    <td>{z.name}</td>
                    <td className="r warn" title={z.error ?? z.withheld?.reason}>
                      {z.withheld ? "withheld" : "unavailable"}
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </div>
    </Figure>
  );
}

/** A frame without the days at its end that have no values, such as tomorrow before the auction. */
function untilLast(f: Frame): Frame | null {
  const last = f.series[0]?.values.findLastIndex((v) => v !== null) ?? -1;
  if (last < 0) return null;
  const end = deliveryDayStart(deliveryDay(f.timestamps[last]) + DAY);
  const cut = <T,>(xs: T[]) => xs.filter((_, i) => f.timestamps[i] < end);
  return { ...f, timestamps: cut(f.timestamps), series: f.series.map((s) => ({ ...s, values: cut(s.values) })) };
}

type Prices = ReturnType<typeof useApi<{ frames: Record<string, FrameOrWithheld>; errors: Record<string, string> }>>;

function ZonePrice({ zone, res }: { zone: string; res: Prices }) {
  const [now] = useState(() => Date.now());
  const f = res.data?.frames[zone];
  const frame = useMemo(() => (f && !isWithheld(f) ? untilLast(f) : null), [f]);
  const stats = frame ? summarize(frame.series[0].values) : null;
  const current = frame && frame.series[0].values[frame.timestamps.findIndex((t) => t <= now && now < t + frame.resolutionMinutes * 60_000)];
  const showsNow = current !== null && current !== undefined;
  const option = useMemo(
    () =>
      frame && {
        grid: { left: 48, right: 12, top: 30, bottom: 28 },
        tooltip: { trigger: "axis", formatter: timeTooltip("EUR/MWh", 2) },
        xAxis: { type: "time" },
        yAxis: { type: "value", name: "EUR/MWh", nameLocation: "end", nameGap: 6, nameTextStyle: { align: "left" } },
        series: [
          {
            name: `Day-ahead ${zone}`,
            type: "line",
            step: "start",
            symbol: "none",
            sampling: "minmax",
            data: pairs(frame, zone),
            lineStyle: { width: 1.3, color: "#0d5ea6" },
            markLine: {
              symbol: "none",
              silent: true,
              label: { formatter: "now", color: "#63676d", fontSize: 10 },
              lineStyle: { color: "#63676d", type: "dashed" },
              data: [...(showsNow ? [{ xAxis: now }] : []), { yAxis: 0, label: { show: false }, lineStyle: { color: "#c9c9c1", type: "solid" } }],
            },
          },
        ],
      },
    [frame, zone, now, showsNow],
  );
  const name = OPEN_PRICE_ZONES.find((z) => z.code === zone)?.name ?? zone;
  return (
    <Figure
      title={`${name}: day-ahead price`}
      sub={frame ? `${dayMonth(frame.timestamps[0])} to ${dayMonth(frame.timestamps[frame.timestamps.length - 1])}` : undefined}
      actions={<Link href={`/explore/prices/${zone.toLowerCase()}`}>When is it cheap?</Link>}
      loading={res.loading}
      foot={frame ? <><SourceLine provenance={frame.provenance} /><QualityLine frame={frame} /><span>{TZ_NOTE}</span></> : undefined}
    >
      {f && isWithheld(f) && <WithheldNotice w={f} />}
      {res.data?.errors[zone] && <div className="notice bad">The prices could not be loaded: {res.data.errors[zone]}</div>}
      {res.error && <div className="notice bad">The prices could not be loaded: {res.error}</div>}
      {(stats || res.loading) && (
        <div className="readings">
          {(showsNow || res.loading) && <div className="reading"><span className="k">Now</span><span className="v">{fmt(current, 1)}<small>EUR/MWh</small></span></div>}
          <div className="reading"><span className="k">Mean</span><span className="v">{fmt(stats?.mean, 1)}{!showsNow && !res.loading && <small>EUR/MWh</small>}</span></div>
          <div className="reading"><span className="k">Min</span><span className="v">{fmt(stats?.min, 1)}</span></div>
          <div className="reading"><span className="k">Max</span><span className="v">{fmt(stats?.max, 1)}</span></div>
        </div>
      )}
      {option ? <Chart option={option} height={400} ariaLabel={`Day-ahead price in ${name}`} credit={frame?.provenance} /> : <Placeholder height={res.loading ? 400 : undefined}>{res.loading ? "Loading…" : "No prices"}</Placeholder>}
    </Figure>
  );
}

type Mix = ReturnType<typeof useApi<{ frame: FrameOrWithheld }>>;

const frameOf = (res: Mix) => (res.data && !isWithheld(res.data.frame) ? res.data.frame : null);
const hasData = (f: Frame) => f.series.some((s) => s.values.some((v) => v !== null));
const between = (r: DayRange) => `${dayMonth(Date.parse(r.start))} to ${dayMonth(Date.parse(r.end))}`;

/** The same number of days up to the last whole one with data, when the source is more than a day behind. */
function earlierRange(frame: Frame | null, range: DayRange, now: number): DayRange | null {
  const gap = frame && noDataSince(frame, now);
  if (!gap || now - gap.start <= DAY) return null;
  const last = deliveryDay(gap.start) - DAY;
  const end = Date.parse(range.end);
  return last < end ? { start: isoDay(last - (end - Date.parse(range.start))), end: isoDay(last) } : null;
}

/**
 * Generation and flows. Who did not choose a period sees the last one with data when the source is
 * behind, and not an empty chart; `behind` then has the frame that ends too early.
 */
function useMix(country: string, range: DayRange, chosen: boolean) {
  const [now] = useState(() => Date.now());
  const url = (kind: "mix" | "flows", r: DayRange) => `/api/data/${kind}?country=${country}&start=${r.start}&end=${r.end}`;
  const asked = useApi<{ frame: FrameOrWithheld }>(url("mix", range));
  const askedFrame = frameOf(asked);
  const empty = !asked.loading && (askedFrame ? !hasData(askedFrame) : !!asked.error);
  // Nothing at all in this period: look further back for where the data end.
  const back = useApi<{ frame: FrameOrWithheld }>(!chosen && empty ? url("mix", lastDays(90)) : null);
  const known = empty ? frameOf(back) : askedFrame;
  const earlier = chosen || asked.loading || back.loading ? null : earlierRange(known, range, now);
  const shown = earlier ?? range;
  const instead = useApi<{ frame: FrameOrWithheld }>(earlier ? url("mix", earlier) : null);
  const flows = useApi<{ frame: FrameOrWithheld }>(url("flows", shown));
  const mix: Mix = earlier ? instead : { ...asked, loading: asked.loading || back.loading };
  return { mix, flows, shown, behind: earlier ? known : null };
}

function MixFigures({ country, range, asked, behind, onRange, mix, flows }: { country: string; range: DayRange; /** The period of the page. */ asked: DayRange; behind: Frame | null; onRange: (r: DayRange) => void; mix: Mix; flows: Mix }) {
  const mf = mix.data?.frame;
  const ff = flows.data?.frame;
  const frame = mf && !isWithheld(mf) ? mf : null;
  const flowFrame = ff && !isWithheld(ff) ? ff : null;
  const [now] = useState(() => Date.now());
  const gap = useMemo(() => (frame ? noDataSince(frame, now) : null), [frame, now]);
  // What the numbers cover when the data stop before the period does.
  const [from, to] = frame && gap ? [dayMonth(frame.timestamps[0]), dayMonth(gap.start - 1)] : [];
  const covers = behind ? between(range) : from && (from === to ? from : `${from} to ${to}`);
  // The notice above the generation then holds for the flows too.
  const noticed = behind ?? frame;
  const sameSource = !!noticed && !!flowFrame && noticed.provenance.map((p) => p.source).join() === flowFrame.provenance.map((p) => p.source).join();
  const countryName = MIX_COUNTRIES.find((c) => c.code === country)?.name ?? country;

  const gen = useMemo(() => {
    if (!frame) return [];
    const order = PRODUCTION_TYPES.map((p) => p.key);
    return frame.series
      .filter((s) => !PUBLIC_POWER_SPECIAL.has(s.key) && finite(s.values).some((v) => v > 0.5))
      .sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key));
  }, [frame]);

  const totals = useMemo(() => (frame ? mixTotals(frame) : []), [frame]);
  const ci = useMemo(() => (frame ? carbonIntensity(frame) : null), [frame]);
  const load = frame?.series.find((s) => s.key === "Load");
  const renShare = totals.reduce((a, t) => a + (t.renewable ? t.share : 0), 0);
  const ciStats = ci ? summarize(ci.values) : null;
  const coverage = ci ? summarize(ci.coverage) : null;

  const mixOption = useMemo(
    () =>
      frame && {
        grid: { left: 56, right: 14, top: 46, bottom: 56 },
        legend: { top: 0, left: 0, type: "scroll" },
        tooltip: { trigger: "axis", formatter: timeTooltip("MW", 0) },
        xAxis: { type: "time" },
        yAxis: { type: "value", name: "MW", nameGap: 6, nameLocation: "end", nameTextStyle: { align: "left" } },
        dataZoom: [{ type: "inside" }, { type: "slider", height: 16, bottom: 6 }],
        series: [
          ...gen.map((s, i) => ({
            name: productionType(s.key)?.label ?? s.key,
            type: "line",
            stack: "gen",
            areaStyle: { opacity: 0.92 },
            lineStyle: { width: 0 },
            color: productionType(s.key)?.color ?? "#999",
            data: pairs(frame, s.key).map(([t, v]) => [t, v === null ? null : Math.max(0, v)]),
            markArea: i === 0 ? noDataArea(gap) : undefined,
          })),
          ...(load
            ? [{ name: "Load", type: "line", color: "#1b1d1f", lineStyle: { width: 1.3, type: "solid" }, data: pairs(frame, "Load"), z: 10 }]
            : []),
        ],
      },
    [frame, gen, load, gap],
  );

  const ciOption = useMemo(
    () =>
      frame &&
      ci && {
        grid: { left: 52, right: 14, top: 30, bottom: 28 },
        tooltip: { trigger: "axis", formatter: timeTooltip("gCO₂eq/kWh", 0) },
        xAxis: { type: "time" },
        yAxis: { type: "value", name: "gCO₂eq/kWh", nameGap: 6, nameLocation: "end", nameTextStyle: { align: "left" } },
        series: [
          {
            name: "Estimated intensity of generation",
            type: "line",
            color: "#5b5f66",
            areaStyle: { color: "rgba(91,95,102,0.08)" },
            data: frame.timestamps.map((t, i) => [t, ci.values[i]]),
            markArea: noDataArea(gap),
          },
        ],
      },
    [frame, ci, gap],
  );

  const flowOption = useMemo(() => {
    if (!flowFrame) return null;
    const hourly = flowFrame.resolutionMinutes < 60 ? toHourly(flowFrame) : flowFrame;
    const palette = ["#0d5ea6", "#d9853b", "#2d7a4a", "#7a5195", "#b3261e", "#3b8ea5"];
    const all = hourly.series.filter((s) => s.key !== "sum");
    // A colour for each border: with more borders than colours, the smallest are one line together.
    const size = (s: Series) => s.values.reduce<number>((a, v) => a + Math.abs(v ?? 0), 0);
    const large = all.length > palette.length ? [...all].sort((a, b) => size(b) - size(a)).slice(0, palette.length - 1) : all;
    const borders = all.filter((s) => large.includes(s)).map((s) => ({ name: s.label, data: pairs(hourly, s.key) }));
    const small = all.filter((s) => !large.includes(s));
    if (small.length) {
      const values = hourly.timestamps.map((_, i) => (small.some((s) => s.values[i] === null) ? null : small.reduce((a, s) => a + s.values[i]!, 0)));
      borders.push({ name: `${small.length} smaller borders`, data: pairs({ ...hourly, series: [{ ...small[0], key: "small", values }] }, "small") });
    }
    return {
      grid: { left: 52, right: 14, top: 64, bottom: 28 },
      legend: { top: 0, left: 0 },
      tooltip: { trigger: "axis", formatter: timeTooltip("MW", 0) },
      xAxis: { type: "time" },
      yAxis: { type: "value", name: "MW (+ import)", nameGap: 6, nameLocation: "end", nameTextStyle: { align: "left" } },
      series: [
        ...borders.map((s, i) => ({ ...s, type: "line", color: palette[i] })),
        {
          name: "Net",
          type: "line",
          color: "#1b1d1f",
          lineStyle: { width: 1.6 },
          data: pairs(hourly, "sum"),
          markArea: noDataArea(noDataSince(flowFrame, now)),
          markLine: { symbol: "none", silent: true, label: { show: false }, lineStyle: { color: "#9a9a92" }, data: [{ yAxis: 0 }] },
        },
      ],
    };
  }, [flowFrame, now]);

  // One of the two can end earlier: only hours that both have can be in balance.
  const balance = useMemo(() => (frame && flowFrame ? commonHours(frame, "Load", flowFrame, "sum") : null), [frame, flowFrame]);
  const sankeyOption = useMemo(() => {
    if (!balance?.hours) return null;
    const totals = mixTotals(balance.a);
    const load = balance.a.series.find((s) => s.key === "Load");
    const h = balance.a.resolutionMinutes / 60;
    const hf = balance.b.resolutionMinutes / 60;
    const gwh = (x: number) => x / 1000;
    const links: { source: string; target: string; value: number }[] = [];
    for (const t of totals) links.push({ source: t.label, target: countryName, value: gwh(t.energyMWh) });
    let exports = 0;
    for (const s of balance.b.series.filter((x) => x.key !== "sum")) {
      const imp = finite(s.values).reduce((a, v) => a + Math.max(0, v) * hf, 0);
      const exp = finite(s.values).reduce((a, v) => a + Math.max(0, -v) * hf, 0);
      if (imp > 0) links.push({ source: `Import ${s.label}`, target: countryName, value: gwh(imp) });
      if (exp > 0) {
        links.push({ source: countryName, target: `Export ${s.label}`, value: gwh(exp) });
        exports += exp;
      }
    }
    // Group flows below 3 % of total generation so the diagram stays readable.
    const genTotal = gwh(totals.reduce((a, t) => a + t.energyMWh, 0));
    const small = (v: number) => v < 0.03 * genTotal;
    const grouped: typeof links = [];
    for (const l of links) {
      if (!small(l.value)) grouped.push(l);
      else {
        const name = l.target === countryName ? (l.source.startsWith("Import") ? "Other imports" : "Smaller sources") : "Other exports";
        const g = grouped.find((x) => (x.target === countryName ? x.source : x.target) === name);
        if (g) g.value += l.value;
        else grouped.push(l.target === countryName ? { source: name, target: countryName, value: l.value } : { source: countryName, target: name, value: l.value });
      }
    }
    links.length = 0;
    links.push(...grouped);
    const loadE = load ? finite(load.values).reduce((a, v) => a + v * h, 0) : 0;
    links.push({ source: countryName, target: "Load", value: gwh(loadE) });
    const inflow = links.filter((l) => l.target === countryName).reduce((a, l) => a + l.value, 0);
    const outflow = gwh(loadE + exports);
    const diff = inflow - outflow;
    if (Math.abs(diff) > 0.001 * inflow) {
      if (diff > 0) links.push({ source: countryName, target: "Statistical difference", value: diff });
      else links.push({ source: "Statistical difference ", target: countryName, value: -diff });
    }
    const names = new Set(links.flatMap((l) => [l.source, l.target]));
    const colorOf = (n: string) =>
      totals.find((t) => t.label === n)?.color ?? (n.startsWith("Import") || n.startsWith("Export") ? "#9aa7b4" : n.startsWith("Statistical") ? "#d6d6cf" : "#4d5156");
    return {
      tooltip: {
        trigger: "item",
        formatter: (p: { data: { source?: string; target?: string; value?: number }; name: string; value: number }) =>
          p.data.source ? `${p.data.source} → ${p.data.target}: <b>${fmt(p.data.value ?? 0, 1)} GWh</b>` : `${p.name}: <b>${fmt(p.value, 1)} GWh</b>`,
      },
      series: [
        {
          type: "sankey",
          animation: false,
          left: 8,
          right: 120,
          top: 8,
          bottom: 8,
          nodeWidth: 10,
          // Room for a label of 11 px beside the thinnest flow.
          nodeGap: 14,
          draggable: false,
          layoutIterations: 32,
          label: { fontSize: 11, color: "#1b1d1f" },
          lineStyle: { color: "gradient", opacity: 0.35, curveness: 0.5 },
          data: [...names].map((n) => ({ name: n, itemStyle: { color: colorOf(n), borderWidth: 0 } })),
          links,
        },
      ],
    };
  }, [balance, countryName]);

  const earlier = behind ? null : earlierRange(frame, range, now);

  // One message, and not five empty figures, when there is nothing to draw.
  if (mix.error && flows.error) {
    return (
      <Figure title={`${countryName}: generation, flows and carbon intensity`}>
        <div className="notice" role="status">
          There are no figures of {countryName} for {range.start} to {range.end}: {mix.error}
        </div>
      </Figure>
    );
  }

  return (
    <>
      <Announce>{mix.loading || flows.loading ? "" : `Figures of ${countryName}, ${range.start} to ${range.end}.`}</Announce>
      <Figure
        title={`${countryName}: electricity generation by source`}
        sub={`public net generation, stacked; black line: load${covers ? `; numbers for ${covers}` : ""}`}
        loading={mix.loading}
        foot={frame ? <><SourceLine provenance={frame.provenance} /><QualityLine frame={frame} /><span>{TZ_NOTE}</span></> : undefined}
      >
        {mf && isWithheld(mf) && <WithheldNotice w={mf} />}
        <OutdatedNotice provenance={(behind ?? frame)?.provenance ?? []} end={asked.end} frame={behind ?? frame} instead={behind ? covers : undefined} />
        {behind && (
          <p className="earlier-data">
            <button type="button" className="btn" onClick={() => onRange(asked)}>
              Show {between(asked)} anyway
            </button>
          </p>
        )}
        {earlier && (
          <p className="earlier-data">
            <button type="button" className="btn" onClick={() => onRange(earlier)}>
              Show {between(earlier)}, with data for every day
            </button>
          </p>
        )}
        {mix.error && <div className="notice bad">The generation could not be loaded: {mix.error}</div>}
        {(frame || mix.loading) && (
          <div className="readings">
            <div className="reading"><span className="k">Generation</span><span className="v">{fmt(frame ? totals.reduce((a, t) => a + t.energyMWh, 0) / 1000 : null, 1)}<small>GWh</small></span></div>
            <div className="reading"><span className="k">Load</span><span className="v">{fmt(load ? finite(load.values).reduce((a, v) => a + (v * (frame?.resolutionMinutes ?? 0)) / 60, 0) / 1000 : NaN, 1)}<small>GWh</small></span></div>
            <div className="reading"><span className="k">Peak load</span><span className="v">{fmt(load ? summarize(load.values).max : NaN, 0)}<small>MW</small></span></div>
            <div className="reading"><span className="k">Renewable share of generation</span><span className="v">{fmt(frame ? 100 * renShare : null, 1)}<small>%</small></span></div>
          </div>
        )}
        {mixOption ? <Chart option={mixOption} height={340} ariaLabel={`Stacked generation by source in ${countryName}`} credit={frame?.provenance} /> : <Placeholder height={mix.loading ? 340 : undefined}>{mix.loading ? "Loading…" : "No data"}</Placeholder>}
      </Figure>

      <div className="grid cols-2">
        <Figure
          title="Energy balance"
          sub={balance?.hours ? `GWh over the ${balance.hours} hours with generation and flow data` : "GWh"}
          loading={mix.loading || flows.loading}
          foot={
            frame && flowFrame ? (
              <>
                <SourceLine provenance={[...frame.provenance, ...flowFrame.provenance]} />
                <span>Derived by OpenFlux. The statistical difference covers losses, self-consumption and unmeasured flows.</span>
              </>
            ) : undefined
          }
        >
          {sankeyOption ? <Chart option={sankeyOption} height={340} ariaLabel="Sankey diagram of the electricity balance" credit={[...(frame?.provenance ?? []), ...(flowFrame?.provenance ?? [])]} /> : <Placeholder height={mix.loading || flows.loading ? 340 : undefined}>{mix.loading || flows.loading ? "Loading…" : "Needs generation and flow data"}</Placeholder>}
        </Figure>
        <Figure
          title="Cross-border physical flows"
          sub="hourly means; positive: import"
          loading={flows.loading}
          foot={flowFrame ? <><SourceLine provenance={flowFrame.provenance} /><QualityLine frame={flowFrame} /></> : undefined}
        >
          {ff && isWithheld(ff) && <WithheldNotice w={ff} />}
          {!sameSource && !(mix.loading && !noticed) && <OutdatedNotice provenance={flowFrame?.provenance ?? []} end={asked.end} frame={flowFrame} />}
          {flows.error && <div className="notice bad">The flows could not be loaded: {flows.error}</div>}
          {flowOption ? <Chart option={flowOption} height={340} ariaLabel="Cross-border flows by neighbour" credit={flowFrame?.provenance} /> : <Placeholder height={flows.loading ? 340 : undefined}>{flows.loading ? "Loading…" : "No data"}</Placeholder>}
        </Figure>
      </div>

      <div className="grid cols-2">
        <Figure
          title="Carbon intensity of generation (estimate)"
          sub={covers ? `life cycle; numbers for ${covers}` : "life cycle"}
          loading={mix.loading}
          foot={
            frame ? (
              <>
                <span className="status" style={{ color: "var(--st-derived)" }}>Derived</span>
                <span>
                  Estimated by OpenFlux from the generation mix with IPCC AR5 (WG III, Annex III) life-cycle medians. Excludes imports.
                  Types without an AR5 median (oil, waste, other, storage) are excluded; coverage {fmt(100 * (coverage?.mean ?? NaN), 0)}% of generation.
                </span>
              </>
            ) : undefined
          }
        >
          {(ciStats || mix.loading) && (
            <div className="readings">
              <div className="reading"><span className="k">Mean</span><span className="v">{fmt(ciStats?.mean, 0)}<small>g/kWh</small></span></div>
              <div className="reading"><span className="k">Min</span><span className="v">{fmt(ciStats?.min, 0)}</span></div>
              <div className="reading"><span className="k">Max</span><span className="v">{fmt(ciStats?.max, 0)}</span></div>
            </div>
          )}
          {ciOption ? <Chart option={ciOption} height={240} ariaLabel="Estimated carbon intensity over time" credit={frame?.provenance} /> : <Placeholder height={mix.loading ? 240 : undefined}>{mix.loading ? "Loading…" : "No data"}</Placeholder>}
        </Figure>
        <Figure title="Generation shares" sub={covers ?? "over the whole period"} loading={mix.loading} foot={frame ? <SourceLine provenance={frame.provenance} /> : undefined}>
          <DataTable
            rows={totals}
            rowKey={(r) => r.key}
            initialSort={{ key: "energy", dir: "desc" }}
            maxHeight={290}
            columns={[
              {
                key: "type",
                label: "Source",
                value: (r) => r.label,
                format: (v, r) => (
                  <span style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>
                    <span style={{ width: 9, height: 9, background: r.color, display: "inline-block" }} />
                    {v}
                  </span>
                ),
              },
              { key: "energy", label: "GWh", align: "r", value: (r) => r.energyMWh / 1000, format: (v) => fmt(v as number, 1) },
              { key: "share", label: "%", title: "Share of generation", align: "r", value: (r) => 100 * r.share, format: (v) => fmt(v as number, 1) },
              { key: "ren", label: "Renewable", value: (r) => (r.renewable ? "yes" : "no") },
            ]}
          />
        </Figure>
      </div>
    </>
  );
}

export function OverviewView({ query }: { query: Query }) {
  const [country, setCountryOnly] = useState(() => MIX_COUNTRIES.find((c) => c.code === String(query.country).toLowerCase())?.code ?? "be");
  const zoneOf = (c: string) => OPEN_PRICE_ZONES.find((z) => z.country === c)?.code;
  const [zone, setZone] = useState(() => OPEN_PRICE_ZONES.find((z) => z.code === String(query.zone).toUpperCase())?.code ?? zoneOf(country) ?? "BE");
  const [range, setPeriod] = useState<DayRange>(() => rangeFromLink(query, 7, 90));
  const [chosen, setChosen] = useState(() => Boolean(query.days || query.start));
  const setRange = (r: DayRange) => {
    setPeriod(r);
    setChosen(true);
  };
  // The price next to the map follows the country, and the other way round.
  const setCountry = (c: string) => {
    setCountryOnly(c);
    setZone(zoneOf(c) ?? zone);
  };
  const { mix, flows, shown, behind } = useMix(country, range, chosen);
  // A period up to today goes on with the prices of tomorrow, once the auction has cleared.
  const pricesEnd = range.end === lastDays(1).end ? lastDays(1, true).end : range.end;
  const prices = useApi<{ frames: Record<string, FrameOrWithheld>; errors: Record<string, string> }>(`/api/data/prices?zones=${zone}&start=${range.start}&end=${pricesEnd}`);
  // Everything on the page, so a citation is right for whichever figure is used.
  const provenance = [prices.data?.frames[zone], mix.data?.frame, flows.data?.frame].flatMap((f) => (f && !isWithheld(f) ? f.provenance : []));
  useQueryInAddress({ country: country === "be" ? null : country, zone: zone === zoneOf(country) ? null : zone, ...rangeForLink(range, 7) });
  const selectZone = (code: string) => {
    setZone(code);
    const c = OPEN_PRICE_ZONES.find((z) => z.code === code)?.country;
    if (c && MIX_COUNTRIES.some((m) => m.code === c)) setCountryOnly(c);
  };
  return (
    <>
      <PageHead
        title="Energy overview"
        lead="What electricity costs across Europe, and for one country how it is generated, what crosses its borders, and an estimate of the carbon intensity."
      />
      <div className="toolbar">
        <div className="tool-group">
          <label htmlFor="country">Country</label>
          <select id="country" value={country} onChange={(e) => setCountry(e.target.value)}>
            {MIX_COUNTRIES.map((c) => (
              <option key={c.code} value={c.code}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
        <div className="sep" />
        <RangeControl value={range} onChange={setRange} maxDays={90} presets={[{ label: "7 d", days: 7 }, { label: "30 d", days: 30 }, { label: "90 d", days: 90 }]} />
      </div>
      <div className="content">
        <div className="grid cols-main-side" style={{ gridTemplateColumns: "minmax(0,1.35fr) minmax(0,1fr)" }}>
          <PriceMap selected={zone} onSelect={selectZone} />
          <ZonePrice zone={zone} res={prices} />
        </div>
        <MixFigures country={country} range={shown} asked={range} behind={behind} onRange={setRange} mix={mix} flows={flows} />
        <UseData
          path="/explore/overview"
          provenance={provenance}
          links={[
            { label: "Generation and load", path: `/api/v1/generation?country=${country}&start=${shown.start}&end=${shown.end}` },
            { label: "Cross-border flows", path: `/api/v1/flows?country=${country}&start=${shown.start}&end=${shown.end}` },
            { label: `Day-ahead price ${zone}`, path: `/api/v1/prices/day-ahead?zone=${zone}&start=${range.start}&end=${range.end}` },
          ]}
          python={(url) => `import pandas as pd

${READ_CSV}

mix = read("${url(`/api/v1/generation?country=${country}&start=${shown.start}&end=${shown.end}`)}")  # MW
mix["Load"].plot()`}
        />
      </div>
    </>
  );
}

export type { Frame };
