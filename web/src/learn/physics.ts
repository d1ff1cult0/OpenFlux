/**
 * Equations behind the interactive lesson components. Pure functions, unit
 * tested (physics.test.ts); conventions follow spec/power-flow.md so values
 * computed here agree with the engine.
 */

import type { NetworkDoc } from "@/engine/types";

// ───────────── complex numbers ─────────────

export interface C {
  re: number;
  im: number;
}
export const c = (re: number, im = 0): C => ({ re, im });
export const add = (a: C, b: C): C => c(a.re + b.re, a.im + b.im);
export const sub = (a: C, b: C): C => c(a.re - b.re, a.im - b.im);
export const mul = (a: C, b: C): C => c(a.re * b.re - a.im * b.im, a.re * b.im + a.im * b.re);
export const div = (a: C, b: C): C => {
  const d = b.re * b.re + b.im * b.im;
  return c((a.re * b.re + a.im * b.im) / d, (a.im * b.re - a.re * b.im) / d);
};
export const conj = (a: C): C => c(a.re, -a.im);
export const scale = (a: C, k: number): C => c(a.re * k, a.im * k);
export const abs = (a: C): number => Math.hypot(a.re, a.im);
/** Angle in degrees, in (-180, 180]. */
export const argDeg = (a: C): number => (Math.atan2(a.im, a.re) * 180) / Math.PI;
export const polar = (mag: number, deg: number): C => c(mag * Math.cos((deg * Math.PI) / 180), mag * Math.sin((deg * Math.PI) / 180));

// ───────────── per-unit system ─────────────

/** Base impedance in ohm from a line-to-line base voltage in kV and a three-phase base power in MVA. */
export const zBase = (vKV: number, sMVA: number): number => (vKV * vKV) / sMVA;
/** Base current in kA: S_base / (sqrt(3) V_base). */
export const iBaseKA = (vKV: number, sMVA: number): number => sMVA / (Math.sqrt(3) * vKV);
/** An impedance in ohm on the side with voltage v1 referred to the side with voltage v2 of an ideal transformer v1:v2. */
export const referImpedance = (zOhm: number, v1: number, v2: number): number => zOhm * (v2 / v1) ** 2;
/** Per-unit value moved from one base to another: z_new = z_old (S_new/S_old)(V_old/V_new)^2. */
export const changeBase = (zpu: number, sOld: number, vOld: number, sNew: number, vNew: number): number => zpu * (sNew / sOld) * (vOld / vNew) ** 2;

// ───────────── symmetrical components ─────────────

/** The Fortescue operator a = 1 at 120 degrees. */
export const A = polar(1, 120);
const A2 = mul(A, A);

/** Zero, positive and negative sequence components of phase quantities a, b, c (sequence abc). */
export function sequence(va: C, vb: C, vc: C): { zero: C; pos: C; neg: C } {
  return {
    zero: scale(add(add(va, vb), vc), 1 / 3),
    pos: scale(add(add(va, mul(A, vb)), mul(A2, vc)), 1 / 3),
    neg: scale(add(add(va, mul(A2, vb)), mul(A, vc)), 1 / 3),
  };
}

/** Phase quantities from sequence components (inverse Fortescue transform). */
export function phases(zero: C, pos: C, neg: C): { a: C; b: C; c: C } {
  return {
    a: add(add(zero, pos), neg),
    b: add(add(zero, mul(A2, pos)), mul(A, neg)),
    c: add(add(zero, mul(A, pos)), mul(A2, neg)),
  };
}

// ───────────── PV curve of a load behind a reactance ─────────────

/** The two voltages of a load p (1 + j tanPhi) behind a reactance x from a source of 1 pu, high one first; null beyond the maximum. */
export function pvVoltages(p: number, x: number, tanPhi: number): [number, number] | null {
  const q = p * tanPhi;
  const root = 0.25 - q * x - (p * x) ** 2;
  if (root < 0) return null;
  const mid = 0.5 - q * x;
  return [Math.sqrt(mid + Math.sqrt(root)), Math.sqrt(Math.max(0, mid - Math.sqrt(root)))];
}

/** The largest load and its voltage: the nose of the PV curve. */
export function pvNose(x: number, tanPhi: number): { p: number; v: number } {
  const p = (Math.sqrt(1 + tanPhi ** 2) - tanPhi) / (2 * x);
  return { p, v: Math.sqrt(0.5 - p * tanPhi * x) };
}

// ───────────── bus admittance matrix ─────────────

export interface YBus {
  /** External bus ids, in matrix order. */
  ids: number[];
  /** Dense matrix (small networks only), Y[i][k] in per unit. */
  y: C[][];
}

/**
 * Bus admittance matrix of a network document, with the branch π-model and
 * complex tap of spec/power-flow.md section 2:
 * Yff = (ys + jb/2)/tau^2, Yft = -ys/(tau e^{-j shift}), Ytf = -ys/(tau e^{j shift}), Ytt = ys + jb/2,
 * plus bus shunts g + jb in per unit on the system base. Dense: meant for
 * the small teaching networks.
 */
export function ybus(net: NetworkDoc): YBus {
  const ids = net.buses.map((b) => b.id);
  const ix = new Map(ids.map((id, i) => [id, i]));
  const n = ids.length;
  const y: C[][] = Array.from({ length: n }, () => Array.from({ length: n }, () => c(0)));
  for (const br of net.branches) {
    if (br.in_service === false) continue;
    const f = ix.get(br.from);
    const t = ix.get(br.to);
    if (f === undefined || t === undefined) throw new Error(`branch ${br.from}-${br.to} refers to an unknown bus`);
    const ys = div(c(1), c(br.r_pu, br.x_pu));
    const half = c(0, (br.b_pu ?? 0) / 2);
    const tau = br.tap_ratio && br.tap_ratio !== 0 ? br.tap_ratio : 1;
    const shift = br.phase_shift_deg ?? 0;
    const yff = scale(add(ys, half), 1 / (tau * tau));
    const yft = div(scale(ys, -1), polar(tau, -shift));
    const ytf = div(scale(ys, -1), polar(tau, shift));
    const ytt = add(ys, half);
    y[f][f] = add(y[f][f], yff);
    y[f][t] = add(y[f][t], yft);
    y[t][f] = add(y[t][f], ytf);
    y[t][t] = add(y[t][t], ytt);
  }
  const base = net.base_mva;
  for (const sh of net.shunts ?? []) {
    if (sh.in_service === false) continue;
    const i = ix.get(sh.bus);
    if (i === undefined) continue;
    y[i][i] = add(y[i][i], c((sh.g_mw ?? 0) / base, (sh.b_mvar ?? 0) / base));
  }
  return { ids, y };
}

/** Complex power injections S = V . conj(Y V) in per unit, for bus voltages in polar form (pu, degrees). */
export function injections(Y: YBus, vm: number[], vaDeg: number[]): C[] {
  const v = vm.map((m, i) => polar(m, vaDeg[i]));
  return Y.y.map((row, i) => {
    let cur = c(0);
    row.forEach((yik, k) => (cur = add(cur, mul(yik, v[k]))));
    return mul(v[i], conj(cur));
  });
}
