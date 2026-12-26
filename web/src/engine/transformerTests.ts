/** The equivalent circuit of a transformer from its open-circuit and short-circuit test, and what it does under load. */

export interface TestInput {
  /** Rating, kVA; of the three phases together. */
  kva: number;
  /** Rated voltages, V; between the lines for three phases. */
  high: number;
  low: number;
  phases: 1 | 3;
  /** Open-circuit test, measured at the low-voltage side: V, A, W. */
  openV: number;
  openI: number;
  openP: number;
  /** Short-circuit test, measured at the high-voltage side: V, A, W. */
  shortV: number;
  shortI: number;
  shortP: number;
}

/** Ohm per phase, of the star that is equal to the transformer if it has three phases. */
export interface Circuit {
  /** Resistance and reactance in series. */
  r: number;
  x: number;
  /** The branch across the terminals: iron losses and magnetising. */
  rc: number;
  /** Null if all current of the open-circuit test makes losses. */
  xm: number | null;
}

export interface Load {
  /** Of the rated current. */
  share: number;
  pf: number;
  leading: boolean;
}

/** What cannot have been measured, or null. */
export function impossible(t: TestInput): string | null {
  const root = Math.sqrt(t.phases);
  if (t.low > t.high) return "The high-voltage side must have the higher voltage.";
  for (const [name, v, i, p] of [
    ["open-circuit", t.openV, t.openI, t.openP],
    ["short-circuit", t.shortV, t.shortI, t.shortP],
  ] as const)
    if (p > root * v * i * (1 + 1e-9)) return `The ${name} test has more watts than volts times amperes (${Number((root * v * i).toPrecision(4))} VA). Check its values.`;
  return null;
}

/** Rated current at each side, A. */
export const ratedCurrent = (t: TestInput, v: number) => (1000 * t.kva) / (Math.sqrt(t.phases) * v);

/** Impedance of 1 pu, ohm per phase. */
export const baseOhm = (t: TestInput, v: number) => v ** 2 / (1000 * t.kva);

export function circuitAt(t: TestInput, side: "high" | "low"): Circuit {
  const root = Math.sqrt(t.phases);
  const seriesZ = t.shortV / root / t.shortI;
  const r = t.shortP / t.phases / t.shortI ** 2;
  const x = Math.sqrt(Math.max(0, seriesZ ** 2 - r ** 2));
  const phaseV = t.openV / root;
  const lossesI = t.openP / t.phases / phaseV;
  const magnetising = Math.sqrt(Math.max(0, t.openI ** 2 - lossesI ** 2));
  const ratio2 = (t.high / t.low) ** 2;
  const [series, shunt] = side === "high" ? [1, ratio2] : [1 / ratio2, 1];
  return { r: r * series, x: x * series, rc: (phaseV / lossesI) * shunt, xm: magnetising > 1e-9 * t.openI ? (phaseV / magnetising) * shunt : null };
}

export interface Performance {
  /** W. */
  output: number;
  copper: number;
  iron: number;
  /** Percent. */
  efficiency: number;
  /** Rise of the voltage at the load when it is switched off, percent. */
  regulation: number;
}

/** With the rated voltage at the load. */
export function underLoad(t: TestInput, { share, pf, leading }: Load): Performance {
  const { r, x } = circuitAt(t, "high");
  const base = baseOhm(t, t.high);
  const sin = (leading ? -1 : 1) * Math.sqrt(1 - pf ** 2);
  const [ru, xu] = [(share * r) / base, (share * x) / base];
  const output = 1000 * t.kva * share * pf;
  const copper = 1000 * t.kva * share * ru;
  const iron = t.openP * (t.low / t.openV) ** 2;
  return {
    output,
    copper,
    iron,
    efficiency: (100 * output) / (output + copper + iron),
    regulation: 100 * (Math.hypot(1 + ru * pf + xu * sin, xu * pf - ru * sin) - 1),
  };
}

/** The load at which the efficiency is highest, of the rated current: there the copper losses are equal to the iron losses. */
export function bestShare(t: TestInput): number {
  const { copper, iron } = underLoad(t, { share: 1, pf: 1, leading: false });
  return Math.sqrt(iron / copper);
}
