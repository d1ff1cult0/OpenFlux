import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { abs, argDeg } from "../learn/physics";
import { dcFlow, fastDecoupled, flows, gaussSeidel, injections, latex, networkOf, newton, parseBuses, problem, suspicious, textOf } from "./steps";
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

describe("the fast decoupled method", () => {
  // Table 2.30 of the notes of B. Das (NPTEL 108107028, module 2, lecture 10). The admittance matrix is printed there;
  // the series admittances are its other elements, and the shunts what is left of the diagonal.
  const Y: [number, number, number, number][] = [
    [1, 2, 1.4006, -5.6022],
    [1, 5, 1.8412, -7.4835],
    [2, 3, 1.8412, -7.4835],
    [3, 4, 1.2584, -7.1309],
    [3, 5, 1.1298, -4.4768],
    [4, 5, 0.9337, -3.7348],
  ];
  const diagonal = [-13.0138, -13.0138, -18.9271, -10.7227, -15.5521];
  const shunts = diagonal.map((d, i) => `${i + 1} 0 ${d - Y.filter(([f, t]) => f === i + 1 || t === i + 1).reduce((sum, l) => sum + l[3], 0)}`).join("\n");
  const lines = parseLines(Y.map((l) => l.join(" ")).join("\n"), { admittance: true });
  const five = problem(lines, parseShunts(shunts), parseBuses("1 slack 1\n2 PV 0.5 1\n3 PV 1 1\n4 PQ -1.15 -0.6\n5 PQ -0.85 -0.4"));
  const near = (values: number[], printed: number[], within: number) => printed.forEach((x, i) => expect(Math.abs(values[i] - x)).toBeLessThan(within));

  it("has the matrices, the first iteration and the answer of published lecture notes", () => {
    const { matrixP, matrixQ, steps, status, angles, sizes } = fastDecoupled(five);
    expect([angles, sizes]).toEqual([[2, 3, 4, 5], [4, 5]]);
    near(matrixP.flat(), [13.0138, -7.4835, 0, 0, -7.4835, 18.9271, -7.1309, -4.4768, 0, -7.1309, 10.7227, -3.7348, 0, -4.4768, -3.7348, 15.5521], 1e-9);
    near(matrixQ.flat(), [10.7227, -3.7348, -3.7348, 15.5521], 1e-9);
    near(steps[0].p!.mismatch, [0.5, 1, -1.15, -0.85], 1e-4);
    near(steps[0].q!.mismatch, [-0.457, -0.257], 1.1e-4);
    near(steps[0].p!.correction, [0.0306, -0.0136, -0.1492, -0.0944], 1e-4);
    near(steps[0].q!.correction, [-0.0528, -0.0292], 1e-4);
    near(steps[1].v.map(abs), [1, 1, 1, 0.9472, 0.9708], 1e-4);
    near(steps[1].p!.mismatch, [-0.0045, -0.0488, 0.0225, 0.0475], 2e-4);
    expect(status).toBe("converged");
    near(steps.at(-1)!.v.map(abs), [1, 1, 1, 0.90594, 0.94397], 2e-5);
    near(steps.at(-1)!.v.map(argDeg), [0, 1.65757, -0.91206, -8.35088, -5.02735], 1e-3);
  });

  it("finds the answer of Newton-Raphson, and in fewer iterations if Q follows P", () => {
    const text = textOf(JSON.parse(file("web/public/cases/pglib_case14_ieee.json")) as NetworkDoc);
    const p = make(text.buses, text.lines, text.shunts);
    const exact = newton(p).steps.at(-1)!.v;
    const both = [false, true].map((inTurn) => fastDecoupled(p, inTurn));
    for (const { steps, status } of both) {
      expect(status).toBe("converged");
      steps.at(-1)!.v.forEach((v, i) => expect(Math.hypot(v.re - exact[i].re, v.im - exact[i].im)).toBeLessThan(1e-7));
    }
    expect(both[1].steps.length).toBeLessThan(both[0].steps.length);
    expect(fastDecoupled(make("1 slack 1\n2 PV 0.5 1", "1 2 0.01 0.1")).status).toBe("converged");
    expect(fastDecoupled(make("1 slack 1\n2 PQ -6 0", "1 2 0 0.1")).status).toBe("not converged");
  });
});

describe("the DC power flow", () => {
  it.each(["of_3bus_xfmr", "pglib_case14_ieee"])("has the angles and flows of PYPOWER for %s", (id) => {
    const net = JSON.parse(file(`web/public/cases/${id}.json`)) as NetworkDoc;
    const { bus, branch } = JSON.parse(file(`validation/references/${id}.json`)).dc;
    const text = textOf(net);
    const [buses, lines] = [parseBuses(text.buses), parseLines(text.lines)];
    const result = dcFlow(lines, parseShunts(text.shunts), buses);
    result.delta.forEach((d, i) => expect((d * 180) / Math.PI).toBeCloseTo(bus.va_deg[i], 8));
    result.flows.forEach((f, k) => expect(f.p * net.base_mva).toBeCloseTo(branch.pf_mw[k], 7));
    expect(result.injection.reduce((a, b) => a + b)).toBeCloseTo(0, 10);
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
