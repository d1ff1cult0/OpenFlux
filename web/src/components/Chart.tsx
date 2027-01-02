"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { chartTable, formatCell, tableCsv, tableElsewhere, withTable, type ChartTable } from "./chartTable";
import { creditText, finishSvg, svgToPng } from "./chartImage";
import { download } from "@/engine/client";
import type { Provenance } from "@/platform/types";
import type { ECharts, EChartsCoreOption } from "echarts/core";
import { loadEcharts } from "./loadEcharts";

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
  /** Where the data comes from, for the credit line of a saved figure. */
  credit?: Provenance[] | string;
}

const MAX_ROWS = 1000;

const fileName = (caption: string) => caption.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "chart";

/** The chart as it is on the screen, with the selected series and range, as an SVG document. */
function chartSvg(echarts: Awaited<ReturnType<typeof loadEcharts>>, live: ECharts, option: EChartsCoreOption, description: string, credit: string) {
  const [width, height] = [live.getWidth(), live.getHeight()];
  const state = live.getOption() as { legend?: { selected?: object }[]; dataZoom?: { type: string; start: number; end: number }[] };
  const off = echarts.init(null, "openflux", { renderer: "svg", ssr: true, width, height });
  try {
    off.setOption({ ...option, animation: false });
    off.setOption({
      ...(state.legend?.length ? { legend: state.legend.map((l) => ({ selected: l.selected })) } : {}),
      // The slider is a control, not part of the figure.
      ...(state.dataZoom?.length ? { dataZoom: state.dataZoom.map((z) => ({ start: z.start, end: z.end, ...(z.type === "slider" ? { show: false } : {}) })) } : {}),
    });
    return { width, ...finishSvg(off.renderToSVGString(), width, height, description, credit) };
  } finally {
    off.dispose();
  }
}

function ChartData({ caption, get }: { caption: string; get: () => ChartTable | null }) {
  const [open, setOpen] = useState(false);
  const t = useMemo(() => (open ? get() : null), [open, get]);
  const save = () => {
    if (!t) return;
    download(`${fileName(caption)}.csv`, tableCsv(t), "text/csv");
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
            <button type="button" className="linklike" onClick={save}>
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

export function Chart({ option, height = 300, ariaLabel, onEvent, className, table, credit }: ChartProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [chart, setChart] = useState<ECharts | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const at = ref.current;
    if (!at) return;
    let stop: (() => void) | null = null;
    let gone = false;
    let library: Awaited<ReturnType<typeof loadEcharts>> | null = null;
    const start = () => {
      if (gone || stop || !library) return null;
      const c = library.init(at, "openflux", { renderer: "canvas" });
      const ro = new ResizeObserver(() => c.resize());
      ro.observe(at);
      // ECharts takes every turn of the wheel over a chart that can zoom. Only with Ctrl, which is
      // also what a pinch on a trackpad sends, is it meant for the chart; without, for the page.
      const wheel = (e: Event) => !(e as WheelEvent).ctrlKey && e.stopPropagation();
      const wheels = ["wheel", "mousewheel"];
      for (const name of wheels) at.addEventListener(name, wheel, { capture: true, passive: true });
      stop = () => {
        for (const name of wheels) at.removeEventListener(name, wheel, { capture: true });
        ro.disconnect();
        c.dispose();
      };
      return c;
    };
    // Drawing takes a phone a noticeable moment, so a chart waits until it is about to come into view.
    let near = false;
    const show = () => {
      const c = near ? start() : null;
      if (c) setChart(c);
    };
    const io = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        near = true;
        io.disconnect();
        show();
      },
      { rootMargin: "600px 0px" },
    );
    io.observe(at);
    // Paper has no scrolling: draw what is left at once.
    const print = () => {
      const c = start();
      if (!c) return;
      flushSync(() => setChart(c));
      c.getZr().flush();
    };
    window.addEventListener("beforeprint", print);
    loadEcharts().then(
      (echarts) => {
        library = echarts;
        show();
      },
      () => !gone && setFailed(true),
    );
    return () => {
      gone = true;
      io.disconnect();
      window.removeEventListener("beforeprint", print);
      stop?.();
      setChart(null);
    };
  }, []);

  useEffect(() => {
    chart?.setOption({ aria: { enabled: true, label: { description: ariaLabel } }, ...option }, { notMerge: true });
  }, [chart, option, ariaLabel]);

  useEffect(() => {
    const c = chart;
    if (!c || !onEvent) return;
    for (const [name, fn] of Object.entries(onEvent)) c.on(name, fn);
    return () => {
      for (const name of Object.keys(onEvent)) c.off(name);
    };
  }, [chart, onEvent]);

  const getTable = useMemo(() => (table === false || tableElsewhere(option) ? null : () => table || chartTable(option as Record<string, unknown>)), [option, table]);
  const chartEl = <div ref={ref} className={className ? `chart-canvas ${className}` : "chart-canvas"} style={{ width: "100%", height }} role="img" aria-label={ariaLabel} />;
  const saveFigure = async (format: "svg" | "png") => {
    if (!chart) return;
    const { svg, width, height: total } = chartSvg(await loadEcharts(), chart, option, ariaLabel, creditText(credit));
    if (format === "svg") download(`${fileName(ariaLabel)}.svg`, svg, "image/svg+xml");
    else download(`${fileName(ariaLabel)}.png`, await svgToPng(svg, width, total), "image/png");
  };
  return (
    <>
      {chartEl}
      {failed && <p role="alert">The chart could not be loaded. Reload the page to try again; its numbers are in the table.</p>}
      <div className="chart-foot">
        <div className="chart-save" role="group" aria-label={`Save figure: ${ariaLabel}`}>
          Save figure
          <button type="button" className="linklike" onClick={() => saveFigure("svg")}>
            SVG
          </button>
          <button type="button" className="linklike" onClick={() => saveFigure("png")}>
            PNG
          </button>
        </div>
        {getTable && <ChartData caption={ariaLabel} get={getTable} />}
      </div>
    </>
  );
}

export { withTable };
