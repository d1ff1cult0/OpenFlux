"use client";

import { useEffect, useRef } from "react";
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

const AXIS = { color: "#7c8086", fontFamily: "IBM Plex Sans", fontSize: 11 };

/** Scientific-instrument chart theme: hairline axes, light grid, mono tooltips. */
echarts.registerTheme("openflux", {
  color: ["#0d5ea6", "#d9853b", "#2d7a4a", "#7a5195", "#b3261e", "#3b8ea5", "#8a6d1f", "#5b5f66"],
  backgroundColor: "transparent",
  textStyle: { fontFamily: "IBM Plex Sans", color: "#1b1d1f" },
  grid: { left: 56, right: 18, top: 22, bottom: 34, containLabel: false },
  categoryAxis: {
    axisLine: { lineStyle: { color: "#c9c9c1" } },
    axisTick: { lineStyle: { color: "#c9c9c1" } },
    axisLabel: AXIS,
    splitLine: { show: false },
    nameTextStyle: AXIS,
  },
  valueAxis: {
    axisLine: { show: false },
    axisTick: { show: false },
    axisLabel: { ...AXIS, fontFamily: "IBM Plex Mono" },
    splitLine: { lineStyle: { color: "#ececE6" } },
    nameTextStyle: AXIS,
  },
  timeAxis: {
    axisLine: { lineStyle: { color: "#c9c9c1" } },
    axisTick: { lineStyle: { color: "#c9c9c1" } },
    axisLabel: AXIS,
    splitLine: { show: false },
  },
  legend: { textStyle: { color: "#4d5156", fontSize: 11 }, itemWidth: 12, itemHeight: 8, icon: "rect" },
  tooltip: {
    backgroundColor: "rgba(255,255,255,0.97)",
    borderColor: "#c9c9c1",
    borderWidth: 1,
    padding: [6, 9],
    textStyle: { color: "#1b1d1f", fontSize: 12, fontFamily: "IBM Plex Sans" },
    extraCssText: "box-shadow:0 2px 8px rgba(0,0,0,0.08);border-radius:2px;",
    axisPointer: { lineStyle: { color: "#7c8086", type: "dashed" }, crossStyle: { color: "#7c8086" } },
  },
  dataZoom: {
    borderColor: "#e0e0da",
    fillerColor: "rgba(13,94,166,0.08)",
    handleStyle: { color: "#fff", borderColor: "#9a9a92" },
    textStyle: { color: "#7c8086", fontSize: 10 },
    dataBackground: { lineStyle: { color: "#c9c9c1" }, areaStyle: { color: "#efefea" } },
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
}

export function Chart({ option, height = 300, ariaLabel, onEvent, className }: ChartProps) {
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

  return <div ref={ref} className={className} style={{ width: "100%", height }} role="img" aria-label={ariaLabel} />;
}

export { echarts };
