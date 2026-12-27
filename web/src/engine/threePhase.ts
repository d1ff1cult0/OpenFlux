/** Power, current and impedance of a balanced load with three phases, or of a load with one. */

export type Known = "kw" | "a" | "kva";

export interface PowerInput {
  /** Voltage, V; between the lines for three phases. */
  v: number;
  /** The load, in the unit of `known`. */
  load: number;
  known: Known;
  pf: number;
  leading: boolean;
  phases: 1 | 3;
}

/** One phase of the load: its voltage in V, its current in A, and its impedance in ohm. */
export interface Phase {
  v: number;
  i: number;
  z: number;
  r: number;
  x: number;
}

export interface Power {
  kw: number;
  /** Above 0 when the load takes reactive power, so when the current lags. */
  kvar: number;
  kva: number;
  pf: number;
  /** Current in a line, A. */
  amps: number;
  /** The same load as three equal impedances in star and in delta; with one phase only `star`, the impedance itself. */
  star: Phase;
  delta: Phase | null;
}

const phase = (v: number, i: number, pf: number, sign: number): Phase => {
  const z = v / i;
  return { v, i, z, r: z * pf, x: sign * z * Math.sqrt(1 - pf ** 2) };
};

export function powerOf({ v, load, known, pf, leading, phases }: PowerInput): Power {
  const root = Math.sqrt(phases);
  const kva = known === "a" ? (root * v * load) / 1000 : known === "kw" ? load / pf : load;
  const amps = (1000 * kva) / (root * v);
  const sign = leading ? -1 : 1;
  return {
    kw: kva * pf,
    kvar: sign * kva * Math.sqrt(1 - pf ** 2),
    kva,
    pf,
    amps,
    star: phase(v / root, amps, pf, sign),
    delta: phases === 3 ? phase(v, amps / root, pf, sign) : null,
  };
}

/** Three equal impedances r + jx, in star or in delta, on a line voltage of `v`. */
export function powerOfImpedance(v: number, r: number, x: number, delta: boolean): Power {
  const z = Math.hypot(r, x);
  const amps = delta ? (Math.sqrt(3) * v) / z : v / Math.sqrt(3) / z;
  return powerOf({ v, load: amps, known: "a", pf: r / z, leading: x < 0, phases: 3 });
}
