/** The voltage that a cable loses on the way to its load. */

/** Largest resistance at 20 °C of a stranded conductor, Ω/km, by its cross-section in mm² (IEC 60228, class 2). */
const COPPER = { 1.5: 12.1, 2.5: 7.41, 4: 4.61, 6: 3.08, 10: 1.83, 16: 1.15, 25: 0.727, 35: 0.524, 50: 0.387, 70: 0.268, 95: 0.193, 120: 0.153, 150: 0.124, 185: 0.0991, 240: 0.0754, 300: 0.0601 };
const ALUMINIUM = { 16: 1.91, 25: 1.2, 35: 0.868, 50: 0.641, 70: 0.443, 95: 0.32, 120: 0.253, 150: 0.206, 185: 0.164, 240: 0.125, 300: 0.1 };
/** Change of the resistance per kelvin, from 20 °C (IEC 60228, IEC 60287). */
const METALS = { cu: { table: COPPER, alpha: 0.00393 }, al: { table: ALUMINIUM, alpha: 0.00403 } };

export type Metal = keyof typeof METALS;
export type Supply = "three" | "one" | "dc";

export interface CableInput {
  supply: Supply;
  metal: Metal;
  /** Voltage at the start, V; between the lines for three phases. */
  v: number;
  /** Current, A, and the power factor of the load, lagging; not used for direct current. */
  amps: number;
  pf: number;
  /** One way, m. */
  length: number;
  /** Cross-section, mm². */
  area: number;
  /** Temperature of the conductor, °C. */
  celsius: number;
  /** Reactance, Ω/km. */
  x: number;
}

export const sizesOf = (metal: Metal): number[] => Object.keys(METALS[metal].table).map(Number).sort((a, b) => a - b);

/** Resistance at 20 °C, Ω/km. Between the standard sizes it follows from the nearest one. */
export function resistance20(metal: Metal, area: number): number {
  const table = METALS[metal].table as Record<string, number>;
  const near = sizesOf(metal).reduce((a, b) => (Math.abs(Math.log(b / area)) < Math.abs(Math.log(a / area)) ? b : a));
  return (table[near] * near) / area;
}

export const hotter = (metal: Metal, celsius: number) => 1 + METALS[metal].alpha * (celsius - 20);

/** Current of a load, A, from its power in kW at the rated voltage. */
export const currentOf = ({ supply, v, pf }: Pick<CableInput, "supply" | "v" | "pf">, kw: number) => (1000 * kw) / (v * (supply === "three" ? Math.sqrt(3) * pf : supply === "one" ? pf : 1));

export interface Drop {
  /** Ω/km, warm. */
  r: number;
  x: number;
  /** √3 for the voltage between lines, 2 for the way there and back. */
  k: number;
  /** V and percent, by the usual formula. */
  volts: number;
  percent: number;
  /** Voltage at the load from the phasors, or null when the cable cannot carry this current to it. */
  atLoad: number | null;
  lossW: number;
}

export function dropOf(c: CableInput): Drop {
  const dc = c.supply === "dc";
  const r = resistance20(c.metal, c.area) * hotter(c.metal, c.celsius);
  const x = dc ? 0 : c.x;
  const pf = dc ? 1 : c.pf;
  const sin = Math.sqrt(1 - pf ** 2);
  const k = c.supply === "three" ? Math.sqrt(3) : 2;
  const ohm = (k * c.amps * c.length) / 1000;
  const along = ohm * (r * pf + x * sin);
  const across = ohm * (x * pf - r * sin);
  const left = c.v ** 2 - across ** 2;
  const atLoad = left > 0 ? Math.sqrt(left) - along : -1;
  return {
    r,
    x,
    k,
    volts: along,
    percent: (100 * along) / c.v,
    atLoad: atLoad > 0 ? atLoad : null,
    lossW: ((c.supply === "three" ? 3 : 2) * c.amps ** 2 * r * c.length) / 1000,
  };
}

/** The smallest standard size with at most this drop, percent, or null if none is large enough. */
export const smallestSize = (c: CableInput, limit: number): number | null => sizesOf(c.metal).find((area) => dropOf({ ...c, area }).percent <= limit + 1e-9) ?? null;

/** The length at which the drop is that, m. */
export const longest = (c: CableInput, limit: number): number => (c.length * limit) / dropOf(c).percent;
