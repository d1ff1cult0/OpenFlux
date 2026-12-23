import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { code, linesOf, MAX_BUSES, parseLines, parseShunts, polar, rectangular, ybus, type Complex } from "./ybus";
import type { NetworkDoc } from "./types";

const ROOT = path.resolve(__dirname, "../../..");
const RING = "1 2 0.02 0.08\n1 3 0.02 0.10\n2 3 0.01 0.05";
const times = (a: Complex, b: Complex) => ({ re: a.re * b.re - a.im * b.im, im: a.re * b.im + a.im * b.re });

describe("the admittance matrix", () => {
  it("of three lines is that of the guide, which NumPy calculates", () => {
    const { buses, matrix } = ybus(parseLines(RING));
    expect(buses).toEqual([1, 2, 3]);
    const guide = readFileSync(path.join(ROOT, "content/learn/guides/chapters/three-bus-load-flow.md"), "utf8");
    const printed = [.../```text\n(\[\[[\s\S]*?\]\])\n```/.exec(guide)![1].matchAll(/(-?[\d.]+)\s*([+-][\d.]+)j/g)].map((m) => [Number(m[1]), Number(m[2])]);
    expect(printed).toHaveLength(9);
    matrix.flat().forEach((c, i) => {
      expect(c.re).toBeCloseTo(printed[i][0], 3);
      expect(c.im).toBeCloseTo(printed[i][1], 3);
    });
  });

  it("gives the injections of PYPOWER at its voltages, with taps, charging and a shunt", () => {
    const net = JSON.parse(readFileSync(path.join(ROOT, "web/public/cases/pglib_case14_ieee.json"), "utf8")) as NetworkDoc;
    const { bus } = JSON.parse(readFileSync(path.join(ROOT, "validation/references/pglib_case14_ieee.json"), "utf8")).ac;
    const text = linesOf(net);
    expect(text.shunts).toBe("9  0  0.19");
    const { buses, matrix } = ybus(parseLines(text.lines), parseShunts(text.shunts));
    expect(buses).toEqual(bus.id);
    const v: Complex[] = bus.vm_pu.map((m: number, i: number) => ({ re: m * Math.cos((bus.va_deg[i] * Math.PI) / 180), im: m * Math.sin((bus.va_deg[i] * Math.PI) / 180) }));
    buses.forEach((id, i) => {
      const current = matrix[i].map((y, k) => times(y, v[k])).reduce((a, b) => ({ re: a.re + b.re, im: a.im + b.im }));
      const s = times(v[i], { re: current.re, im: -current.im });
      const load = net.loads.filter((l) => l.bus === id);
      expect(s.re * net.base_mva).toBeCloseTo(bus.pg_mw[i] - load.reduce((t, l) => t + l.p_mw, 0), 4);
      expect(s.im * net.base_mva).toBeCloseTo(bus.qg_mvar[i] - load.reduce((t, l) => t + (l.q_mvar ?? 0), 0), 4);
    });
  });

  it("follows the branch model of the lessons for a tap with a phase shift", () => {
    // y = -j10, t = 1.05 at 30 degrees: -y / conj(t) and -y / t.
    const { matrix } = ybus(parseLines("1 2 0 0.1 0.04 1.05 30"));
    expect(matrix[0][0].im).toBeCloseTo((-10 + 0.02) / 1.05 ** 2, 12);
    expect(matrix[1][1].im).toBeCloseTo(-10 + 0.02, 12);
    expect(matrix[0][1]).toEqual({ re: expect.closeTo(-5 / 1.05, 12), im: expect.closeTo((10 * Math.sqrt(3)) / 2 / 1.05, 12) });
    expect(matrix[1][0]).toEqual({ re: expect.closeTo(5 / 1.05, 12), im: expect.closeTo((10 * Math.sqrt(3)) / 2 / 1.05, 12) });
  });

  it("says what every element is made of", () => {
    const { terms, matrix } = ybus(parseLines(`${RING}\n1 2 0 0.5`), parseShunts("2 0 0.1"));
    expect(terms[1][1].map((t) => t.label)).toEqual(["y of 1–2", "y of 2–3", "y of 1–2", "shunt at bus 2"]);
    expect(terms[0][1].map((t) => t.label)).toEqual(["minus y of 1–2", "minus y of 1–2"]);
    expect(matrix[1][1].im).toBeCloseTo(-30.9955 - 2 + 0.1, 3);
    expect(ybus(parseLines("1 2 0 1\n2 3 0 1")).terms[0][2]).toEqual([]);
  });
});

describe("the text", () => {
  it("can be a table from a file, a spreadsheet or a MATPOWER case", () => {
    const line = { from: 1, to: 2, r: 0.02, x: 0.1, b: 0, tap: 1, shift: 0 };
    for (const text of ["1 2 0.02 0.1", "1,2,0.02,0.1", "1, 2, 0.02, 0.1", "1\t2\t0.02\t0.1", "% from to r x\n1 2 2e-2 .1 % the line\n\n", "[1 2 0.02 0.1];"]) expect(parseLines(text)).toEqual([line]);
    const row = (ratio: number, status: number) => `\t4\t7\t0.0\t0.20912\t0.0\t141\t141\t141\t${ratio}\t0.0\t${status}\t-30.0\t30.0;`;
    expect(parseLines(`${row(0.978, 1)}\n${row(0, 1)}\n${row(1, 0)}`).map((l) => l.tap)).toEqual([0.978, 1]);
  });

  it("can give the charging of one end, and admittances", () => {
    const [plain] = parseLines("1 2 0.02 0.1 0.06 0.98");
    expect(parseLines("1 2 0.02 0.1 0.03 0.98", { half: true })).toEqual([plain]);
    const [{ r, x, b }] = parseLines("1 2 5 -15 0.03", { half: true, admittance: true });
    expect([r, x, b]).toEqual([expect.closeTo(0.02, 12), expect.closeTo(0.06, 12), 0.06]);
    expect(() => parseLines("1 2 0 0", { admittance: true })).toThrow("the admittance is 0");
    // Rows of a MATPOWER case always have r, x and the whole charging.
    const row = "1 2 0.02 0.1 0.06 0 0 0 0 0 1";
    expect(parseLines(row, { half: true, admittance: true })).toEqual(parseLines(row));
  });

  it("is refused with the row that is wrong", () => {
    for (const [text, message] of [
      ["1 2 0,02 0,1", "Row 1: use a point"],
      ["1\t2\t\t0.1\t0.03", "Row 1: column 3 is empty"],
      ["1 2 0.1", "Row 1: give the two buses"],
      ["1 2 0 0.1\n1 2 0 0", "Row 2: r and x are both 0"],
      ["1 1 0 0.1", "starts and ends at bus 1"],
      ["1 2.5 0 0.1", "whole number"],
      ["1 b 0 0.1", '"b" is not a number'],
      ["", "at least one line"],
    ])
      expect(() => parseLines(text)).toThrow(message);
    expect(() => parseShunts("1 2")).toThrow("Shunt 1: give the bus");
    expect(() => ybus(Array.from({ length: MAX_BUSES }, (_, i) => ({ from: i + 1, to: i + 2, r: 0, x: 1, b: 0, tap: 1, shift: 0 })))).toThrow("up to 30 buses");
  });
});

describe("the matrix as text", () => {
  const y = ybus(parseLines("1 2 0 0.1"));
  it("is written as in a book", () => {
    expect(rectangular({ re: -2.9412, im: 11.76471 })).toBe("−2.9412 + j11.7647");
    expect(rectangular({ re: 0, im: -1e-9 })).toBe("0.0000 + j0.0000");
    expect(polar({ re: 0, im: -10 })).toBe("10.0000 ∠ −90.00°");
    expect(polar({ re: 0, im: 0 })).toBe("0.0000 ∠ 0.00°");
  });
  it("can be pasted into other programs", () => {
    expect(code(y, "python")).toContain("    [0.000000-10.000000j, 0.000000+10.000000j],");
    expect(code(y, "matlab")).toContain("    0.000000+10.000000i, 0.000000-10.000000i;");
    expect(code(y, "csv").split("\n")).toEqual(["bus,g_1,b_1,g_2,b_2", "1,0.000000,-10.000000,0.000000,10.000000", "2,0.000000,10.000000,0.000000,-10.000000"]);
    expect(code(y, "latex")).toContain("0.0000 - j10.0000 & 0.0000 + j10.0000 \\\\");
  });
});
