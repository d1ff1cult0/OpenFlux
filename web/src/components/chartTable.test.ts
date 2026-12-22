import { describe, expect, it } from "vitest";
import { chartTable, formatCell, recordsTable, tableCsv, tableElsewhere, withTable } from "./chartTable";

describe("chart data tables", () => {
  it("merges time series into one row per timestamp in Brussels time", () => {
    const t = chartTable({
      xAxis: { type: "time" },
      yAxis: { type: "value", name: "EUR/MWh" },
      series: [
        { name: "BE", type: "line", data: [["2026-12-01T00:00:00Z", 80], ["2026-12-01T01:00:00Z", 75]] },
        { name: "NL", type: "line", data: [["2026-12-01T01:00:00Z", 70]] },
      ],
    });
    expect(t!.columns).toEqual(["Time (Europe/Brussels)", "BE (EUR/MWh)", "NL (EUR/MWh)"]);
    expect(t!.rows).toEqual([
      ["2026-12-01 01:00", 80, null],
      ["2026-12-01 02:00", 75, 70],
    ]);
  });

  it("uses a category axis, also for horizontal bars", () => {
    const v = chartTable({ xAxis: { type: "category", name: "iteration", data: [0, 1] }, yAxis: { type: "log" }, series: [{ type: "line", data: [1, 1e-9] }] });
    expect(v).toEqual({ columns: ["iteration", "Value"], rows: [["0", 1], ["1", 1e-9]] });
    const h = chartTable({ xAxis: { type: "value", name: "loading (%)" }, yAxis: { type: "category", data: ["1–2"] }, series: [{ type: "bar", data: [{ value: 104 }] }] });
    expect(h).toEqual({ columns: ["", "loading (%)"], rows: [["1–2", 104]] });
  });

  it("lists named points one per row and skips drawing aids", () => {
    const t = chartTable({
      xAxis: { type: "log", name: "buses" },
      yAxis: { type: "log", name: "ms" },
      series: [
        { name: "AC", type: "line", data: [{ value: [14, 0.2], name: "case14" }] },
        { name: "band base", type: "line", tooltip: { show: false }, data: [[14, 1]] },
      ],
    });
    expect(t).toEqual({ columns: ["Series", "Point", "buses", "ms"], rows: [["AC", "case14", 14, 0.2]] });
  });

  it("handles heatmaps, Sankey diagrams and maps", () => {
    const heat = chartTable({ xAxis: { type: "category", data: ["00", "01"] }, yAxis: { type: "category", data: ["d1"] }, series: [{ type: "heatmap", data: [[1, 0, 9]] }] });
    expect(heat!.rows).toEqual([["d1", null, 9]]);
    const sankey = chartTable({ series: [{ type: "sankey", links: [{ source: "Wind", target: "Load", value: 5 }] }] });
    expect(sankey!.rows).toEqual([["Wind", "Load", 5]]);
    const map = chartTable({ series: [{ type: "map", name: "EUR/MWh", data: [{ name: "NL", value: 2 }, { name: "BE", value: 1 }] }] });
    expect(map).toEqual({ columns: ["Area", "EUR/MWh"], rows: [["BE", 1], ["NL", 2]] });
  });

  it("prefers an attached table and can mark one as elsewhere", () => {
    const own = { columns: ["a"], rows: [["x"]] };
    expect(chartTable(withTable({ series: [{ type: "line", data: [1] }] }, own))).toBe(own);
    const none = withTable({ series: [] }, false);
    expect(tableElsewhere(none)).toBe(true);
    expect(Object.keys(none)).toEqual(["series"]); // invisible to ECharts
  });

  it("turns records into a table", () => {
    expect(tableCsv(recordsTable([{ from: 1, in_service: true, loading_percent: null }, { from: 2, in_service: false, loading_percent: 12.5 }]))).toBe(
      "from,in_service,loading_percent\r\n1,true,\r\n2,false,12.5\r\n",
    );
    expect(recordsTable([])).toEqual({ columns: [], rows: [] });
  });
  it("formats cells and writes CSV", () => {
    expect(formatCell(null)).toBe("–");
    expect(formatCell(1234.5678)).toBe("1,234.6");
    expect(formatCell(2e-12)).toBe("2.00e-12");
    expect(tableCsv({ columns: ["a", "b"], rows: [["x, y", null]] })).toBe('a,b\r\n"x, y",\r\n');
  });
});
