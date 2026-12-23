/** Voltage, current and power at the sending end of a line, from those of its load. */

import { longLine } from "./parameters";
import type { NetworkDoc } from "./types";
import { add, c, mul, scale, type C } from "../learn/physics";

export interface TransmissionInput {
  /** Voltage at the load, line to line, kV. */
  v: number;
  /** 0 for a line that is open at the end. */
  mw: number;
  /** Power factor of the load, above 0 and at most 1. */
  pf: number;
  leading: boolean;
  km: number;
  /** Ohm per km. */
  r: number;
  x: number;
  /** Shunt susceptance, µS per km. */
  b: number;
}

export type Model = "short" | "medium" | "long";

export interface SendingEnd {
  /** V_S = A V_R + B I_R and I_S = C V_R + D I_R, per phase; B in ohm, C in siemens, and D = A. */
  A: C;
  B: C;
  C: C;
  /** Line to line, kV, with the voltage at the load at angle 0. */
  v: C;
  /** Ampere. */
  i: C;
  mw: number;
  mvar: number;
  lossesMw: number;
  /** Percent; null without load. */
  efficiency: number | null;
  /** Rise of the voltage at the load when it is switched off, percent. */
  regulation: number;
}

export const size = (z: C) => Math.hypot(z.re, z.im);
export const degrees = (z: C) => (Math.atan2(z.im, z.re) * 180) / Math.PI;

/** Current of the load, A, and its reactive power, Mvar. */
export function loadOf({ v, mw, pf, leading }: TransmissionInput): { i: C; mvar: number } {
  const mvar = (leading ? -1 : 1) * mw * Math.sqrt(1 / pf ** 2 - 1);
  return { i: scale(c(mw, -mvar), 1000 / (Math.sqrt(3) * v)), mvar };
}

export function sendingEnd(input: TransmissionInput, model: Model): SendingEnd {
  const z = c(input.r * input.km, input.x * input.km);
  const y = c(0, model === "short" ? 0 : input.b * 1e-6 * input.km);
  const zy = mul(z, y);
  const { sinhc, coshc } = longLine(zy);
  const long = model === "long";
  const A = add(c(1), long ? scale(mul(zy, coshc), 0.5) : scale(zy, 0.5));
  const B = long ? mul(z, sinhc) : z;
  const C = long ? mul(y, sinhc) : mul(y, add(c(1), scale(zy, 0.25)));
  const root = Math.sqrt(3);
  const { i } = loadOf(input);
  // kV line to line and A: B I is in volt per phase, C V in kA per phase.
  const v = add(scale(A, input.v), scale(mul(B, i), root / 1000));
  const sent = add(scale(C, (input.v / root) * 1000), mul(A, i));
  const power = scale(mul(v, c(sent.re, -sent.im)), root / 1000);
  return {
    A,
    B,
    C,
    v,
    i: sent,
    mw: power.re,
    mvar: power.im,
    lossesMw: power.re - input.mw,
    efficiency: input.mw ? (100 * input.mw) / power.re : null,
    regulation: 100 * (size(v) / size(A) / input.v - 1),
  };
}

/** The line and its load as a network of two buses, with the π-model that is exact at the ends. */
export function twoBuses(input: TransmissionInput): NetworkDoc {
  const { A, B, v } = sendingEnd(input, "long");
  const base = 100;
  const ohm = input.v ** 2 / base;
  // The shunt at each end: (A - 1) / B.
  const shunt = scale(mul(add(A, c(-1)), c(B.re, -B.im)), 1 / size(B) ** 2);
  const { mvar } = loadOf(input);
  const conductance = shunt.re * ohm * base;
  return {
    format: "openflux.network",
    version: 0,
    name: "Transmission line",
    base_mva: base,
    buses: [
      { id: 1, name: "Sending end", kind: "slack", base_kv: input.v },
      { id: 2, name: "Load", kind: "pq", base_kv: input.v },
    ],
    branches: [{ from: 1, to: 2, r_pu: B.re / ohm, x_pu: B.im / ohm, b_pu: 2 * shunt.im * ohm }],
    generators: [{ bus: 1, p_mw: 0, vm_setpoint_pu: size(v) / input.v }],
    loads: [{ bus: 2, p_mw: input.mw, q_mvar: mvar }],
    // Of a long line the exact model has a very small conductance too.
    shunts: Math.abs(conductance) > 1e-9 ? [1, 2].map((bus) => ({ bus, g_mw: conductance, b_mvar: 0 })) : [],
  };
}
