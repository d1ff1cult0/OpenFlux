import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import reference from "./factors.reference.json";
import { factors, tableCode, transferFlows } from "./factors";
import type { NetworkDoc } from "./types";
import { linesOf, parseLines, type Line } from "./ybus";

const ROOT = path.resolve(__dirname, "../../..");
const network = (id: string) => JSON.parse(readFileSync(path.join(ROOT, `web/public/cases/${id}.json`), "utf8")) as NetworkDoc;
const lesson = parseLines("1 2 0.01 0.06\n1 3 0.02 0.08\n2 3 0.02 0.12");

/** Largest difference; what has no value must have none in both. */
function difference(a: (number | null)[][], b: (number | null)[][]): number {
  expect(a.map((r) => r.map((v) => v === null))).toEqual(b.map((r) => r.map((v) => v === null)));
  return Math.max(...a.flatMap((r, i) => r.map((v, k) => Math.abs((v ?? 0) - (b[i][k] ?? 0)))));
}

describe("distribution factors", () => {
  it.each(["pglib_case14_ieee", "pglib_case5_pjm"] as const)("of %s are those of pandapower", (id) => {
    const { slack, ptdf, lodf } = reference[id];
    const f = factors(parseLines(linesOf(network(id)).lines), slack);
    expect(difference(f.ptdf, ptdf)).toBeLessThan(1e-7);
    expect(difference(f.lodf, lodf)).toBeLessThan(1e-7);
  });

  it("are those of the lesson on security", () => {
    const f = factors(lesson, 1);
    const text = readFileSync(path.join(ROOT, "content/learn/power-flow-fundamentals/chapters/security.md"), "utf8");
    f.ptdf.forEach((row, k) => expect(text).toContain(`| ${f.names[k].replace("–", "-")} | ${row[1].toFixed(3)} | ${row[2].toFixed(3)} |`));
    // One other path: all of the flow goes there.
    expect(f.lodf[0][1]).toBeCloseTo(1, 12);
    expect(f.lodf[2][1]).toBeCloseTo(1, 12);
  });

  it("do the same for a transfer wherever the slack is", () => {
    const lines = parseLines(linesOf(network("pglib_case14_ieee")).lines);
    const all = [1, 9, null].map((slack) => factors(lines, slack));
    for (const f of all) {
      expect(difference(f.lodf, all[0].lodf)).toBeLessThan(1e-12);
      const flow = transferFlows(f, { from: 2, to: 13, mw: 50, out: 3 });
      transferFlows(all[0], { from: 2, to: 13, mw: 50, out: 3 }).forEach((p, k) => expect(flow[k]).toBeCloseTo(p!, 10));
    }
    // Spread equally, the factors of a line add up to zero.
    all[2].ptdf.forEach((row) => expect(row.reduce((a, b) => a + b)).toBeCloseTo(0, 12));
  });

  it("of an outage give the flows of the network without that line", () => {
    const lines: Line[] = [...parseLines(linesOf(network("pglib_case14_ieee")).lines), ...parseLines("4 5 0 0.2\n9 7 0 0.3 0 0.95")];
    const f = factors(lines, 1);
    const splitting: string[] = [];
    lines.forEach((_, out) => {
      const estimate = transferFlows(f, { from: 1, to: 14, mw: 100, out });
      if (estimate.includes(null)) return void splitting.push(f.names[out]);
      const solved = transferFlows(factors(lines.toSpliced(out, 1), 1), { from: 1, to: 14, mw: 100, out: null }).toSpliced(out, 0, 0);
      solved.forEach((p, k) => expect(estimate[k]).toBeCloseTo(p!, 9));
    });
    // Bus 8 has only this one.
    expect(splitting).toEqual(["7–8"]);
    expect(f.names.slice(-2)).toEqual(["4–5 (2)", "9–7 (2)"]);
  });

  it("need reactances and one network", () => {
    expect(() => factors(parseLines("1 2 0.1 0"), 1)).toThrow("Line 1–2 has x = 0");
    expect(() => factors(parseLines("1 2 0 0.1\n3 4 0 0.1"), 1)).toThrow("Bus 3 is not connected to bus 1");
    expect(() => factors(parseLines("1 2 0 0.1\n1 2 0 -0.1"), 1)).toThrow("cancel");
    expect(() => factors(parseLines(Array.from({ length: 30 }, (_, i) => `${i + 1} ${i + 2} 0 0.1`).join("\n")), 1)).toThrow("up to 30 buses");
  });
});

describe("the code", () => {
  it("has the table, its names and its gaps", () => {
    const f = factors(parseLines("1 2 0 0.1\n2 3 0 0.1\n2 3 0 0.1"), 1);
    const as = (language: Parameters<typeof tableCode>[4]) => tableCode("LODF", f.names, f.names, f.lodf, language);
    expect(as("csv")).toBe("line,1-2,2-3,2-3 (2)\n1-2,,0.000000,0.000000\n2-3,,-1.000000,1.000000\n2-3 (2),,1.000000,-1.000000");
    expect(as("python")).toContain("    [np.nan, 0.000000, 0.000000],");
    expect(as("matlab")).toContain("    NaN, -1.000000, 1.000000;");
    expect(as("latex")).toContain("  2--3 & -- & $-1.0000$ & $1.0000$ \\\\");
    expect(tableCode("PTDF", f.names, f.buses, f.ptdf, "python")).toContain("# Rows: lines 1-2, 2-3, 2-3 (2). Columns: buses 1, 2, 3");
  });
});
