/**
 * The data behind an ECharts option as a plain table: the text alternative
 * for a chart (WCAG 1.1.1). Handles the shapes OpenFlux charts use:
 * category axes (also horizontal bars), time/value/log axes with [x, y]
 * points (merged into one row per x), named points (one row per point),
 * heatmaps, Sankey links and choropleth maps. Series whose tooltip is
 * switched off are drawing aids (band bases, reference lines) and are left
 * out; a chart whose bands matter passes its own table instead.
 */

export type Cell = string | number | null;

export interface ChartTable {
  columns: string[];
  rows: Cell[][];
}

type Obj = Record<string, unknown>;
type Axis = { type?: string; name?: string; data?: unknown[] };

const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const list = <T>(v: T | T[] | undefined): T[] => (v === undefined ? [] : Array.isArray(v) ? v : [v]);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

const BRUSSELS = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Brussels", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });

/** A time-axis key as local Brussels time, YYYY-MM-DD HH:MM. */
export function timeLabel(v: unknown): string {
  const d = typeof v === "number" ? new Date(v) : typeof v === "string" ? new Date(v) : null;
  return d && !Number.isNaN(d.getTime()) ? BRUSSELS.format(d) : String(v);
}

/** Numbers to at most five significant digits; very small or large ones in exponent form. */
export function formatCell(v: Cell): string {
  if (v === null || v === undefined) return "–";
  if (typeof v === "string") return v;
  if (!Number.isFinite(v)) return "–";
  const a = Math.abs(v);
  if (a !== 0 && (a < 1e-3 || a >= 1e9)) return v.toExponential(2);
  return v.toLocaleString("en-GB", { maximumSignificantDigits: 5 });
}

function label(name: unknown, fallback: string): string {
  return typeof name === "string" && name.trim() ? name : fallback;
}

/** Value and optional point name of one data item. */
function point(d: unknown): { value: unknown; name?: string } {
  if (isObj(d)) return { value: d.value, name: typeof d.name === "string" ? d.name : undefined };
  return { value: d };
}

const OWN = Symbol("openflux.chartTable");

/**
 * Attaches an explicit table to an option, for charts that draw derived
 * series (bands as stacked differences) or that already have an equivalent
 * table beside them (false). ECharts never sees the symbol key.
 */
export function withTable<T extends object>(option: T, table: ChartTable | false): T {
  return Object.assign(option, { [OWN]: table });
}

/** True when the option was marked as having its table elsewhere (withTable(option, false)). */
export function tableElsewhere(option: object): boolean {
  return (option as { [OWN]?: unknown })[OWN] === false;
}

export function chartTable(option: Obj): ChartTable | null {
  if (OWN in option) return (option as { [OWN]: ChartTable | false })[OWN] || null;
  const series = list(option.series as Obj | Obj[]).filter((s) => isObj(s) && !(isObj(s.tooltip) && s.tooltip.show === false));
  if (!series.length) return null;
  const xAxes = list(option.xAxis as Axis | Axis[]);
  const yAxes = list(option.yAxis as Axis | Axis[]);
  const first = series[0];

  if (first.type === "sankey") {
    const links = list(first.links as Obj[]).filter(isObj);
    return { columns: ["From", "To", "Value"], rows: links.map((l) => [String(l.source), String(l.target), num(l.value)]) };
  }

  if (first.type === "map") {
    const rows = list(first.data as unknown[]).map((d) => point(d)).map((p) => [p.name ?? "", num(p.value)] as Cell[]);
    rows.sort((a, b) => String(a[0]).localeCompare(String(b[0])));
    return { columns: ["Area", label(first.name, "Value")], rows };
  }

  if (first.type === "heatmap") {
    const xs = (xAxes[0]?.data ?? []).map(String);
    const ys = (yAxes[0]?.data ?? []).map(String);
    if (!xs.length || !ys.length) return null;
    const grid: Cell[][] = ys.map((y) => [y, ...xs.map(() => null as Cell)]);
    for (const d of list(first.data as unknown[])) {
      const v = point(d).value;
      if (Array.isArray(v) && typeof v[0] === "number" && typeof v[1] === "number" && grid[v[1]]) grid[v[1]][v[0] + 1] = num(v[2]);
    }
    return { columns: [label(yAxes[0]?.name, ""), ...xs], rows: grid };
  }

  // Cartesian charts. A category axis (x, or y for horizontal bars) gives the row keys.
  const unit = (s: Obj) => {
    const ax = yAxes[typeof s.yAxisIndex === "number" ? s.yAxisIndex : 0];
    return ax?.type === "category" ? undefined : ax?.name;
  };
  const head = (s: Obj, i: number) => {
    const n = label(s.name, series.length === 1 ? label(unit(s), "Value") : `Series ${i + 1}`);
    const u = unit(s);
    return u && n !== u ? `${n} (${u})` : n;
  };
  const catAxis = xAxes[0]?.type === "category" ? xAxes[0] : yAxes[0]?.type === "category" ? yAxes[0] : undefined;
  if (catAxis?.data) {
    const horizontal = catAxis !== xAxes[0];
    const valueHead = (s: Obj, i: number) => (horizontal ? label(s.name, label(xAxes[0]?.name, `Series ${i + 1}`)) : head(s, i));
    return {
      columns: [label(catAxis.name, ""), ...series.map(valueHead)],
      rows: catAxis.data.map((k, r) => [String(k), ...series.map((s) => num(point(list(s.data as unknown[])[r]).value))]),
    };
  }

  const xAxis = xAxes[0] ?? {};
  const isTime = xAxis.type === "time";
  const xHead = label(xAxis.name, isTime ? "Time (Europe/Brussels)" : "x");
  const pts = series.map((s) =>
    list(s.data as unknown[]).map((d) => {
      const p = point(d);
      const v = Array.isArray(p.value) ? p.value : Array.isArray(d) ? d : [];
      return { x: v[0] as number | string, y: num(v[1]), name: p.name };
    }),
  );
  const named = pts.some((ps) => ps.some((p) => p.name));
  const xCell = (x: number | string): Cell => (isTime ? timeLabel(x) : typeof x === "number" ? x : String(x));

  if (named) {
    const rows: Cell[][] = [];
    series.forEach((s, i) => pts[i].forEach((p) => rows.push([label(s.name, ""), p.name ?? "", xCell(p.x), p.y])));
    return { columns: ["Series", "Point", xHead, label(yAxes[0]?.name, "y")], rows };
  }

  const keys = new Map<string, { sort: number; cell: Cell; vals: Cell[] }>();
  pts.forEach((ps, i) =>
    ps.forEach((p) => {
      if (p.x === undefined || p.x === null) return;
      const sort = isTime ? new Date(p.x).getTime() : Number(p.x);
      const k = String(sort);
      let row = keys.get(k);
      if (!row) keys.set(k, (row = { sort, cell: xCell(p.x), vals: series.map(() => null) }));
      row.vals[i] = p.y;
    }),
  );
  const rows = [...keys.values()].sort((a, b) => a.sort - b.sort).map((r) => [r.cell, ...r.vals]);
  return { columns: [xHead, ...series.map(head)], rows };
}

/** Records with the same fields as a table; the fields of the first one are the columns. */
export function recordsTable(records: readonly object[]): ChartTable {
  const columns = Object.keys(records[0] ?? {});
  return {
    columns,
    rows: records.map((r) => columns.map((c) => {
      const v = (r as Record<string, unknown>)[c];
      return typeof v === "number" || v === null ? v : v === undefined ? null : String(v);
    })),
  };
}

/** RFC 4180 CSV of a table, numbers unformatted. */
export function tableCsv(t: ChartTable): string {
  const q = (c: Cell) => {
    if (c === null) return "";
    const s = String(c);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [t.columns, ...t.rows].map((r) => r.map(q).join(",")).join("\r\n") + "\r\n";
}
