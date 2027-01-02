import { existsSync } from "node:fs";
import path from "node:path";
import katex from "katex";
import { describe, expect, it } from "vitest";
import { factors, transferFlows } from "../engine/factors";
import { prices } from "../engine/lmp";
import { SUBJECTS, TOPICS } from "./practiceTopics";
import { dispatch, parseUnits } from "../engine/economic";
import { fault, faultNetwork, parseMachines, parseTransformers } from "../engine/faults";
import { settled } from "../engine/frequency";
import { synchronous } from "../engine/inductionMotor";
import { lineParameters, type LineGeometry } from "../engine/lineGeometry";
import { lineData, transformerData } from "../engine/parameters";
import { dcFlow, newton, parseBuses, problem } from "../engine/steps";
import { grade } from "../engine/relay";
import { study } from "../engine/swing";
import { circuitAt, impossible, underLoad } from "../engine/transformerTests";
import { degrees, loadOf, sendingEnd, size } from "../engine/transmission";
import { dropOf, longest } from "../engine/voltageDrop";
import { byHand, hang } from "../engine/sagTension";
import { parseLines, ybus } from "../engine/ybus";
import { excitation } from "../engine/generator";
import { abs, argDeg, iBaseKA, polar, pvVoltages, sequence } from "./physics";
import { judge, LAST_SET, lessonOf, practiceSet, problemOf, setOf, type Kind } from "./practice";

const SETS = Array.from({ length: 300 }, (_, i) => i + 1);
/** The numbers in the text of a problem, and its answers: the solver gets only what a student reads. */
const read = (set: number, kind: Kind) => {
  const p = practiceSet(set).find((x) => x.id === kind)!;
  const text = p.text.join(" ").replace(/_\{\d+\}|V_1|V_2|\\theta_2|\^\\circ/g, "");
  return { n: [...text.matchAll(/\d+(?:\.\d+)?/g)].map((m) => Number(m[0])), a: p.ask.map((x) => x.value) };
};
const close = (got: number, want: number) => expect(Math.abs(got - want)).toBeLessThan(1e-7 * Math.max(1, Math.abs(want)));

it("has every kind of problem in one subject", () => {
  expect(SUBJECTS.flatMap((s) => s.kinds).sort()).toEqual(TOPICS.map((t) => t.id).sort());
});

describe("practice problems, solved again by the calculators", () => {
  it("lines and transformers", () => {
    for (const set of SETS) {
      const { n, a } = read(set, "per-unit");
      const [v, km, r, x, s] = n;
      const line = lineData({ sbase: s, v, km, r, x, c: 0, amps: 1, circuits: 1, hz: 50 });
      close(line.r, a[1]);
      close(line.x, a[2]);
      close(line.xOhm / line.x, a[0]);

      const t = read(set, "transformer");
      const [sn, v1, v2, uk, sbase] = t.n;
      const trafo = transformerData({ sbase, sn, vn1: v1, vn2: v2, vb1: v1, vb2: v2, uk, pk: 0, p0: 0, i0: 0, tapPos: 0, tapStep: 0 });
      close(trafo.x, t.a[0]);
      close(trafo.z1Ohm, t.a[1]);
    }
  });

  it("sag of a line, as a catenary that hardly stretches", () => {
    for (const set of SETS) {
      const { n, a } = read(set, "sag");
      const [w, span, h, warmer, alpha] = n;
      const s = hang({ length: span, rise: 0 }, { down: w, side: 0 }, 1000 * h);
      expect(Math.abs(s.sag / a[0] - 1)).toBeLessThan(0.002);
      expect(Math.abs(s.long - a[1])).toBeLessThan(0.002);
      const stiff = byHand(span, { mass: 1, diameter: 1, area: 1000, modulus: 1e7, expansion: alpha }, 1000 * h, w, w, warmer);
      expect(Math.abs(stiff.sag / a[2] - 1)).toBeLessThan(0.002);
    }
  });

  it("transformers from their tests", () => {
    for (const set of SETS) {
      const { n: [kva, high, low, , openP, , shortV, shortI, shortP, , pf], a } = read(set, "transformer-tests");
      // The current of the open-circuit test is not needed, so it is not in the question.
      const t = { kva, high, low, phases: 1 as const, openV: low, openI: openP / low, openP, shortV, shortI, shortP };
      expect(impossible(t)).toBeNull();
      const circuit = circuitAt(t, "high");
      close(circuit.r, a[0]);
      close(circuit.x, a[1]);
      // The current in the question is rounded to 0.01 A, up to 0.2 % off, so the copper losses are too.
      expect(Math.abs(underLoad(t, { share: 1, pf, leading: false }).efficiency - a[2])).toBeLessThan(0.01);
    }
  });

  it("synchronous generators", () => {
    for (const set of SETS) {
      const { text, ask } = practiceSet(set).find((p) => p.id === "synchronous-generator")!;
      const [, mva, pf, x] = text[0].match(/rated (\d+) MVA.*factor ([\d.]+) lagging.*reactance is ([\d.]+) pu/)!.map(Number);
      const at = excitation(pf, Math.sqrt(1 - pf ** 2), 1, x);
      close(at.e, ask[0].value);
      close(at.delta, ask[1].value);
      close((mva * at.e) / x, ask[2].value);
    }
  });

  it("symmetrical components", () => {
    for (const set of SETS) {
      const text = practiceSet(set).find((p) => p.id === "symmetrical-components")!;
      const [ia, za, ib, b, ic, c] = [...text.text[0].matchAll(/-?\d+(?:\.\d+)?/g)].map((m) => Number(m[0]));
      const s = sequence(polar(ia, za), polar(ib, b), polar(ic, c));
      [abs(s.zero), abs(s.pos), abs(s.neg), 3 * abs(s.zero)].forEach((want, i) => close(want, text.ask[i].value));
      // Large enough to answer within the tolerance with rounded steps.
      expect(Math.min(abs(s.zero), abs(s.neg))).toBeGreaterThan(4.99);
    }
  });

  it("generators with droop", () => {
    for (const set of SETS) {
      const { n: [hz, rated1, r1, p1, rated2, r2, p2, change], a } = read(set, "droop");
      const end = settled({ hz, change, damping: 0, inertia: 5, governor: 0.2, turbine: 0.5, units: [{ rated: rated1, output: p1, droop: r1 }, { rated: rated2, output: p2, droop: r2 }] })!;
      expect(end.limited).toEqual([false, false]);
      close(-end.df, a[0]);
      close(p1 + end.more[0], a[1]);
      close(p2 + end.more[1], a[2]);
    }
  });

  it("induction motors", () => {
    for (const set of SETS) {
      const { n: [poles, hz, speed, input, stator, rest], a } = read(set, "induction-motor");
      const sync = synchronous({ hz, poles });
      close((1 - a[0] / 100) * sync, speed);
      // Everything from the grid is lost somewhere or leaves at the shaft.
      close(stator + a[1] + rest + 1000 * a[2], 1000 * input);
      close(a[1] / (1000 * input - stator), a[0] / 100);
      close((a[3] * 2 * Math.PI * speed) / 60, 1000 * a[2]);
      expect(a[0]).toBeGreaterThan(1.5);
      expect(a[0]).toBeLessThan(5.6);
    }
  });

  it("overcurrent relays", () => {
    for (const set of SETS) {
      const { n: [pickup1, tms1, pickup2, fault, margin], a } = read(set, "relay-grading");
      const r = grade({ curve1: "si", curve2: "si", pickup1, tms1, pickup2, fault, margin })!;
      close(r.t1, a[0]);
      close(r.needed, a[1]);
    }
  });

  it("cables of low voltage", () => {
    for (const set of SETS) {
      const { n: [area, amps, length, pf, v, r, x], a } = read(set, "cable-voltage-drop");
      const input = { supply: "three" as const, metal: "cu" as const, v, amps, pf, length, area, celsius: 20, x };
      const d = dropOf(input);
      close(d.r, r);
      close(d.volts, a[0]);
      close(d.percent, a[1]);
      close(longest(input, 3), a[2]);
    }
  });

  it("lines from their geometry", () => {
    for (const set of SETS) {
      const { n: [hz, d, cm, radius, gmr], a } = read(set, "line-geometry");
      const wire = { diameter: 2 * radius, gmr, r: 0 };
      const line = (phases: LineGeometry["phases"]) => lineParameters({ phases, conductor: wire, bundle: 2, spacing: 10 * cm, earthWires: [], earthConductor: wire, hz, soil: 100 });
      const flat = line([{ x: -d, h: 20 }, { x: 0, h: 20 }, { x: d, h: 20 }]);
      close(flat.gmd, a[0]);
      // From Carson's equations with the ground, which cancels in the positive sequence.
      close(flat.z1.im, a[1]);
      // The capacitance of a triangle with the same GMD, far above the ground, from the inverted potential coefficients.
      const h = 1e6;
      close(line([{ x: 0, h }, { x: a[0], h }, { x: a[0] / 2, h: h + (a[0] * Math.sqrt(3)) / 2 }]).c1, a[2]);
    }
  });

  it("three-phase loads and lines", () => {
    for (const set of SETS) {
      const { n: [mw, kv, pf, r], a } = read(set, "current");
      const load = { v: kv, mw, pf, leading: false, km: 1, r, x: 0, b: 0 };
      close(size(loadOf(load).i), a[0]);
      close(Math.abs(loadOf(load).mvar), a[1]);
      const { n: [p, before, after], a: c } = read(set, "compensation");
      const [i1, i2] = [before, after].map((x) => loadOf({ ...load, v: 100, mw: p, pf: x }));
      close(Math.abs(i1.mvar) - Math.abs(i2.mvar), c[0]);
      close(100 * (1 - (size(i2.i) / size(i1.i)) ** 2), c[1]);

      const d = read(set, "voltage-drop");
      const [dr, dx, dmw, dpf, dv] = d.n;
      const start = sendingEnd({ v: dv, mw: dmw, pf: dpf, leading: false, km: 1, r: dr, x: dx, b: 0 }, "short");
      close(size(start.v), d.a[0]);
      close(degrees(start.v), d.a[1]);
      // The losses of the cable, from the power at both ends.
      const cable = sendingEnd(load, "short");
      close((1000 * mw * (100 / cable.efficiency! - 1)), a[2]);
    }
  });

  it("matrices and power flows", () => {
    for (const set of SETS) {
      const p = practiceSet(set);
      const value = (tex: string, of: string) => Number(new RegExp(`${of} = ([\\d.]+)`).exec(tex)![1]);
      const y = p.find((x) => x.id === "y-bus")!;
      const [x12, b12, x13, x23, b23] = [...y.text[0].matchAll(/[xb] = ([\d.]+)/g)].map((m) => Number(m[1]));
      const { matrix } = ybus(parseLines(`1 2 0 ${x12} ${b12}\n1 3 0 ${x13}\n2 3 0 ${x23} ${b23}`));
      close(matrix[1][1].im, y.ask[0].value);
      close(matrix[1][2].im, y.ask[1].value);

      const dc = p.find((x) => x.id === "dc-power-flow")!;
      const [p2, p3] = [...dc.text[0].matchAll(/([\d.]+) MW/g)].map((m) => Number(m[1]));
      const lines = parseLines(["12", "13", "23"].map((k) => `${k[0]} ${k[1]} 0 ${value(dc.text[0], `x_\\{${k}\\}`)}`).join("\n"));
      const flow = dcFlow(lines, [], parseBuses(`1 slack 1\n2 PQ ${-p2 / 100} 0\n3 PQ ${-p3 / 100} 0`));
      [(180 / Math.PI) * flow.delta[1], (180 / Math.PI) * flow.delta[2], 100 * flow.flows[0].p].forEach((got, i) => close(got, dc.ask[i].value));

      const nr = p.find((x) => x.id === "newton-raphson")!;
      const step = newton(problem(parseLines(`1 2 0 ${value(nr.text[0], "x")}`), [], parseBuses(`1 slack 1\n2 PQ ${-value(nr.text[0], "P")} ${-value(nr.text[0], "Q")}`))).steps[1];
      close(argDeg(step.v[1]), nr.ask[0].value);
      close(abs(step.v[1]), nr.ask[1].value);
    }
  });

  it("short circuits", () => {
    for (const set of SETS) {
      const { n: [v1, sk, sn, , v2, uk], a } = read(set, "short-circuit");
      const trafo = transformerData({ sbase: 100, sn, vn1: v1, vn2: v2, vb1: v1, vb2: v2, uk, pk: 0, p0: 0, i0: 0, tapPos: 0, tapStep: 0 });
      const net = faultNetwork(parseMachines(`1 ${100 / sk} ${100 / sk} -`), parseTransformers(`1 2 ${trafo.x} YNd1`));
      const three = fault(net, 2, "3ph");
      close(three.z1.im, a[0]);
      close(abs(three.current[0]) * iBaseKA(v2, 100), a[1]);
      close(abs(three.current[0]) * 100, a[2]);

      const g = practiceSet(set).find((x) => x.id === "ground-fault")!;
      const [x1, x2, x0, xn] = [...g.text[0].matchAll(/X_\w = ([\d.]+)/g)].map((m) => m[1]);
      const machine = faultNetwork(parseMachines(`1 ${x1} ${x2} ${x0} ${xn}`), []);
      const one = fault(machine, 1, "slg");
      close(abs(one.sequence.pos), g.ask[0].value);
      close(abs(one.current[0]), g.ask[1].value);
      close(abs(fault(machine, 1, "3ph").current[0]), g.ask[2].value);
    }
  });

  it("transient stability", () => {
    for (const set of SETS) {
      const { text, ask } = practiceSet(set).find((x) => x.id === "clearing-time")!;
      const [h, pm, pmax] = ["H", "P_m", "P_\\text{max}"].map((k) => Number(text[0].split(`$${k} = `)[1].split("$")[0]));
      const { start, critical } = study({ h, hz: Number(/(\d+) Hz/.exec(text[0])![1]), pm, before: pmax, during: 0, after: pmax });
      if (critical.kind !== "time") throw new Error(`set ${set}: ${critical.kind}`);
      close((start * 180) / Math.PI, ask[0].value);
      close((critical.angle * 180) / Math.PI, ask[1].value);
      close(critical.time, ask[2].value);
    }
  });

  it("has a page for every kind, in the same order", () => {
    expect(TOPICS.map((t) => t.id)).toEqual(practiceSet(1).map((p) => p.id));
    for (const { id, search, method } of TOPICS) {
      expect(problemOf(id, 7)).toEqual(practiceSet(7).find((p) => p.id === id));
      expect(search.length, search).toBeLessThanOrEqual(60);
      for (const text of method) expect(text.split("$").length % 2, text).toBe(1);
    }
  });

  it("prices with a full line", () => {
    for (const set of SETS) {
      const { text, ask } = practiceSet(set).find((x) => x.id === "congestion")!;
      const [cheap, dear] = [...text[0].matchAll(/costs (\d+) €/g)].map((m) => Number(m[1]));
      const [demand, limit] = [Number(/load of (\d+) MW/.exec(text[0])![1]), Number(/carry (\d+) MW/.exec(text[0])![1])];
      const line = (from: number, to: number, most = Infinity) => ({ from, to, x: 0.1, limit: most });
      const r = prices({ lines: [line(1, 2), line(1, 3, limit), line(2, 3)], offers: [{ bus: 1, price: cheap, max: 5000 }, { bus: 2, price: dear, max: 5000 }], loads: [{ bus: 3, mw: demand }] });
      expect(r.output.every((p) => p > 5)).toBe(true);
      close(r.output[0], ask[0].value);
      close(r.price[2], ask[1].value);
      close(r.paid - r.received, ask[2].value);
    }
  });

  it("economic dispatch", () => {
    for (const set of SETS) {
      const { text, ask } = practiceSet(set).find((x) => x.id === "dispatch")!;
      const cost = [...text[0].matchAll(/= ([\d.]+) P_\d \+ ([\d.]+) P/g)].map((m) => `0 ${m[1]} ${m[2]} 0 5000`);
      const r = dispatch(parseUnits(cost.join("\n")), Number(/serve (\d+) MW/.exec(text[0])![1]));
      expect(r.shares.every((s) => s.p > 10)).toBe(true);
      close(r.lambda, ask[0].value);
      close(r.shares[0].p, ask[1].value);
      close(r.shares[1].p, ask[2].value);
    }
  });

  it("security: the limits hold, and a little more breaks one", () => {
    for (const set of SETS) {
      const p = practiceSet(set);
      const n = p.find((x) => x.id === "n-1")!;
      const [xa, xb] = [...n.text[0].matchAll(/x = ([\d.]+)/g)].map((m) => Number(m[1]));
      const ratings = [...n.text[0].matchAll(/([\d.]+) MW/g)].map((m) => Number(m[1]));
      const lines = factors(parseLines(`1 2 0 ${xa}\n1 2 0 ${xb}`), 2);
      const worst = (mw: number, outages: number[]) =>
        Math.max(...outages.flatMap((out) => transferFlows(lines, { from: 1, to: 2, mw, out: out < 0 ? null : out }).map((v, k) => (k === out ? 0 : Math.abs(v!) / ratings[k]))));
      close(100 * Math.abs(transferFlows(lines, { from: 1, to: 2, mw: 1, out: null })[0]!), n.ask[0].value);
      close(worst(n.ask[1].value, [-1]), 1);
      close(worst(n.ask[2].value, [-1, 0, 1]), 1);

      const c = p.find((x) => x.id === "collapse")!;
      const x = Number(/x = ([\d.]+)/.exec(c.text[0])![1]);
      const tan = Math.tan(Math.acos(Number(/power factor of ([\d.]+)/.exec(c.text[0])![1])));
      const [load, v] = [c.ask[0].value / 100, c.ask[1].value];
      expect(pvVoltages(load * 1.000001, x, tan)).toBeNull();
      pvVoltages(load * 0.999999, x, tan)!.forEach((u) => expect(Math.abs(u - v)).toBeLessThan(0.002));
    }
  });
});

describe("a set", () => {
  it("is the same for everybody and differs from the next", () => {
    expect(practiceSet(7)).toEqual(practiceSet(7));
    practiceSet(7).forEach((p, i) => expect(p.text).not.toEqual(practiceSet(8)[i].text));
    expect([undefined, "0", "12", "-3", "99999", ["4"]].map(setOf)).toEqual([1, 1, 12, 1, 1, 1]);
  });

  it("has formulas that parse, chapters that exist, and hints that never meet a right answer", () => {
    for (const set of SETS)
      for (const p of practiceSet(set)) {
        const { href, kind } = lessonOf(p.chapter);
        const file = kind === "page" ? `../app${href}/page.tsx` : `../../../content${href.replace(/\/([^/]+)$/, "/chapters/$1.md")}`;
        expect(existsSync(path.resolve(__dirname, file)), file).toBe(true);
        for (const part of [...p.text, ...p.solution]) {
          expect(part).not.toMatch(/NaN|Infinity|undefined|\+ -|- -/);
          // Only the numbers differ between sets, and rendering is slow.
          if (set > 25) continue;
          for (const [, display, inline] of part.matchAll(/\$\$([\s\S]+?)\$\$|\$([^$]+)\$/g)) katex.renderToString(display ?? inline, { throwOnError: true, strict: "ignore" });
        }
        for (const q of p.ask) {
          // The rounded value in the solution counts as right.
          expect(judge(Number(q.value.toFixed(q.digits)), q), `${set} ${p.id} ${q.label}`).toEqual({ right: true });
        }
      }
  });

  it("accepts the printed resistance of short lines at a high voltage", () => {
    for (let set = 1; set <= LAST_SET; set++) {
      const r = problemOf("per-unit", set).ask[1];
      expect(judge(Number(r.value.toFixed(r.digits)), r), `set ${set}`).toEqual({ right: true });
    }
  });

  it("says more than no: rounding, units and radians", () => {
    const hint = (answer: number, ask: Parameters<typeof judge>[1]) => (judge(answer, ask) as { hint: string }).hint;
    const [b22] = problemOf("y-bus", 1).ask;
    expect(hint(Number(b22.value.toPrecision(3)), b22)).toContain("Keep more digits");
    expect(hint(0.6429, { value: 64.29 })).toContain("factor of 100 off");
    expect(hint(34720, { value: 34.72 })).toContain("factor of 1,000 off");
    expect(hint(0.5236, { value: 30, unit: "°" })).toContain("radians");
    // The mistake itself says more than that the answer is close.
    expect(hint(0.96, { value: 1, traps: [{ value: 0.96, hint: "this one" }] })).toBe("this one");
  });

  it("names a common mistake", () => {
    const [line] = practiceSet(1);
    expect(judge(line.ask[0].value / Math.sqrt(3), line.ask[0])).toMatchObject({ right: false, hint: expect.stringContaining("√3") });
    expect(judge(-5, { value: 5 })).toMatchObject({ hint: expect.stringContaining("sign") });
    expect(judge(7, { value: 5 })).toEqual({ right: false, hint: null });
  });
});
