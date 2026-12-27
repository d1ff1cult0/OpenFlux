import { abs, add, c, conj, div, mul, scale, type C } from "../learn/physics";

/** A three-phase induction motor in steady state, by its equivalent circuit per phase of the winding. */
export interface Motor {
  /** Between the lines, V, and Hz. */
  v: number;
  hz: number;
  poles: number;
  delta: boolean;
  /** Per phase, Ω, the rotor seen from the stator. */
  r1: number;
  x1: number;
  r2: number;
  x2: number;
  xm: number;
  /** Friction, windage, iron and stray losses together, W; taken as constant. */
  rotational: number;
}

export interface Point {
  slip: number;
  rpm: number;
  /** Impedance per phase, and the current in the winding and in the line, A. */
  z: C;
  i1: number;
  line: number;
  pf: number;
  /** W: from the grid, in the stator resistance, over the air gap, in the rotor, made mechanical, at the shaft. */
  input: number;
  statorLoss: number;
  gap: number;
  rotorLoss: number;
  mechanical: number;
  shaft: number;
  /** Nm: of the field on the rotor, and at the shaft. */
  torque: number;
  shaftTorque: number;
  /** Of the shaft power, from 0 to 1; null when the motor gives none. */
  efficiency: number | null;
}

export const synchronous = ({ hz, poles }: Pick<Motor, "hz" | "poles">) => (120 * hz) / poles;
const omega = (rpm: number) => (rpm * Math.PI) / 30;
export const phaseVoltage = ({ v, delta }: Pick<Motor, "v" | "delta">) => (delta ? v : v / Math.sqrt(3));

/** The motor at a slip from 0 (no torque) to 1 (standstill). */
export function motorAt(m: Motor, slip: number): Point {
  const v = phaseVoltage(m);
  const magnet = c(0, m.xm);
  // Without slip nothing is induced in the rotor.
  const parallel = slip === 0 ? magnet : div(mul(magnet, c(m.r2 / slip, m.x2)), c(m.r2 / slip, m.x2 + m.xm));
  const z = add(c(m.r1, m.x1), parallel);
  const i = div(c(v), z);
  const i1 = abs(i);
  const input = 3 * scale(conj(i), v).re;
  const statorLoss = 3 * i1 ** 2 * m.r1;
  const gap = 3 * i1 ** 2 * parallel.re;
  const mechanical = (1 - slip) * gap;
  const shaft = mechanical - m.rotational;
  const rpm = (1 - slip) * synchronous(m);
  return {
    slip,
    rpm,
    z,
    i1,
    line: m.delta ? Math.sqrt(3) * i1 : i1,
    pf: z.re / abs(z),
    input,
    statorLoss,
    gap,
    rotorLoss: slip * gap,
    mechanical,
    shaft,
    torque: gap / omega(synchronous(m)),
    shaftTorque: shaft > 0 ? shaft / omega(rpm) : 0,
    efficiency: shaft > 0 ? shaft / input : null,
  };
}

/** The rest of the circuit as the rotor sees it (Thévenin), Ω and V. */
export function thevenin(m: Motor): { v: number; z: C } {
  const all = c(m.r1, m.x1 + m.xm);
  return { v: (phaseVoltage(m) * m.xm) / abs(all), z: div(mul(c(0, m.xm), c(m.r1, m.x1)), all) };
}

/** The slip with the largest torque, at most 1: there the rotor resistance over the slip equals the impedance of the rest. */
export function pullOutSlip(m: Motor): number {
  const { z } = thevenin(m);
  return Math.min(1, m.r2 / Math.hypot(z.re, z.im + m.x2));
}
