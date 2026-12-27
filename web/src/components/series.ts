import type { Frame } from "@/platform/types";

/** [[timestamp, value], …] pairs for ECharts time axes (nulls become gaps). */
export function pairs(frame: Frame, key: string, scale = 1): [number, number | null][] {
  const s = frame.series.find((x) => x.key === key);
  if (!s) return [];
  return frame.timestamps.map((t, i) => [t, s.values[i] === null ? null : (s.values[i] as number) * scale]);
}

/** Only with data that the browser has fetched: the server is in another time zone. */
export const TZ_NOTE = (() => {
  try {
    return `times in ${Intl.DateTimeFormat().resolvedOptions().timeZone}`;
  } catch {
    return "times in local time";
  }
})();

export function fmtTime(t: number): string {
  return new Date(t).toLocaleString("en-GB", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** Tooltip formatter for multi-series time charts with units. */
export function timeTooltip(unit: string, digits = 1) {
  return (params: unknown) => {
    const ps = params as { value: [number, number | null]; marker: string; seriesName: string }[];
    if (!ps.length) return "";
    const head = `<div style="color:#63676d;margin-bottom:3px">${fmtTime(ps[0].value[0])}</div>`;
    const rows = ps
      .filter((p) => p.value[1] !== null && p.value[1] !== undefined)
      .map(
        (p) =>
          `<div style="display:flex;gap:14px;justify-content:space-between">${p.marker}<span style="flex:1">${p.seriesName}</span><span style="font-family:IBM Plex Mono">${(p.value[1] as number).toLocaleString("en-GB", { maximumFractionDigits: digits })} ${unit}</span></div>`,
      )
      .join("");
    return head + rows;
  };
}

/** The part of a time chart without data, as a grey area with its reason, for `markArea` of a series. */
export function noDataArea(gap: { start: number; end: number } | null, text = "no data\nreceived yet", position = "inside") {
  return (
    gap && {
      silent: true,
      itemStyle: { color: "rgba(91,103,114,0.09)" },
      label: { position, color: "#44505c", fontSize: 11, formatter: text },
      data: [[{ xAxis: gap.start }, { xAxis: gap.end }]],
    }
  );
}
