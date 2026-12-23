/** Loads whose power depends on the voltage: constant impedance, current and power (ZIP). */

import type { LoadDoc, NetworkDoc } from "./types";

export const LOAD_MODELS = { power: "Constant power", current: "Constant current", impedance: "Constant impedance", mixed: "Mixed (ZIP)" };
export type LoadModel = keyof typeof LOAD_MODELS;

const PARTS = ["const_z_p_percent", "const_i_p_percent", "const_z_q_percent", "const_i_q_percent"] as const;
const parts = (l: LoadDoc) => PARTS.map((name) => l[name] ?? 0);

export function modelOf(l: LoadDoc): LoadModel {
  const [zp, ip, zq, iq] = parts(l);
  const all = (z: number, i: number) => zp === z && zq === z && ip === i && iq === i;
  return all(0, 0) ? "power" : all(100, 0) ? "impedance" : all(0, 100) ? "current" : "mixed";
}

/** The parts that can be chosen, in percent; the rest is constant power. */
export const SHARES = [
  { of: "P", impedance: "const_z_p_percent", current: "const_i_p_percent" },
  { of: "Q", impedance: "const_z_q_percent", current: "const_i_q_percent" },
] as const;

export function setModel(l: LoadDoc, model: LoadModel): void {
  const [impedance, current] = { power: [0, 0], current: [0, 100], impedance: [100, 0], mixed: [40, 30] }[model];
  for (const name of PARTS) delete l[name];
  if (impedance) l.const_z_p_percent = l.const_z_q_percent = impedance;
  if (current) l.const_i_p_percent = l.const_i_q_percent = current;
}

/**
 * The same network for a calculation that knows constant power and shunts only. A constant impedance
 * is a shunt. Constant currents become constant power at 1 pu; `buses` has where that is.
 */
export function withoutVoltageDependence(net: NetworkDoc): { net: NetworkDoc; buses: number[] } {
  const out = { ...net, loads: [...net.loads], shunts: [...net.shunts] };
  const buses = new Set<number>();
  net.loads.forEach((l, k) => {
    if (modelOf(l) === "power") return;
    const [zp, ip, zq, iq] = parts(l).map((x) => x / 100);
    const { bus, in_service } = l;
    const q = l.q_mvar ?? 0;
    out.loads[k] = { bus, in_service, p_mw: l.p_mw * (1 - zp), q_mvar: q * (1 - zq) };
    out.shunts.push({ bus, in_service, g_mw: l.p_mw * zp, b_mvar: -q * zq });
    if ((ip && l.p_mw) || (iq && q)) buses.add(bus);
  });
  return { net: out, buses: [...buses].sort((a, b) => a - b) };
}
