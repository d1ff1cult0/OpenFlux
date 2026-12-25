/**
 * Short circuits by the method of the books: sequence networks, the impedance matrix of each, and symmetrical
 * components. The network has no load before the fault, and lines have no capacitance. The tests compare every
 * result with a network of three phases and neutrals that knows nothing of sequences.
 */

import { add, c, div, mul, phases, polar, scale, sub, type C } from "../learn/physics";
import { finite, readTable } from "./table";

export const MAX_FAULT_BUSES = 30;

export interface Machine {
  bus: number;
  x1: number;
  x2: number;
  /** With three times the reactance to ground; null if the neutral is not grounded. */
  x0: number | null;
}

type Winding = "YN" | "Y" | "D";

export interface Branch {
  from: number;
  to: number;
  z1: C;
  /** Zero-sequence impedance, and what it connects: both buses, one of them to ground, or nothing. */
  z0: C;
  zero: "series" | "from" | "to" | "none";
  /** Degrees by which the second bus lags the first one in the positive sequence. */
  lag: number;
  /** Such as YNd1; undefined for a line. */
  group?: string;
}

export interface FaultNetwork {
  machines: Machine[];
  branches: Branch[];
  buses: number[];
}

const busOf = (cell: string, at: string) => {
  const n = finite(cell, at);
  if (!Number.isInteger(n) || n <= 0) throw new Error(`${at}: a bus number must be a whole number above 0.`);
  return n;
};
const above = (cell: string, at: string, what: string) => {
  const x = finite(cell, at);
  if (x <= 0) throw new Error(`${at}: ${what} must be above 0.`);
  return x;
};
const notBelow = (cell: string, at: string, what: string) => {
  const x = finite(cell, at);
  if (x < 0) throw new Error(`${at}: ${what} cannot be negative.`);
  return x;
};

/** "bus x1 x2 x0 [xn]"; a - for x0 is a neutral without a connection to ground. */
export function parseMachines(text: string): Machine[] {
  const machines = readTable(text, "Generator").map(({ at, cells }) => {
    if (cells.length !== 4 && cells.length !== 5) throw new Error(`${at}: give the bus, X1, X2 and X0, and if there is one, the reactance Xn from neutral to ground.`);
    const [bus, x1, x2, x0, xn = "0"] = cells;
    const open = x0 === "-";
    return { bus: busOf(bus, at), x1: above(x1, at, "X1"), x2: above(x2, at, "X2"), x0: open ? null : above(x0, at, "X0") + 3 * notBelow(xn, at, "Xn") };
  });
  if (!machines.length) throw new Error("Enter at least one generator or grid: without a source there is no fault current.");
  return machines;
}

/** "from to x group [xn]", with a group such as YNyn0, Dyn11 or YNd1. */
export function parseTransformers(text: string): Branch[] {
  return readTable(text, "Transformer").map(({ at, cells }) => {
    if (cells.length !== 4 && cells.length !== 5) throw new Error(`${at}: give the two buses, X and the vector group, such as YNd1.`);
    const [from, to, x, group, xn] = cells;
    const parts = /^(YN|Y|D)(yn|y|d)(\d{0,2})$/i.exec(group);
    if (!parts) throw new Error(`${at}: "${group}" is not a vector group of this page. Examples are YNyn0, YNd1, Dyn11, Yd1 and Dd0.`);
    const [first, second] = [parts[1].toUpperCase(), parts[2].toUpperCase()] as Winding[];
    const mixed = (first === "D") !== (second === "D");
    const clock = parts[3] ? Number(parts[3]) : 0;
    if (clock > 11 || (parts[3] && (clock % 2 === 1) !== mixed)) throw new Error(`${at}: ${group} does not exist. ${mixed ? "A star and a delta winding have an odd clock number." : "Two windings of the same kind have an even clock number."}`);
    const zero = first === "YN" && second === "YN" ? "series" : first === "YN" && second === "D" ? "from" : first === "D" && second === "YN" ? "to" : "none";
    const reactance = above(x, at, "X");
    const neutral = xn === undefined ? 0 : notBelow(xn, at, "Xn");
    if (neutral && zero !== "from" && zero !== "to") throw new Error(`${at}: Xn is for a transformer with one grounded star and one delta winding.`);
    return { ...ends(from, to, at), z1: c(0, reactance), z0: c(0, reactance + 3 * neutral), zero, lag: 30 * clock, group: `${first}${second.toLowerCase()}${parts[3]}` };
  });
}

function ends(from: string, to: string, at: string) {
  const [f, t] = [busOf(from, at), busOf(to, at)];
  if (f === t) throw new Error(`${at}: it starts and ends at bus ${f}.`);
  return { from: f, to: t };
}

/** "from to x1 x0", or "from to r1 x1 r0 x0". */
export function parseFaultLines(text: string): Branch[] {
  return readTable(text, "Line").map(({ at, cells }) => {
    if (cells.length !== 4 && cells.length !== 6) throw new Error(`${at}: give the two buses, X1 and X0, or the two buses, R1, X1, R0 and X0.`);
    const [r1, x1, r0, x0] = cells.length === 4 ? ["0", cells[2], "0", cells[3]] : cells.slice(2);
    return { ...ends(cells[0], cells[1], at), z1: c(notBelow(r1, at, "R1"), above(x1, at, "X1")), z0: c(notBelow(r0, at, "R0"), above(x0, at, "X0")), zero: "series" as const, lag: 0 };
  });
}

export function faultNetwork(machines: Machine[], branches: Branch[]): FaultNetwork {
  const buses = [...new Set([...machines.map((m) => m.bus), ...branches.flatMap((b) => [b.from, b.to])])].sort((a, b) => a - b);
  if (buses.length > MAX_FAULT_BUSES) throw new Error(`This page is for up to ${MAX_FAULT_BUSES} buses, and these are ${buses.length}.`);
  return { machines, branches, buses };
}

const ZERO = c(0);
const ONE = c(1);

/** Inverse of a matrix by Gauss-Jordan elimination with the largest pivot of each column. */
function inverse(matrix: C[][]): C[][] {
  const n = matrix.length;
  const m = matrix.map((row, i) => [...row, ...row.map((_, k) => (i === k ? ONE : ZERO))]);
  for (let k = 0; k < n; k++) {
    let best = k;
    for (let i = k + 1; i < n; i++) if (Math.hypot(m[i][k].re, m[i][k].im) > Math.hypot(m[best][k].re, m[best][k].im)) best = i;
    [m[k], m[best]] = [m[best], m[k]];
    const pivot = m[k][k];
    m[k] = m[k].map((v) => div(v, pivot));
    for (let i = 0; i < n; i++) {
      const factor = m[i][k];
      if (i !== k && (factor.re || factor.im)) m[i] = m[i].map((v, j) => sub(v, mul(factor, m[k][j])));
    }
  }
  return m.map((row) => row.slice(n));
}

/** Impedance matrix of a sequence network; null between buses without a path, and on the whole row of a part without a path to ground. */
type Zbus = (C | null)[][];

function impedances(n: number, series: [number, number, C][], shunts: [number, C][]): { z: Zbus; part: number[] } {
  const part = Array.from({ length: n }, (_, i) => i);
  for (const [f, t] of series) {
    const [a, b] = [part[f], part[t]];
    part.forEach((p, i) => p === b && (part[i] = a));
  }
  const z: Zbus = part.map(() => part.map(() => null));
  for (const p of new Set(part)) {
    const members = part.flatMap((q, i) => (q === p ? [i] : []));
    if (!shunts.some(([i]) => part[i] === p)) continue;
    const y = members.map(() => members.map(() => ZERO));
    const put = (i: number, k: number, v: C) => {
      const [r, s] = [members.indexOf(i), members.indexOf(k)];
      y[r][s] = add(y[r][s], v);
    };
    for (const [i, v] of shunts) if (part[i] === p) put(i, i, div(ONE, v));
    for (const [f, t, v] of series) {
      if (part[f] !== p) continue;
      const g = div(ONE, v);
      put(f, f, g);
      put(t, t, g);
      put(f, t, scale(g, -1));
      put(t, f, scale(g, -1));
    }
    inverse(y).forEach((row, i) => row.forEach((v, k) => (z[members[i]][members[k]] = v)));
  }
  return { z, part };
}

export type FaultKind = "3ph" | "slg" | "ll" | "dlg";
export const FAULTS: { kind: FaultKind; label: string; short: string }[] = [
  { kind: "3ph", label: "Three phases", short: "a, b and c" },
  { kind: "slg", label: "One phase to ground", short: "a to ground" },
  { kind: "ll", label: "Two phases", short: "b to c" },
  { kind: "dlg", label: "Two phases to ground", short: "b and c to ground" },
];

/** Phase a, b and c. */
export type Phases = [C, C, C];
export interface Sequences {
  zero: C;
  pos: C;
  neg: C;
}

export interface FaultResult {
  /** Seen from the faulted bus; null for a zero sequence without a path. */
  z1: C;
  z2: C;
  z0: C | null;
  /** Of phase a, from the network into the fault. */
  sequence: Sequences;
  current: Phases;
  /** Into the ground: three times the zero sequence. */
  ground: C;
  voltages: { bus: number; v: Phases }[];
  /** Currents in the direction from the first to the second bus, at either end; of a source, into its bus. */
  branches: { from: number; to: number; group?: string; at: [Phases, Phases] }[];
  machines: { bus: number; i: Phases }[];
}

export interface Matrices {
  z1: Zbus;
  z2: Zbus;
  z0: Zbus;
}

/** The matrices of the three sequence networks, with the angles over transformers left out. */
export function sequenceNetworks({ machines, branches, buses }: FaultNetwork): Matrices & { part0: number[] } {
  const at = (bus: number) => buses.indexOf(bus);
  const n = buses.length;
  const lines = branches.map((b): [number, number, C] => [at(b.from), at(b.to), b.z1]);
  const first = impedances(n, lines, machines.map((m) => [at(m.bus), c(0, m.x1)]));
  const second = impedances(n, lines, machines.map((m) => [at(m.bus), c(0, m.x2)]));
  const zero = impedances(
    n,
    branches.filter((b) => b.zero === "series").map((b) => [at(b.from), at(b.to), b.z0]),
    [
      ...machines.flatMap((m): [number, C][] => (m.x0 === null ? [] : [[at(m.bus), c(0, m.x0)]])),
      ...branches.flatMap((b): [number, C][] => (b.zero === "from" ? [[at(b.from), b.z0]] : b.zero === "to" ? [[at(b.to), b.z0]] : [])),
    ],
  );
  return { z1: first.z, z2: second.z, z0: zero.z, part0: zero.part };
}

/** Angle of every bus in the positive sequence, in degrees, with the faulted bus at 0. */
function angles({ branches, buses }: FaultNetwork, start: number): number[] {
  const angle = new Map([[start, 0]]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const { from, to, lag } of branches) {
      const [f, t] = [angle.get(from), angle.get(to)];
      if (f !== undefined && t === undefined) grew = !!angle.set(to, f - lag);
      else if (t !== undefined && f === undefined) grew = !!angle.set(from, t + lag);
      else if (f !== undefined && t !== undefined && Math.abs(Math.sin((((f - lag - t) / 2) * Math.PI) / 180)) > 1e-9)
        throw new Error(`The vector groups do not fit together: the paths from bus ${from} to bus ${to} give different angles.`);
    }
  }
  return buses.map((b) => angle.get(b) ?? 0);
}

export function fault(net: FaultNetwork, bus: number, kind: FaultKind, zf: C = ZERO, before = 1): FaultResult {
  const { buses } = net;
  const k = buses.indexOf(bus);
  if (k < 0) throw new Error(`There is no bus ${bus}.`);
  const { z1: Z1, z2: Z2, z0: Z0, part0 } = sequenceNetworks(net);
  const theta = angles(net, bus);
  const [z1, z2, z0] = [Z1[k][k], Z2[k][k], Z0[k][k]];
  if (!z1 || !z2) throw new Error(`No generator or grid feeds bus ${bus}.`);
  const v = c(before);
  const zg = z0 && add(z0, scale(zf, 3));

  let sequence: Sequences;
  if (kind === "3ph") sequence = { pos: div(v, add(z1, zf)), neg: ZERO, zero: ZERO };
  else if (kind === "slg") {
    const i = zg ? div(v, add(add(z1, z2), zg)) : ZERO;
    sequence = { pos: i, neg: i, zero: i };
  } else if (kind === "ll") {
    const i = div(v, add(add(z1, z2), zf));
    sequence = { pos: i, neg: scale(i, -1), zero: ZERO };
  } else if (zg) {
    const sum = add(z2, zg);
    const i = div(v, add(z1, div(mul(z2, zg), sum)));
    sequence = { pos: i, neg: scale(div(mul(i, zg), sum), -1), zero: scale(div(mul(i, z2), sum), -1) };
  } else {
    const i = div(v, add(z1, z2));
    sequence = { pos: i, neg: scale(i, -1), zero: ZERO };
  }

  // Voltages with the angles over transformers left out; toPhases puts them in.
  const drop = (z: Zbus, i: C) => buses.map((_, n) => (z[n][k] ? scale(mul(z[n][k]!, i), -1) : ZERO));
  const [d1, neg] = [drop(Z1, sequence.pos), drop(Z2, sequence.neg)];
  const pos = d1.map((d, n) => (Z1[n][n] ? add(v, d) : ZERO));
  const zero = drop(Z0, sequence.zero);
  if (!z0 && (kind === "slg" || kind === "dlg")) {
    // Nothing holds this part of the network at the potential of the ground, except the fault.
    const shift = kind === "slg" ? scale(add(pos[k], neg[k]), -1) : pos[k];
    part0.forEach((p, n) => p === part0[k] && (zero[n] = shift));
  }
  const toPhases = (s: Sequences, degrees: number): Phases => {
    const p = phases(s.zero, mul(s.pos, polar(1, degrees)), mul(s.neg, polar(1, -degrees)));
    return [p.a, p.b, p.c];
  };

  const at = (b: number) => buses.indexOf(b);
  const branches = net.branches.map((b) => {
    const [f, t] = [at(b.from), at(b.to)];
    const through = (u: C[], z: C) => div(sub(u[f], u[t]), z);
    const [p, q] = [through(pos, b.z1), through(neg, b.z1)];
    const zeroAt: [C, C] =
      b.zero === "series" ? [through(zero, b.z0), through(zero, b.z0)] : [b.zero === "from" ? div(zero[f], b.z0) : ZERO, b.zero === "to" ? scale(div(zero[t], b.z0), -1) : ZERO];
    return { from: b.from, to: b.to, group: b.group, at: [toPhases({ pos: p, neg: q, zero: zeroAt[0] }, theta[f]), toPhases({ pos: p, neg: q, zero: zeroAt[1] }, theta[t])] as [Phases, Phases] };
  });
  const machines = net.machines.map((m) => {
    const n = at(m.bus);
    const i = { pos: div(sub(v, pos[n]), c(0, m.x1)), neg: scale(div(neg[n], c(0, m.x2)), -1), zero: m.x0 === null ? ZERO : scale(div(zero[n], c(0, m.x0)), -1) };
    return { bus: m.bus, i: toPhases(i, theta[n]) };
  });
  return {
    z1,
    z2,
    z0,
    sequence,
    current: toPhases(sequence, 0),
    ground: scale(sequence.zero, 3),
    voltages: buses.map((b, n) => ({ bus: b, v: toPhases({ pos: pos[n], neg: neg[n], zero: zero[n] }, theta[n]) })),
    branches,
    machines,
  };
}

/** Line-to-line voltages ab, bc and ca, in per unit of the line-to-line base. */
export function lineToLine([a, b, d]: Phases): Phases {
  return [scale(sub(a, b), 1 / Math.sqrt(3)), scale(sub(b, d), 1 / Math.sqrt(3)), scale(sub(d, a), 1 / Math.sqrt(3))];
}

