import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { abs, argDeg } from "../learn/physics";
import { flows, gaussSeidel, injections, latex, networkOf, newton, parseBuses, problem, suspicious, textOf } from "./steps";
import type { NetworkDoc } from "./types";
import { parseLines, parseShunts } from "./ybus";

const ROOT = path.resolve(__dirname, "../../..");
const file = (name: string) => readFileSync(path.join(ROOT, name), "utf8");
const make = (buses: string, lines: string, shunts = "") => problem(parseLines(lines), parseShunts(shunts), parseBuses(buses));
const GUIDE = { buses: "1 slack 1.04\n2 PV 0.8 1.02\n3 PQ -1.5 -0.6", lines: "1 2 0.02 0.08\n1 3 0.02 0.10\n2 3 0.01 0.05" };
const guide = file("content/learn/guides/chapters/three-bus-load-flow.md");
const numbers = (text: string) => [...text.matchAll(/-?\d+(?:\.\d+)?(?:e[+-]\d+)?/g)].map((m) => Number(m[0]));

describe("Newton-Raphson, step by step", () => {
  const result = newton(make(GUIDE.buses, GUIDE.lines));

  it("has the mismatch, Jacobian and correction that the 3-bus guide prints", () => {
    const [first] = result.steps;
    numbers(/P2, P3, Q3 missing: \[(.*)\]/.exec(guide)![1]).forEach((x, i) => expect(first.mismatch[i]).toBeCloseTo(x, 4));
    const printed = numbers(/(\[\[ 32\.0954[\s\S]*?\]\])/.exec(guide)![1]);
    expect(printed).toHaveLength(9);
    first.jacobian!.flat().forEach((x, i) => expect(x).toBeCloseTo(printed[i], 3));
    numbers(/V3 in pu: \[(.*)\]/.exec(guide)![1]).forEach((x, i) => expect(first.correction![i]).toBeCloseTo(x, 4));
    expect(result.unknowns).toEqual([{ of: "angle", bus: 2 }, { of: "angle", bus: 3 }, { of: "size", bus: 3 }]);
  });

  it("has its table of iterations", () => {
    const rows = guide.split("largest mismatch\n")[1].split("```")[0].trim().split("\n").map(numbers);
    expect(rows).toHaveLength(4);
    expect(result.steps).toHaveLength(4);
    expect(result.status).toBe("converged");
    rows.forEach(([k, d2, d3, v3, mismatch]) => {
      const { v, mismatch: m } = result.steps[k];
      expect(argDeg(v[1])).toBeCloseTo(d2, 4);
      expect(argDeg(v[2])).toBeCloseTo(d3, 4);
      expect(abs(v[2])).toBeCloseTo(v3, 5);
      expect(Math.max(...m.map(Math.abs)) / mismatch).toBeCloseTo(1, 1);
    });
  });

  it("has the iteration of the lesson, with a transformer and line charging", () => {
    const text = textOf(JSON.parse(file("web/public/cases/of_3bus_xfmr.json")) as NetworkDoc);
    expect(text.buses).toBe("1  slack  1.02\n2  PV  0.4  1.01\n3  PQ  -1.2  -0.4");
    const lesson = newton(make(text.buses, text.lines, text.shunts));
    const { jacobian, mismatch, correction } = lesson.steps[0];
    // Printed there with two and four decimals, with a negated mismatch.
    [23.37, -7.92, -1.98, -7.92, 20.84, 2.28, 1.98, -3.24, 19.5].forEach((x, i) => expect(Math.abs(jacobian!.flat()[i] - x)).toBeLessThan(0.0051));
    [0.4307, -0.7169, 0.2704].forEach((x, i) => expect(Math.abs(mismatch[i] - x)).toBeLessThan(0.00011));
    [0.0082, -0.0321, 0.0077].forEach((x, i) => expect(Math.abs(correction![i] - x)).toBeLessThan(0.00011));
  });

  it("goes the same way with the relative voltage as unknown", () => {
    const relative = newton(make(GUIDE.buses, GUIDE.lines), true);
    expect(relative.status).toBe("converged");
    relative.steps.forEach((s, k) => s.v.forEach((v, i) => expect(abs(v)).toBeCloseTo(abs(result.steps[k].v[i]), 10)));
    // At the second iteration V3 is not 1 any more, so the column differs by that factor.
    expect(relative.steps[1].jacobian![2][2] / result.steps[1].jacobian![2][2]).toBeCloseTo(abs(result.steps[1].v[2]), 10);
  });

  it("finds the voltages of PYPOWER for the IEEE 14-bus system, as Gauss-Seidel does", () => {
    const text = textOf(JSON.parse(file("web/public/cases/pglib_case14_ieee.json")) as NetworkDoc);
    const { bus } = JSON.parse(file("validation/references/pglib_case14_ieee.json")).ac;
    const p = make(text.buses, text.lines, text.shunts);
    for (const { status, steps } of [newton(p), gaussSeidel(p, 1.6)]) {
      expect(status).toBe("converged");
      steps.at(-1)!.v.forEach((v, i) => {
        expect(abs(v)).toBeCloseTo(bus.vm_pu[i], 6);
        expect(argDeg(v)).toBeCloseTo(bus.va_deg[i], 5);
      });
    }
  });

  it("says when there is no solution", () => {
    const heavy = make("1 slack 1\n2 PQ -6 0", "1 2 0 0.1");
    expect(newton(heavy).status).toBe("not converged");
    expect(gaussSeidel(heavy).status).toBe("not converged");
    // 1 pu of load over x = 0.1: V = 1 at no load, and half of it at the nose, 5 pu.
    expect(newton(make("1 slack 1\n2 PQ -4.9 0", "1 2 0 0.1")).status).toBe("converged");
  });
});

describe("Gauss-Seidel, sweep by sweep", () => {
  it("has the first sweeps of the 3-bus guide", () => {
    const { steps, status } = gaussSeidel(make(GUIDE.buses, GUIDE.lines));
    expect(status).toBe("converged");
    for (const m of guide.matchAll(/^ +([123]): d2 = (.*), d3 = (.*), V3 = (.*)$/gm)) {
      const [k, d2, d3, v3] = m.slice(1).map(Number);
      expect(argDeg(steps[k].v[1])).toBeCloseTo(d2, 4);
      expect(argDeg(steps[k].v[2])).toBeCloseTo(d3, 4);
      expect(abs(steps[k].v[2])).toBeCloseTo(v3, 5);
    }
    expect(abs(steps[1].updates[0].v)).toBeCloseTo(1.02, 12);
    expect(abs(steps[1].updates[0].formula)).not.toBeCloseTo(1.02, 4);
  });
});

describe("the answer", () => {
  it("has the flows and losses of the guide", () => {
    const lines = parseLines(GUIDE.lines);
    const p = make(GUIDE.buses, GUIDE.lines);
    const v = newton(p).steps.at(-1)!.v;
    const all = flows(lines, p.buses, v);
    const printed = [...guide.matchAll(/^line \d-\d: (.*)j in at bus \d, losses (.*)$/gm)].map((m) => [...numbers(m[1].replace("+", " ")), Number(m[2])]);
    expect(printed).toHaveLength(3);
    printed.forEach(([re, im, loss], k) => {
      expect(all[k].from.re).toBeCloseTo(re, 4);
      expect(all[k].from.im).toBeCloseTo(im, 4);
      expect(all[k].from.re + all[k].to.re).toBeCloseTo(loss, 4);
    });
    const s = injections(p.y, v);
    expect(s.reduce((sum, x) => sum + x.re, 0)).toBeCloseTo(all.reduce((sum, f) => sum + f.from.re + f.to.re, 0), 10);
  });

  it("can go to the workbench and come back", () => {
    const [buses, lines] = [parseBuses(GUIDE.buses), parseLines(GUIDE.lines)];
    const text = textOf(networkOf(lines, parseShunts("3 0 0.1"), buses));
    expect(parseBuses(text.buses)).toEqual(buses);
    expect(parseLines(text.lines)).toEqual(lines);
    expect(text.shunts).toBe("3  0  0.1");
  });

  it("can go into a report", () => {
    const result = newton(make(GUIDE.buses, GUIDE.lines));
    expect(latex(result, 0, false)).toContain("    32.0954 & -19.6154 & -3.9231 \\\\");
    expect(latex(result, 0, true)).toContain("\\Delta V_{3}/V_{3}");
    expect(latex(result, 3, false)).toBe("");
  });
});

describe("what is wrong in the input", () => {
  it("is not the angle 0 of a slack bus, or one line of MATLAB", () => {
    expect(parseBuses("[1 slack 1.04 0; 2 PQ \u22120.5 \u22120.2]")).toEqual(parseBuses("1 slack 1.04\n2 PQ -0.5 -0.2"));
  });
  it("shows in a voltage that no network runs at", () => {
    const p = make("1 slack 1.04\n2 PQ -0.5 -0.2", "1 2 0 0.1");
    expect(suspicious(p.buses, newton(p).steps.at(-1)!.v)).toBeUndefined();
    expect(suspicious(p.buses, [{ re: 1.04, im: 0 }, { re: 0.05, im: -0.05 }])?.id).toBe(2);
  });
  it.each([
    ["1 slack 1\n2 PQ -0,5 -0.2", "1 2 0 0.1", "Bus row 2: use a point"],
    ["1 slack 1\n2 PQ -0.5 x", "1 2 0 0.1", 'Bus row 2: "x" is not a number'],
    ["1 slack 110\n2 PQ -50 -20", "1 2 12 45", "divide kV by the base voltage"],
    ["1 slack 1\n2 PV 1 0.2", "1 2 0 0.1", "The order is P and then the voltage"],
    ["1 slack 1 5\n2 PQ -0.5 -0.2", "1 2 0 0.1", "the angle of the slack bus is 0"],
    ["1 slack 1\n2 PQ -0.5 -0.2\n3 PV 0.5 1\n4 PQ -0.5 -0.1", "1 2 0 0.1\n3 4 0 0.1", "Bus 3 is not connected to bus 1"],
    ["1 slack 1\n2 load -0.5 -0.2", "1 2 0 0.1", "slack, PV or PQ"],
    ["1 slack 1\n2 PV 0.5", "1 2 0 0.1", "a PV bus needs P and the voltage, and there is 1 number"],
    ["1 PQ 1 0\n2 PQ -0.5 -0.2", "1 2 0 0.1", "One bus must be the slack"],
    ["1 slack 1\n1 PQ -0.5 -0.2", "1 2 0 0.1", "Bus 1 is in the list twice"],
    ["1 slack 1\n2 PQ -0.5 -0.2", "1 3 0 0.1", "at bus 3, but that bus is not in the list"],
    ["1 slack 1\n2 PQ -0.5 -0.2\n3 PQ 0 0", "1 2 0 0.1", "No line goes to bus 3"],
  ])("%j", (buses, lines, message) => {
    expect(() => make(buses, lines)).toThrow(message);
  });
});
