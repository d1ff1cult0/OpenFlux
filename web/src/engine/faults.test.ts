import { describe, expect, it } from "vitest";
import { abs, add, argDeg, c, div, mul, polar, scale, sub, type C } from "../learn/physics";
import { fault, faultNetwork, FAULTS, parseFaultLines, parseMachines, parseTransformers, type FaultKind } from "./faults";

const network = (machines: string, transformers: string, lines: string) => faultNetwork(parseMachines(machines), [...parseTransformers(transformers), ...parseFaultLines(lines)]);

// Two generators behind transformers, the second with a delta winding, and a triangle of lines.
const BOOK = network("4 0.15 0.15 0.05 0.0833333333333333\n5 0.15 0.15 0.05 0.0833333333333333", "4 1 0.1 YNyn0\n5 2 0.1 Dyn", "1 2 0.125 0.3\n1 3 0.15 0.35\n2 3 0.25 0.7125");

/**
 * The same networks with three phases: windings with their connections, neutrals as nodes, the fault as an
 * impedance between wires. Nothing here uses a sequence network, except that the book gives machines and lines as such.
 */
function threePhases(spec: { machines: [bus: number, x1: number, x2: number, x0: number, xn: number | null, angle: number][]; transformers: [from: number, to: number, x: number, group: keyof typeof LEGS, xn?: number][]; lines: [from: number, to: number, z1: C, z0: C][] }, bus: number, kind: FaultKind, zf: C) {
  const names: string[] = [];
  /** Wires that are one: solid connections are exact. Ground is node -1 and has no equation. */
  const same = new Map<string, string>();
  const solid = abs(zf) === 0;
  const join = (p: string, other = "ground") => same.set(p.length === 1 ? `${bus}${p}` : p, other.length === 1 ? `${bus}${other}` : other);
  if (kind === "3ph" && solid) ["a", "b", "c"].forEach((p) => join(p));
  if (kind === "slg" && solid) join("a");
  if (kind === "dlg" && solid) join("b");
  if (kind === "dlg" || (kind === "ll" && solid)) join("c", "b");
  spec.machines.forEach(([b, , , , xn]) => xn === 0 && join(`n${b}`));
  spec.transformers.forEach(([, , , , xn = 0], i) => xn === 0 && ["p", "s"].forEach((side) => join(`m${i}${side}`)));
  const at = (name: string): number => {
    const other = same.get(name);
    if (other) return at(other);
    if (name === "ground") return -1;
    return names.includes(name) ? names.indexOf(name) : names.push(name) - 1;
  };
  const entries: [number, number, C][] = [];
  const injected: [number, C][] = [];
  /** A block y between sets of terminals; a terminal is a list of nodes with weights, and ground is left out. */
  type Terminal = [string, number][];
  const connect = (ends: Terminal[], y: C[][]) =>
    ends.forEach((p, i) => ends.forEach((q, k) => p.forEach(([a, wa]) => q.forEach(([b, wb]) => entries.push([at(a), at(b), scale(y[i][k], wa * wb)])))));
  const one = (a: Terminal, y: C) => connect([a], [[y]]);
  const P = ["a", "b", "c"];
  const turn = polar(1, 120);
  const turns = [c(1), mul(turn, turn), turn];
  const phaseMatrix = (y0: C, y1: C, y2: C) => P.map((_, i) => P.map((_, k) => scale(add(y0, add(mul(y1, turns[(i - k + 3) % 3]), mul(y2, turns[(k - i + 3) % 3]))), 1 / 3)));
  const inv = (z: C) => div(c(1), z);

  for (const [b, x1, x2, x0, xn, angle] of spec.machines) {
    const y = phaseMatrix(inv(c(0, x0)), inv(c(0, x1)), inv(c(0, x2)));
    const n = `n${b}`;
    const ends = P.map((p): Terminal => [[`${b}${p}`, 1], [n, -1]]);
    connect(ends, y);
    const e = turns.map((t) => mul(t, polar(1, angle)));
    y.forEach((row, i) => {
      const j = row.reduce((sum, v, k) => add(sum, mul(v, e[k])), c(0));
      injected.push([at(`${b}${P[i]}`), j], [at(n), scale(j, -1)]);
    });
    if (xn) one([[n, 1]], inv(c(0, xn)));
  }
  spec.transformers.forEach(([f, t, x, group, xn = 0], index) => {
    const y = inv(c(0, x));
    LEGS[group](f, t, `m${index}`).forEach(([primary, secondary]) => connect([primary, secondary], [[y, scale(y, -1)], [scale(y, -1), y]]));
    for (const side of ["p", "s"]) if (xn && names.includes(`m${index}${side}`)) one([[`m${index}${side}`, 1]], inv(c(0, xn)));
  });
  for (const [f, t, z1, z0] of spec.lines) connect(P.map((p): Terminal => [[`${f}${p}`, 1], [`${t}${p}`, -1]]), phaseMatrix(inv(z0), inv(z1), inv(z1)));

  if (!solid) {
    const wire = inv(zf);
    if (kind === "3ph") P.forEach((p) => one([[`${bus}${p}`, 1]], wire));
    if (kind === "slg") one([[`${bus}a`, 1]], wire);
    if (kind === "ll") one([[`${bus}b`, 1], [`${bus}c`, -1]], wire);
    if (kind === "dlg") one([[`${bus}b`, 1]], wire);
  }
  // The same capacitance-like admittance on every wire holds parts that float; it is too small to matter elsewhere.
  for (const b of new Set([...spec.machines.map((m) => m[0]), ...spec.transformers.flatMap((x) => [x[0], x[1]]), ...spec.lines.flatMap((x) => [x[0], x[1]])]))
    P.forEach((p) => one([[`${b}${p}`, 1]], c(0, 1e-7)));
  // Neutrals that nothing else holds.
  names.forEach((name, i) => /^[nm]/.test(name) && entries.push([i, i, c(0, 1e-12)]));

  const n = names.length;
  const m = Array.from({ length: n }, () => Array.from({ length: n + 1 }, () => c(0)));
  for (const [i, k, y] of entries) if (i >= 0 && k >= 0) m[i][k] = add(m[i][k], y);
  for (const [i, j] of injected) if (i >= 0) m[i][n] = add(m[i][n], j);
  for (let k = 0; k < n; k++) {
    const best = m.reduce((b, row, i) => (i >= k && abs(row[k]) > abs(m[b][k]) ? i : b), k);
    [m[k], m[best]] = [m[best], m[k]];
    for (let i = 0; i < n; i++) if (i !== k && abs(m[i][k])) {
      const g = div(m[i][k], m[k][k]);
      for (let j = k; j <= n; j++) m[i][j] = sub(m[i][j], mul(g, m[k][j]));
    }
  }
  return (b: number) => P.map((p) => at(`${b}${p}`)).map((i) => (i < 0 ? c(0) : div(m[i][n], m[i][i])));
}

type Legs = (f: number, t: number, id: string) => [[string, number][], [string, number][]][];
const R3 = 1 / Math.sqrt(3);
const star = (b: number, p: string, neutral: string): [string, number][] => [[`${b}${p}`, 1], [neutral, -1]];
const delta = (b: number, p: string, q: string): [string, number][] => [[`${b}${p}`, R3], [`${b}${q}`, -R3]];
const NEXT: Record<string, string> = { a: "b", b: "c", c: "a" };
const LAST: Record<string, string> = { a: "c", b: "a", c: "b" };
const legs = (make: (p: string) => [[string, number][], [string, number][]]) => ["a", "b", "c"].map(make);
/** Which wires every winding is between. */
const LEGS = {
  YNyn0: (f, t, id) => legs((p) => [star(f, p, `${id}p`), star(t, p, `${id}s`)]),
  // The delta winding on the leg of phase A is between a and b, so a lags A by 30 degrees.
  YNd1: (f, t, id) => legs((p) => [star(f, p, `${id}p`), delta(t, p, NEXT[p])]),
  YNd11: (f, t, id) => legs((p) => [star(f, p, `${id}p`), delta(t, p, LAST[p])]),
  Dyn1: (f, t, id) => legs((p) => [delta(f, p, LAST[p]), star(t, p, `${id}s`)]),
  Dyn11: (f, t, id) => legs((p) => [delta(f, p, NEXT[p]), star(t, p, `${id}s`)]),
  // Its neutrals float: nothing connects them to ground.
  Yd1: (f, t, id) => legs((p) => [star(f, p, `${id}float`), delta(t, p, NEXT[p])]),
} satisfies Record<string, Legs>;

describe("short circuits", () => {
  it("gives the values of a worked example in the books", () => {
    const zf = c(0, 0.1);
    const at3 = (kind: FaultKind) => fault(BOOK, 3, kind, zf);
    const r = at3("3ph");
    expect(r.z1.im).toBeCloseTo(0.22, 6);
    expect(r.z0!.im).toBeCloseTo(0.35, 6);
    expect(abs(r.current[0])).toBeCloseTo(3.125, 4);
    expect(abs(at3("slg").current[0])).toBeCloseTo(2.7523, 4);
    expect(abs(at3("ll").current[1])).toBeCloseTo(3.2075, 4);
    expect(abs(at3("dlg").sequence.pos)).toBeCloseTo(2.6017, 4);
    expect(abs(at3("dlg").current[1])).toBeCloseTo(4.0583, 4);
    expect(argDeg(at3("dlg").current[1])).toBeCloseTo(165.93, 2);
  });

  const cases = [
    {
      name: "generators, star-delta transformers and lines",
      net: network("1 0.15 0.17 0.05 0.02\n6 0.2 0.21 0.1", "1 2 0.1 Dyn11 0.03\n5 6 0.12 YNd1\n4 3 0.08 YNyn0", "2 3 0.02 0.1 0.06 0.3\n3 5 0.01 0.12 0.04 0.35\n2 5 0.2 0.5"),
      spec: {
        // Bus 2 to 5 are at the same angle; Dyn11 puts bus 1 30 degrees behind them, and YNd1 bus 6 too.
        machines: [[1, 0.15, 0.17, 0.05, 0.02, -30], [6, 0.2, 0.21, 0.1, 0, -30]] as [number, number, number, number, number | null, number][],
        transformers: [[1, 2, 0.1, "Dyn11", 0.03], [5, 6, 0.12, "YNd1"], [4, 3, 0.08, "YNyn0"]] as [number, number, number, keyof typeof LEGS, number?][],
        lines: [[2, 3, c(0.02, 0.1), c(0.06, 0.3)], [3, 5, c(0.01, 0.12), c(0.04, 0.35)], [2, 5, c(0, 0.2), c(0, 0.5)]] as [number, number, C, C][],
      },
      ahead: { 1: 30, 2: 0, 3: 0, 4: 0, 5: 0, 6: 30 } as Record<number, number>,
      buses: [1, 2, 3, 4, 5, 6],
    },
    {
      name: "parts without a path to ground",
      net: network("1 0.1 0.12 -", "1 2 0.1 Dyn1\n2 3 0.1 YNd11\n3 4 0.15 Yd1", "4 5 0.1 0.3"),
      spec: {
        machines: [[1, 0.1, 0.12, 0.05, null, 0]] as [number, number, number, number, number | null, number][],
        transformers: [[1, 2, 0.1, "Dyn1"], [2, 3, 0.1, "YNd11"], [3, 4, 0.15, "Yd1"]] as [number, number, number, keyof typeof LEGS, number?][],
        lines: [[4, 5, c(0, 0.1), c(0, 0.3)]] as [number, number, C, C][],
      },
      // Bus 2 lags bus 1 by 30 degrees, 3 leads 2 by 30, and 4 and 5 lag 3 by 30.
      ahead: { 1: 0, 2: 30, 3: 0, 4: 30, 5: 30 } as Record<number, number>,
      buses: [1, 2, 3, 4, 5],
    },
  ];
  for (const { name, net, spec, ahead, buses } of cases)
    it(`agrees with a network of three phases: ${name}`, () => {
      for (const bus of buses)
        for (const { kind } of FAULTS)
          for (const zf of [c(0), c(0.03, 0.05)]) {
            const r = fault(net, bus, kind, zf);
            // The page puts phase a of the faulted bus at 0 before the fault.
            const turned = { ...spec, machines: spec.machines.map((m) => [...m.slice(0, 5), m[5] + ahead[bus]]) as typeof spec.machines };
            const v = threePhases(turned, bus, kind, zf);
            for (const { bus: b, v: mine } of r.voltages) v(b).forEach((u, p) => expect(abs(sub(u, mine[p])), `${kind} at ${bus}, bus ${b}, phase ${p}`).toBeLessThan(2e-6));
          }
    });

  it("has currents that add up at every bus, also behind transformers", () => {
    for (const { net, buses } of cases)
      for (const bus of buses)
        for (const { kind } of FAULTS) {
          const r = fault(net, bus, kind, c(0.01, 0.02));
          for (const b of buses)
            [0, 1, 2].forEach((p) => {
              let sum = b === bus ? scale(r.current[p], -1) : c(0);
              for (const m of r.machines) if (m.bus === b) sum = add(sum, m.i[p]);
              for (const x of r.branches) {
                if (x.from === b) sum = sub(sum, x.at[0][p]);
                if (x.to === b) sum = add(sum, x.at[1][p]);
              }
              expect(abs(sum)).toBeLessThan(1e-9);
            });
        }
  });

  it("has no current to ground without a path", () => {
    const r = fault(cases[1].net, 5, "slg");
    expect(r.z0).toBeNull();
    expect(abs(r.current[0])).toBe(0);
    // The phases that are not in the fault rise to the line voltage.
    expect(abs(r.voltages[4].v[0])).toBeCloseTo(0, 9);
    expect(abs(r.voltages[4].v[1])).toBeCloseTo(Math.sqrt(3), 9);
  });

  it("says what is wrong", () => {
    expect(() => parseMachines("")).toThrow("without a source");
    expect(() => parseMachines("1 0.1 0.1")).toThrow("Generator 1");
    expect(() => parseTransformers("1 2 0.1 YNd2")).toThrow("odd clock number");
    expect(() => parseTransformers("1 2 0.1 Zy1")).toThrow("not a vector group");
    expect(() => parseTransformers("1 2 0.1 YNyn0 0.1")).toThrow("one grounded star");
    expect(() => parseFaultLines("1 2 0.1")).toThrow("X1 and X0");
    expect(() => fault(network("1 0.1 0.1 0.1", "", "1 2 0.1 0.3\n3 4 0.1 0.3"), 4, "3ph")).toThrow("feeds bus 4");
    expect(() => fault(network("1 0.1 0.1 0.1", "1 2 0.1 YNd1\n1 2 0.1 YNd11", ""), 2, "3ph")).toThrow("do not fit together");
  });
});
