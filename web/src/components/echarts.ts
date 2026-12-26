/**
 * ECharts with the parts and the theme that the charts use. A quarter of a megabyte: only loadEcharts.ts
 * imports it, when a page has something to draw.
 */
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
import { CanvasRenderer, SVGRenderer } from "echarts/renderers";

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
  SVGRenderer,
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
    axisLabel: { ...AXIS, fontFamily: "IBM Plex Mono", hideOverlap: true },
    splitLine: { lineStyle: { color: "#e6eaee" } },
    nameTextStyle: AXIS,
  },
  timeAxis: {
    axisLine: { lineStyle: { color: "#b9c2cc" } },
    axisTick: { lineStyle: { color: "#b9c2cc" } },
    axisLabel: { ...AXIS, hideOverlap: true },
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

export { echarts };
