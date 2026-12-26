/** A power flow with every intermediate number, for exercises of a few buses. Everything in per unit. */

import { withoutVoltageDependence } from "./loads";
import { abs, add, argDeg, c, conj, div, mul, polar, scale, sub, type C } from "../learn/physics";
import { reached } from "./factors";
import { finite, readTable } from "./table";
import type { NetworkDoc } from "./types";
import { linesOf, ybus, type Line, type Shunt } from "./ybus";

/** With more buses the Jacobian does not fit on a page. */
export const MAX_BUSES = 14;

export interface BusSpec {
  id: number;
  kind: "slack" | "pv" | "pq";
  /** Power into the network: generation minus load. Not known at the slack bus; q only at PQ buses. */
  p: number;
  q: number;
  /** Known at the slack bus and PV buses, and the start value at PQ buses. */
  v: number;
}

/** Exercises stay well within this, and kV or a wrong column does not. */
const VOLTAGES = [0.5, 1.5];

/** Reads buses as "1 slack V", "2 PV P V" and "3 PQ P Q". */
export function parseBuses(text: string): BusSpec[] {
  const buses = readTable(text, "Bus row").map(({ at, cells: [first, word = "", ...rest] }): BusSpec => {
    const id = Number(first);
    if (!Number.isInteger(id) || id < 1) throw new Error(`${at}: "${first}" is not a bus number. Start with a whole number above 0.`);
    const kind = { slack: "slack", swing: "slack", ref: "slack", pv: "pv", pq: "pq" }[word.toLowerCase()] as BusSpec["kind"] | undefined;
    if (!kind) throw new Error(`${at}: after the bus number comes slack, PV or PQ${word && `, not "${word}"`}.${/^(load|gen|generator)$/i.test(word) ? " A load is a PQ bus with a negative P and Q, a generator that keeps its voltage a PV bus." : ""}`);
    const values = rest.map((c) => finite(c, at));
    const wants = { slack: "a slack bus needs only the voltage", pv: "a PV bus needs P and the voltage", pq: "a PQ bus needs P and Q" }[kind];
    if (kind === "slack" && values.length === 2) {
      if (values[1] !== 0) throw new Error(`${at}: the angle of the slack bus is 0 on this page. Add ${values[1]}° to the angles of the answer instead.`);
      values.pop();
    }
    if (values.length !== (kind === "slack" ? 1 : 2)) throw new Error(`${at}: ${wants}, and there ${values.length === 1 ? "is 1 number" : `are ${values.length} numbers`}.`);
    const v = kind === "pq" ? 1 : values[values.length - 1];
    if (v < VOLTAGES[0] || v > VOLTAGES[1]) throw new Error(`${at}: a voltage of ${v} pu is not likely. ${v > VOLTAGES[1] ? "Everything here is in per unit: divide kV by the base voltage, MW by the base power and ohm by the base impedance." : "The order is P and then the voltage."}`);
    return { id, kind, p: kind === "slack" ? 0 : values[0], q: kind === "pq" ? values[1] : 0, v };
  });
  const twice = buses.find((b, i) => buses.findIndex((o) => o.id === b.id) !== i);
  if (twice) throw new Error(`Bus ${twice.id} is in the list twice.`);
  const slack = buses.filter((b) => b.kind === "slack").length;
  if (slack !== 1) throw new Error(slack ? "There can be only one slack bus here." : "One bus must be the slack bus.");
  if (buses.length < 2) throw new Error("Enter at least two buses.");
  return buses.sort((a, b) => a.id - b.id);
}

export interface Problem {
  buses: BusSpec[];
  y: C[][];
}

export function problem(lines: Line[], shunts: Shunt[], buses: BusSpec[]): Problem {
  if (buses.length > MAX_BUSES) throw new Error(`This page shows every step for up to ${MAX_BUSES} buses, and these are ${buses.length}. The Grid workbench solves larger networks.`);
  const { buses: ids, matrix } = ybus(lines, shunts);
  const unknown = ids.find((id) => !buses.some((b) => b.id === id));
  if (unknown !== undefined) throw new Error(`A line or shunt is at bus ${unknown}, but that bus is not in the list of buses.`);
  const alone = buses.find((b) => !lines.some((l) => l.from === b.id || l.to === b.id));
  if (alone) throw new Error(`No line goes to bus ${alone.id}.`);
  const connected = reached(lines);
  const apart = buses.find((b) => !connected.has(b.id));
  if (apart) throw new Error(`Bus ${apart.id} is not connected to bus ${lines[0].from}. The calculation needs one connected network.`);
  return { buses, y: matrix };
}

/** The equations have a second solution, at a low voltage that no network runs at. */
export const suspicious = (buses: BusSpec[], v: C[]) => buses.find((b, i) => b.kind === "pq" && abs(v[i]) < VOLTAGES[0]);

/** Power into the network at every bus. */
export function injections(y: C[][], v: C[]): C[] {
  return y.map((row, i) => mul(v[i], conj(row.reduce((sum, a, k) => add(sum, mul(a, v[k])), c(0)))));
}

/** "angle" and "size" are the unknowns, "P" and "Q" the equations. */
export interface Quantity {
  of: "angle" | "size" | "P" | "Q";
  bus: number;
}
export type Status = "converged" | "not converged" | "singular";

export interface NewtonStep {
  v: C[];
  /** Calculated power at every bus. */
  s: C[];
  /** Known minus calculated, in the order of the equations. */
  mismatch: number[];
  /** Both missing once the mismatch is small enough. */
  jacobian?: number[][];
  /** Angles in rad; magnitudes in pu, or relative to the present ones. */
  correction?: number[];
}
export interface Newton {
  unknowns: Quantity[];
  equations: Quantity[];
  steps: NewtonStep[];
  status: Status;
}

const TOLERANCE = 1e-8;
const start = (buses: BusSpec[]) => buses.map((b) => c(b.v));
const largest = (values: number[]) => Math.max(...values.map(Math.abs));

/** Solves a x = b by elimination with row exchanges; null for a singular matrix. */
function solve(a: number[][], b: number[]): number[] | null {
  const n = b.length;
  const m = a.map((row, i) => [...row, b[i]]);
  const scaleOf = largest(a.flat());
  for (let k = 0; k < n; k++) {
    let p = k;
    for (let r = k + 1; r < n; r++) if (Math.abs(m[r][k]) > Math.abs(m[p][k])) p = r;
    if (!(Math.abs(m[p][k]) > 1e-13 * scaleOf)) return null;
    [m[k], m[p]] = [m[p], m[k]];
    for (let r = k + 1; r < n; r++) {
      const f = m[r][k] / m[k][k];
      for (let j = k; j <= n; j++) m[r][j] -= f * m[k][j];
    }
  }
  const x = new Array<number>(n).fill(0);
  for (let k = n - 1; k >= 0; k--) x[k] = (m[k][n] - x.reduce((sum, v, j) => (j > k ? sum + m[k][j] * v : sum), 0)) / m[k][k];
  return x;
}

/** `relative` takes ΔV/V as the unknown, as many books do, instead of ΔV. */
export function newton({ buses, y }: Problem, relative = false, most = 20): Newton {
  const angles = buses.flatMap((b, i) => (b.kind === "slack" ? [] : [i]));
  const sizes = buses.flatMap((b, i) => (b.kind === "pq" ? [i] : []));
  const quantity = (of: Quantity["of"]) => (i: number) => ({ of, bus: buses[i].id });
  const unknowns = [...angles.map(quantity("angle")), ...sizes.map(quantity("size"))];
  const equations = [...angles.map(quantity("P")), ...sizes.map(quantity("Q"))];
  const steps: NewtonStep[] = [];
  let v = start(buses);
  for (;;) {
    const s = injections(y, v);
    const mismatch = [...angles.map((i) => buses[i].p - s[i].re), ...sizes.map((i) => buses[i].q - s[i].im)];
    const step: NewtonStep = { v, s, mismatch };
    steps.push(step);
    const status = largest(mismatch) < TOLERANCE ? "converged" : steps.length > most || !(largest(mismatch) < 1e6) ? "not converged" : null;
    if (status) return { unknowns, equations, steps, status };
    // dS_i/d(angle k) and dS_i/d|V_k|, as in the lesson on the power-flow problem.
    const part = (i: number, k: number) => mul(mul(v[i], conj(y[i][k])), conj(v[k]));
    const byAngle = (i: number, k: number) => (i === k ? mul(c(0, 1), sub(s[i], part(i, i))) : mul(c(0, -1), part(i, k)));
    const bySize = (i: number, k: number) => scale(i === k ? add(s[i], part(i, i)) : part(i, k), relative ? 1 : 1 / abs(v[k]));
    const row = (i: number, of: "re" | "im") => [...angles.map((k) => byAngle(i, k)[of]), ...sizes.map((k) => bySize(i, k)[of])];
    step.jacobian = [...angles.map((i) => row(i, "re")), ...sizes.map((i) => row(i, "im"))];
    const correction = solve(step.jacobian, mismatch);
    if (!correction) return { unknowns, equations, steps, status: "singular" };
    step.correction = correction;
    v = v.map((old, i) => {
      const [a, m] = [angles.indexOf(i), sizes.indexOf(i)];
      const change = m < 0 ? 0 : correction[angles.length + m] * (relative ? abs(old) : 1);
      return polar(abs(old) + change, argDeg(old) + (a < 0 ? 0 : (correction[a] * 180) / Math.PI));
    });
  }
}

export interface GaussStep {
  v: C[];
  /** What every bus did in this sweep; not for the start. */
  updates: {
    bus: number;
    /** Reactive power that a PV bus uses. */
    q: number;
    /** What the formula gives, before the acceleration and before a PV bus gets its magnitude back. */
    formula: C;
    v: C;
  }[];
  /** Largest mismatch of P and Q. */
  mismatch: number;
}
export interface Gauss {
  steps: GaussStep[];
  status: Status;
}

export function gaussSeidel({ buses, y }: Problem, acceleration = 1, most = 2000): Gauss {
  const v = start(buses);
  const missing = () => {
    const s = injections(y, v);
    return largest(buses.flatMap((b, i) => (b.kind === "slack" ? [] : b.kind === "pv" ? [b.p - s[i].re] : [b.p - s[i].re, b.q - s[i].im])));
  };
  const steps: GaussStep[] = [{ v: [...v], updates: [], mismatch: missing() }];
  while (steps[steps.length - 1].mismatch >= TOLERANCE) {
    const updates: GaussStep["updates"] = [];
    for (const [i, b] of buses.entries()) {
      if (b.kind === "slack") continue;
      const q = b.kind === "pq" ? b.q : injections(y, v)[i].im;
      const others = y[i].reduce((sum, a, k) => (k === i ? sum : add(sum, mul(a, v[k]))), c(0));
      const formula = div(sub(div(c(b.p, -q), conj(v[i])), others), y[i][i]);
      const next = add(v[i], scale(sub(formula, v[i]), acceleration));
      v[i] = b.kind === "pv" ? scale(next, b.v / abs(next)) : next;
      updates.push({ bus: b.id, q, formula, v: v[i] });
    }
    const mismatch = missing();
    steps.push({ v: [...v], updates, mismatch });
    if (steps.length > most || !(mismatch < 1e6)) return { steps, status: "not converged" };
  }
  return { steps, status: "converged" };
}

/** One half of an iteration: P with the angles, or Q with the magnitudes. */
export interface Half {
  /** Known minus calculated. */
  mismatch: number[];
  /** The same over the voltage of its bus. */
  divided: number[];
  /** In rad or pu. */
  correction: number[];
}
export interface DecoupledStep {
  v: C[];
  /** Largest mismatch of P and Q. */
  mismatch: number;
  /** Both missing at the end; q also if every other bus holds its voltage. */
  p?: Half;
  q?: Half;
}
export interface Decoupled {
  /** Buses with an unknown angle and with an unknown magnitude, in the order of the matrices. */
  angles: number[];
  sizes: number[];
  /** B' and B'': minus the imaginary part of the admittance matrix. */
  matrixP: number[][];
  matrixQ: number[][];
  steps: DecoupledStep[];
  status: Status;
}

/** `inTurn` calculates Q with the new angles, as its inventors did; else both use the same voltages, as in many books. */
export function fastDecoupled({ buses, y }: Problem, inTurn = false, most = 200): Decoupled {
  const angles = buses.flatMap((b, i) => (b.kind === "slack" ? [] : [i]));
  const sizes = buses.flatMap((b, i) => (b.kind === "pq" ? [i] : []));
  const part = (at: number[]) => at.map((i) => at.map((k) => -y[i][k].im));
  const base = { angles: angles.map((i) => buses[i].id), sizes: sizes.map((i) => buses[i].id), matrixP: part(angles), matrixQ: part(sizes) };
  const steps: DecoupledStep[] = [];
  const half = (at: number[], matrix: number[][], v: C[], of: "re" | "im"): Half | null => {
    const s = injections(y, v);
    const mismatch = at.map((i) => (of === "re" ? buses[i].p : buses[i].q) - s[i][of]);
    const divided = mismatch.map((m, k) => m / abs(v[at[k]]));
    const correction = solve(matrix, divided);
    return correction && { mismatch, divided, correction };
  };
  let v = start(buses);
  for (;;) {
    const s = injections(y, v);
    const mismatch = largest([...angles.map((i) => buses[i].p - s[i].re), ...sizes.map((i) => buses[i].q - s[i].im)]);
    const step: DecoupledStep = { v, mismatch };
    steps.push(step);
    if (mismatch < TOLERANCE) return { ...base, steps, status: "converged" };
    if (steps.length > most || !(mismatch < 1e6)) return { ...base, steps, status: "not converged" };
    const p = half(angles, base.matrixP, v, "re");
    if (!p) return { ...base, steps, status: "singular" };
    const turned = v.map((old, i) => (angles.includes(i) ? polar(abs(old), argDeg(old) + (p.correction[angles.indexOf(i)] * 180) / Math.PI) : old));
    step.p = p;
    if (sizes.length) {
      const q = half(sizes, base.matrixQ, inTurn ? turned : v, "im");
      if (!q) return { ...base, steps, status: "singular" };
      step.q = q;
      v = turned.map((old, i) => (sizes.includes(i) ? polar(abs(old) + q.correction[sizes.indexOf(i)], argDeg(old)) : old));
    } else v = turned;
  }
}

export interface Dc {
  /** Buses with an unknown angle, in the order of the matrix. */
  angles: number[];
  matrix: number[][];
  /** Known power, less that of shunts, and with that of phase shifts. */
  p: number[];
  /** Angles of all buses, in rad. */
  delta: number[];
  /** Power into the network at all buses. */
  injection: number[];
  flows: { name: string; p: number }[];
}

/** The linear power flow: voltages of 1 pu, no resistance, and small angles. */
export function dcFlow(lines: Line[], shunts: Shunt[], buses: BusSpec[]): Dc {
  const none = lines.find((l) => l.x === 0);
  if (none) throw new Error(`Line ${none.from}–${none.to} has x = 0, and the DC power flow uses only x.`);
  const at = (id: number) => buses.findIndex((b) => b.id === id);
  const free = buses.flatMap((b, i) => (b.kind === "slack" ? [] : [i]));
  const full = buses.map(() => buses.map(() => 0));
  const shifted = buses.map(() => 0);
  for (const l of lines) {
    const [f, t, b] = [at(l.from), at(l.to), 1 / (l.x * l.tap)];
    full[f][f] += b;
    full[t][t] += b;
    full[f][t] -= b;
    full[t][f] -= b;
    const extra = (b * l.shift * Math.PI) / 180;
    shifted[f] += extra;
    shifted[t] -= extra;
  }
  const matrix = free.map((i) => free.map((k) => full[i][k]));
  const p = free.map((i) => buses[i].p + shifted[i] - shunts.reduce((sum, s) => (s.bus === buses[i].id ? sum + s.g : sum), 0));
  const x = solve(matrix, p);
  if (!x) throw new Error("The matrix of the DC power flow has no inverse.");
  const delta = buses.map((_, i) => (free.includes(i) ? x[free.indexOf(i)] : 0));
  const flow = lines.map((l) => ({ name: `${l.from}–${l.to}`, p: (delta[at(l.from)] - delta[at(l.to)] - (l.shift * Math.PI) / 180) / (l.x * l.tap) }));
  const injection = buses.map((b) => lines.reduce((sum, l, k) => sum + (l.from === b.id ? flow[k].p : l.to === b.id ? -flow[k].p : 0), 0));
  return { angles: free.map((i) => buses[i].id), matrix, p, delta, injection, flows: flow };
}

export interface Flow {
  name: string;
  /** Power into the line at its first and at its second bus. */
  from: C;
  to: C;
}

/** Power in every line, by the branch model of ybus(). */
export function flows(lines: Line[], buses: BusSpec[], v: C[]): Flow[] {
  return lines.map((l) => {
    const { matrix, buses: ids } = ybus([l]);
    const at = (id: number) => v[buses.findIndex((b) => b.id === id)];
    const s = injections(matrix, ids.map(at));
    return { name: `${l.from}–${l.to}`, from: s[ids.indexOf(l.from)], to: s[ids.indexOf(l.to)] };
  });
}

/** The network in the form that this page reads. Loads of constant impedance become shunts, and those of constant current have their power at 1 pu. */
export function textOf(network: NetworkDoc): { buses: string; lines: string; shunts: string } {
  const { net } = withoutVoltageDependence(network);
  const n = (x: number) => String(Number((x / net.base_mva).toPrecision(12)));
  const on = <T extends { bus: number; in_service?: boolean }>(list: T[], id: number) => list.filter((e) => e.bus === id && e.in_service !== false);
  const total = (values: (number | undefined)[]) => values.reduce<number>((a, b) => a + (b ?? 0), 0);
  const rows = net.buses
    .filter((b) => b.kind !== "isolated")
    .map((b) => {
      const [gens, loads] = [on(net.generators, b.id), on(net.loads, b.id)];
      const p = total(gens.map((g) => g.p_mw)) - total(loads.map((l) => l.p_mw));
      const v = gens[0]?.vm_setpoint_pu ?? 1;
      if (b.kind === "slack") return `${b.id}  slack  ${v}`;
      if (b.kind === "pv") return `${b.id}  PV  ${n(p)}  ${v}`;
      return `${b.id}  PQ  ${n(p)}  ${n(total(gens.map((g) => g.q_mvar)) - total(loads.map((l) => l.q_mvar)))}`;
    });
  return { buses: rows.join("\n"), ...linesOf(net) };
}

/** The other way around, for the workbench. */
export function networkOf(lines: Line[], shunts: Shunt[], buses: BusSpec[]): NetworkDoc {
  const base = 100;
  return {
    format: "openflux.network",
    version: 0,
    name: "My exercise",
    base_mva: base,
    buses: buses.map((b) => ({ id: b.id, kind: b.kind, base_kv: 110 })),
    branches: lines.map((l) => ({ from: l.from, to: l.to, kind: l.tap !== 1 || l.shift ? "transformer" : "line", r_pu: l.r, x_pu: l.x, b_pu: l.b, tap_ratio: l.tap, phase_shift_deg: l.shift })),
    generators: buses.filter((b) => b.kind !== "pq").map((b) => ({ bus: b.id, p_mw: b.p * base, vm_setpoint_pu: b.v })),
    loads: buses.filter((b) => b.kind === "pq").map((b) => ({ bus: b.id, p_mw: -b.p * base, q_mvar: -b.q * base })),
    shunts: shunts.map((s) => ({ bus: s.bus, g_mw: s.g * base, b_mvar: s.b * base })),
  };
}

const symbol = ({ of, bus }: Quantity, relative: boolean) => (of === "angle" ? `\\Delta\\delta_{${bus}}` : of === "size" ? (relative ? `\\Delta V_{${bus}}/V_{${bus}}` : `\\Delta V_{${bus}}`) : `\\Delta ${of}_{${bus}}`);

/** One iteration as an equation for a report. */
export function latex(result: Newton, k: number, relative: boolean): string {
  const { jacobian, mismatch, correction } = result.steps[k];
  if (!jacobian || !correction) return "";
  const column = (values: string[]) => `\\begin{bmatrix} ${values.join(" \\\\ ")} \\end{bmatrix}`;
  const n = (x: number) => (Number(x.toFixed(4)) === 0 ? 0 : x).toFixed(4);
  const wide = mismatch.length > 10 ? `\\setcounter{MaxMatrixCols}{${mismatch.length}}\n` : "";
  return [
    `% Needs \\usepackage{amsmath}. Iteration ${k + 1}, per unit and rad`,
    `${wide}\\[`,
    `  \\begin{bmatrix}\n${jacobian.map((r) => `    ${r.map(n).join(" & ")} \\\\`).join("\n")}\n  \\end{bmatrix}`,
    `  ${column(result.unknowns.map((u) => symbol(u, relative)))}`,
    `  = ${column(mismatch.map(n))}`,
    "\\]",
    "\\[",
    `  ${column(result.unknowns.map((u) => symbol(u, relative)))} = ${column(correction.map(n))}`,
    "\\]",
  ].join("\n");
}
