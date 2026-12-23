/**
 * Datasheet values of lines and transformers as the per-unit branch data of a network
 * file. Conventions are those of spec/power-flow.md and MATPOWER: a π-model with the total
 * charging `b`, and an ideal transformer with ratio `tap` at the first (from) bus.
 */

import { add, c, div, mul, scale, zBase, type C } from "../learn/physics";

export interface BranchData {
  r: number;
  x: number;
  b: number;
  /** MVA. */
  rate: number;
  /** 0 for a line, as in MATPOWER. */
  tap: number;
}

export interface LineInput {
  /** Three-phase base power, MVA. */
  sbase: number;
  /** Nominal voltage, line to line, which is also the base voltage, kV. */
  v: number;
  km: number;
  /** Ohm per km of one circuit. */
  r: number;
  x: number;
  /** nF per km of one circuit. */
  c: number;
  /** Largest current of one circuit, A. */
  amps: number;
  circuits: number;
  hz: number;
}

export interface LineResult extends BranchData {
  rOhm: number;
  xOhm: number;
  /** Reactive power that the line produces at nominal voltage, Mvar. */
  charging: number;
  /** MW; null without capacitance. */
  naturalLoad: number | null;
  /** Losses at the largest current, MW. */
  fullLoadLoss: number;
  /** The π-model that is exact at the ends of a line with evenly spread parameters. */
  long: { r: number; x: number; b: number };
}

/** sinh(t)/t and (cosh(t) - 1)/(t²/2) as power series in t², so that no complex root is needed. */
export function longLine(t2: C): { sinhc: C; coshc: C } {
  let sinhc = c(1);
  let coshc = c(1);
  let s = c(1);
  let h = c(1);
  for (let k = 1; k <= 12; k++) {
    s = scale(mul(s, t2), 1 / (2 * k * (2 * k + 1)));
    h = scale(mul(h, t2), 1 / ((2 * k + 1) * (2 * k + 2)));
    sinhc = add(sinhc, s);
    coshc = add(coshc, h);
  }
  return { sinhc, coshc };
}

export function lineData(i: LineInput): LineResult {
  const zb = zBase(i.v, i.sbase);
  const rOhm = (i.r * i.km) / i.circuits;
  const xOhm = (i.x * i.km) / i.circuits;
  const siemens = 2 * Math.PI * i.hz * i.c * 1e-9 * i.km * i.circuits;
  const z = c(rOhm / zb, xOhm / zb);
  const b = siemens * zb;
  const { sinhc, coshc } = longLine(mul(z, c(0, b)));
  const exactZ = mul(z, sinhc);
  const exactY = mul(c(0, b), div(coshc, sinhc));
  const kA = (i.amps / 1000) * i.circuits;
  return {
    r: z.re,
    x: z.im,
    b,
    rate: Math.sqrt(3) * i.v * kA,
    tap: 0,
    rOhm,
    xOhm,
    charging: b * i.sbase,
    naturalLoad: b > 0 && xOhm > 0 ? i.v ** 2 / Math.sqrt(xOhm / siemens) : null,
    fullLoadLoss: 3 * kA ** 2 * rOhm,
    long: { r: exactZ.re, x: exactZ.im, b: exactY.im },
  };
}

export interface TransformerInput {
  sbase: number;
  /** Rated power, MVA. */
  sn: number;
  /** Rated voltages, kV: the high side has the tap changer. */
  vn1: number;
  vn2: number;
  /** Base voltages of the buses, kV. */
  vb1: number;
  vb2: number;
  /** Short-circuit voltage, percent. */
  uk: number;
  /** Load losses at rated current and losses without load, kW. */
  pk: number;
  p0: number;
  /** Current without load, percent of the rated current. */
  i0: number;
  /** Tap position from the neutral one, and the size of a step in percent. */
  tapPos: number;
  tapStep: number;
}

export interface TransformerResult extends BranchData {
  /** The core as a shunt at the second bus: MW used and Mvar produced (negative) at 1 pu. */
  gs: number;
  bs: number;
  /** The short-circuit impedance in ohm, seen from both sides at the neutral tap. */
  z1Ohm: number;
  z2Ohm: number;
}

export function transformerData(i: TransformerInput): TransformerResult {
  // From the rating to the base of the second bus, on the side without the tap changer.
  const k = (i.sbase / i.sn) * (i.vn2 / i.vb2) ** 2;
  const z = i.uk / 100;
  const r = i.pk / 1000 / i.sn;
  const p0 = i.p0 / 1000;
  const s0 = (i.i0 / 100) * i.sn;
  const atBase = (i.vb2 / i.vn2) ** 2;
  return {
    r: r * k,
    x: Math.sqrt(z * z - r * r) * k,
    b: 0,
    rate: i.sn,
    tap: ((i.vn1 * (1 + (i.tapPos * i.tapStep) / 100)) / i.vb1) * (i.vb2 / i.vn2),
    gs: p0 * atBase,
    // Datasheets round both values, so the current can be a little too small for the losses.
    bs: 0 - Math.sqrt(Math.max(0, s0 * s0 - p0 * p0)) * atBase,
    z1Ohm: z * zBase(i.vn1, i.sn),
    z2Ohm: z * zBase(i.vn2, i.sn),
  };
}

/** A number with at most `digits` significant digits, without trailing zeros or an exponent. */
export function short(x: number, digits = 6): string {
  if (!Number.isFinite(x)) return "";
  const text = String(Number(x.toPrecision(digits)));
  return text.includes("e") ? x.toFixed(12).replace(/\.?0+$/, "") : text;
}

/** A row of `mpc.branch` between buses 1 and 2. */
export function matpowerRow({ r, x, b, rate, tap }: BranchData): string {
  const rating = short(rate, 5);
  return `mpc.branch = [\n%  fbus tbus r x b rateA rateB rateC ratio angle status angmin angmax\n   1 2 ${[r, x, b].map((v) => short(v)).join(" ")} ${rating} ${rating} ${rating} ${short(tap)} 0 1 -360 360;\n];`;
}
