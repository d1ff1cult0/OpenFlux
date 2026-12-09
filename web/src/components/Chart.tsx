"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { chartTable, formatCell, tableCsv, tableElsewhere, withTable, type ChartTable } from "./chartTable";
import * as echarts from "echarts/core";
import { BarChart, HeatmapChart, LineChart, MapChart, SankeyChart, ScatterChart } from "echarts/charts";
import {
  DataZoomComponent,
  GeoComponent,
  GridComponent,
  LegendComponent,
  MarkAreaComponent,
  MarkLineComponent,
  TooltipComponent,
  VisualMapComponent,
  AriaComponent,
} from "echarts/components";
import { CanvasRenderer } from "echarts/renderers";
import type { EChartsCoreOption } from "echarts/core";

echarts.use([
  BarChart,
  HeatmapChart,
  LineChart,
  MapChart,
  SankeyChart,
  ScatterChart,
  DataZoomComponent,
  GeoComponent,
  GridComponent,
  LegendComponent,
  MarkAreaComponent,
  MarkLineComponent,
  TooltipComponent,
  VisualMapComponent,
  AriaComponent,
  CanvasRenderer,
]);

const AXIS = { color: "#5b6772", fontFamily: "Archivo Variable, Archivo, sans-serif", fontSize: 11 };

/** Scientific-instrument chart theme: hairline axes, light grid, mono tooltips. */
echarts.registerTheme("openflux", {
  color: ["#0b6e69", "#d9853b", "#2d5fa8", "#7a5195", "#b3261e", "#3b8ea5", "#8a6d1f", "#5b5f66"],
  backgroundColor: "transparent",
  textStyle: { fontFamily: "Archivo Variable, Archivo, sans-serif", color: "#16202a" },
  grid: { left: 56, right: 18, top: 22, bottom: 34, containLabel: false },
  categoryAxis: {
    axisLine: { lineStyle: { color: "#b9c2cc" } },
    axisTick: { lineStyle: { color: "#b9c2cc" } },
    axisLabel: AXIS,
    splitLine: { show: false },
    nameTextStyle: AXIS,
  },
  valueAxis: {
    axisLine: { show: false },
    axisTick: { show: false },
    axisLabel: { ...AXIS, fontFamily: "IBM Plex Mono" },
    splitLine: { lineStyle: { color: "#e6eaee" } },
    nameTextStyle: AXIS,
  },
  timeAxis: {
    axisLine: { lineStyle: { color: "#b9c2cc" } },
    axisTick: { lineStyle: { color: "#b9c2cc" } },
    axisLabel: AXIS,
    splitLine: { show: false },
  },
  legend: { textStyle: { color: "#44505c", fontSize: 11 }, itemWidth: 12, itemHeight: 8, icon: "rect" },
  tooltip: {
    backgroundColor: "rgba(255,255,255,0.97)",
    borderColor: "#b9c2cc",
    borderWidth: 1,
    padding: [6, 9],
    textStyle: { color: "#16202a", fontSize: 12, fontFamily: "Archivo Variable, Archivo, sans-serif" },
    extraCssText: "box-shadow:0 2px 8px rgba(0,0,0,0.08);border-radius:2px;",
    axisPointer: { lineStyle: { color: "#5b6772", type: "dashed" }, crossStyle: { color: "#5b6772" } },
  },
  dataZoom: {
    borderColor: "#d9dfe5",
    fillerColor: "rgba(13,94,166,0.08)",
    handleStyle: { color: "#fff", borderColor: "#8a95a0" },
    textStyle: { color: "#5b6772", fontSize: 10 },
    dataBackground: { lineStyle: { color: "#b9c2cc" }, areaStyle: { color: "#e6eaee" } },
  },
  line: { symbol: "none", lineStyle: { width: 1.4 } },
});

export interface ChartProps {
  option: EChartsCoreOption;
  height?: number;
  /** Accessible description of what the chart shows. */
  ariaLabel: string;
  onEvent?: Record<string, (params: unknown) => void>;
  className?: string;
  /**
   * Text alternative shown under the chart as a folded data table. Default:
   * derived from the option, or the table attached with withTable(). False
   * when an equivalent table is already next to the chart.
   */
  table?: ChartTable | false;
}

const MAX_ROWS = 1000;

function ChartData({ caption, get }: { caption: string; get: () => ChartTable | null }) {
  const [open, setOpen] = useState(false);
  const t = useMemo(() => (open ? get() : null), [open, get]);
  const download = () => {
    if (!t) return;
    const url = URL.createObjectURL(new Blob([tableCsv(t)], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `${caption.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "chart"}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };
  return (
    <details className="chart-data" onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}>
      <summary>Data table</summary>
      {t && t.rows.length > 0 ? (
        <>
          <div className="chart-data-scroll" tabIndex={0} role="region" aria-label={`Data table: ${caption}`}>
            <table className="data">
              <caption>{caption}</caption>
              <thead>
                <tr>
                  {t.columns.map((c, i) => (
                    <th key={i} scope="col" className={i ? "r" : undefined}>
                      {c}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {t.rows.slice(0, MAX_ROWS).map((r, i) => (
                  <tr key={i}>
                    {r.map((c, j) =>
                      j === 0 ? (
                        <th key={j} scope="row">
                          {formatCell(c)}
                        </th>
                      ) : (
                        <td key={j} className={typeof c === "number" ? "r mono" : undefined}>
                          {formatCell(c)}
                        </td>
                      ),
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="chart-data-foot">
            {t.rows.length > MAX_ROWS ? `First ${MAX_ROWS} of ${t.rows.length} rows. ` : `${t.rows.length} rows. `}
            <button type="button" className="linklike" onClick={download}>
              Download CSV
            </button>
          </p>
        </>
      ) : (
        open && <p className="chart-data-foot">No data to tabulate.</p>
      )}
    </details>
  );
}

export function Chart({ option, height = 300, ariaLabel, onEvent, className, table }: ChartProps) {
  const ref = useRef<HTMLDivElement>(null);
  const chart = useRef<echarts.ECharts | null>(null);

  useEffect(() => {
    if (!ref.current) return;
    const c = echarts.init(ref.current, "openflux", { renderer: "canvas" });
    chart.current = c;
    const ro = new ResizeObserver(() => c.resize());
    ro.observe(ref.current);
    return () => {
      ro.disconnect();
      c.dispose();
      chart.current = null;
    };
  }, []);

  useEffect(() => {
    chart.current?.setOption({ aria: { enabled: true, label: { description: ariaLabel } }, ...option }, { notMerge: true });
  }, [option, ariaLabel]);

  useEffect(() => {
    const c = chart.current;
    if (!c || !onEvent) return;
    for (const [name, fn] of Object.entries(onEvent)) c.on(name, fn);
    return () => {
      for (const name of Object.keys(onEvent)) c.off(name);
    };
  }, [onEvent]);

  const getTable = useMemo(() => (table === false || tableElsewhere(option) ? null : () => table || chartTable(option as Record<string, unknown>)), [option, table]);
  const chartEl = <div ref={ref} className={className} style={{ width: "100%", height }} role="img" aria-label={ariaLabel} />;
  if (!getTable) return chartEl;
  return (
    <>
      {chartEl}
      <ChartData caption={ariaLabel} get={getTable} />
    </>
  );
}

export { echarts, withTable };
