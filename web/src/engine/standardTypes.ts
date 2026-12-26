/**
 * Standard overhead lines, cables and transformers for a branch of a network. The values are
 * standard types of pandapower, written to standardTypes.json by web/library/standard_types.py.
 */

import { lineData, transformerData, type LineResult, type TransformerResult } from "./parameters";
import table from "./standardTypes.json";
import type { BranchDoc, NetworkDoc } from "./types";

export interface LineType {
  name: string;
  kind: "cable" | "overhead";
  /** Voltage that it is made for, kV. */
  kv: number;
  /** Ohm and nF per km. */
  r: number;
  x: number;
  c: number;
  amps: number;
}

export interface TransformerType {
  name: string;
  /** MVA. */
  sn: number;
  /** Rated voltages, kV. */
  hv: number;
  lv: number;
  /** Short-circuit voltage and the part of it from the load losses, percent. */
  uk: number;
  ukr: number;
  /** No-load losses, kW, and current, percent. */
  p0: number;
  i0: number;
  /** Size of a tap step, percent. */
  step: number;
  group: string;
}

export const LINE_TYPES = table.lines as LineType[];
export const TRANSFORMER_TYPES = table.transformers as TransformerType[];
export const LICENCE_URL = "https://github.com/d1ff1cult0/OpenFlux/blob/main/web/library/LICENSE.pandapower";

/** The frequency that the reactances are for. */
export const HZ = 50;

/** A type is offered up to this far from the voltage that it is made for: 380 kV types for 400 kV, and 10 kV types for 11 kV. */
const MARGIN = 0.1 + 1e-9;
const suits = (type: number, bus: number) => Math.abs(bus / type - 1) <= MARGIN;

const list = new Intl.ListFormat("en-GB");
/** The voltages of all types, for someone whose network has another one. */
export const LINE_VOLTAGES = list.format([...new Set(LINE_TYPES.map((t) => String(t.kv)))]);
export const TRANSFORMER_VOLTAGES = list.format([...new Set(TRANSFORMER_TYPES.map((t) => `${t.hv}/${t.lv}`))]);

/** The names of the types without the voltage, which is that of the bus. */
export const shortName = (t: LineType) => (t.kind === "overhead" ? t.name.replace(/ [\d.]+$/, "") : t.name);
/** What the name says about the conductor, for someone who does not know these names. */
export function conductor({ name, kind }: LineType): string {
  const [, metal, steel] = /^(\d+)-AL1\/(\d+)/.exec(name) ?? [];
  if (kind === "overhead") return `${metal} mm² of aluminium around ${steel} mm² of steel.`;
  return `${/x(\d+)/.exec(name)![1]} mm² of ${name.startsWith("NA") ? "aluminium" : "copper"} per phase.`;
}
/** Conductors per phase for which pandapower has the reactance; it has the resistance and current of one. */
export const bundle = (t: LineType) => ({ 220: 2, 380: 4 })[t.kv] ?? 1;

export interface Ends {
  /** Base voltages of the first and second bus, kV. */
  from: number;
  to: number;
  sbase: number;
}

export function endsOf(n: NetworkDoc, b: BranchDoc): Ends {
  const kv = (id: number) => n.buses.find((x) => x.id === id)?.base_kv ?? 0;
  return { from: kv(b.from), to: kv(b.to), sbase: n.base_mva };
}

/** The types for a branch between these voltages: lines on one level, and transformers between two. */
export function typesFor({ from, to }: Ends): { lines: LineType[] } | { transformers: TransformerType[] } {
  if (from === to) return { lines: LINE_TYPES.filter((t) => suits(t.kv, from)) };
  const [high, low] = [Math.max(from, to), Math.min(from, to)];
  return { transformers: TRANSFORMER_TYPES.filter((t) => suits(t.hv, high) && suits(t.lv, low)) };
}

/** `circuits` in parallel, on the voltage of the buses. */
export const lineOf = (t: LineType, { from, sbase }: Ends, km: number, circuits: number): LineResult => lineData({ sbase, v: from, km, r: t.r, x: t.x, c: t.c, amps: t.amps, circuits, hz: HZ });

/** `count` equal transformers in parallel at the neutral tap, with the high side at either end. */
export function transformerOf(t: TransformerType, { from, to, sbase }: Ends, count: number): TransformerResult {
  const [vn1, vn2] = from > to ? [t.hv, t.lv] : [t.lv, t.hv];
  const one = transformerData({ sbase, sn: t.sn, vn1, vn2, vb1: from, vb2: to, uk: t.uk, pk: loadLosses(t), p0: t.p0, i0: t.i0, tapPos: 0, tapStep: t.step });
  return { ...one, r: one.r / count, x: one.x / count, rate: one.rate * count, gs: one.gs * count, bs: one.bs * count };
}

/** kW at the rated current. */
export const loadLosses = (t: TransformerType) => Number((t.ukr * t.sn * 10).toPrecision(12));

type Data = Pick<BranchDoc, "kind" | "r_pu" | "x_pu" | "b_pu" | "tap_ratio" | "rate_a_mva">;

/** What a line or transformer puts in the branch. Nine digits are more than any solver needs, and keep a link short. */
export function branchFields({ r, x, b, rate, tap }: LineResult | TransformerResult): Data {
  const n = (v: number) => Number(v.toPrecision(9));
  return { kind: tap ? "transformer" : "line", r_pu: n(r), x_pu: n(x), b_pu: n(b), tap_ratio: n(tap || 1), rate_a_mva: n(rate) };
}

export function hasFields(b: BranchDoc, data: Data): boolean {
  const now: Data = { kind: b.kind ?? "line", r_pu: b.r_pu, x_pu: b.x_pu, b_pu: b.b_pu ?? 0, tap_ratio: b.tap_ratio ?? 1, rate_a_mva: b.rate_a_mva };
  return (Object.keys(data) as (keyof Data)[]).every((k) => now[k] === data[k]);
}

/** Fills in the branch. Its other ratings were those of what it was before, and only a transformer shifts the phase. */
export function fillBranch(b: BranchDoc, data: Data): void {
  Object.assign(b, data);
  for (const field of ["rate_b_mva", "rate_c_mva"] as const) if (b[field] != null) b[field] = data.rate_a_mva;
  if (data.kind === "line" && b.phase_shift_deg) b.phase_shift_deg = 0;
}
