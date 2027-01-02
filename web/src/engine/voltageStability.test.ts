import { describe, expect, it } from "vitest";
import { abs, add, c, conj, div, mul, scale } from "../learn/physics";
import { curve, lineAt, loadAtVoltage, nose, resonance, source, voltages, type Feeder } from "./voltageStability";

const BASE: Feeder = { kv: 110, r: 12, x: 40, pf: 0.95, leading: false, mvar: 0 };
const FEEDERS: Feeder[] = [
  BASE,
  { ...BASE, mvar: 20 },
  { ...BASE, pf: 0.9 },
  { ...BASE, pf: 0.97, leading: true },
  { ...BASE, pf: 1, r: 0 },
  { kv: 20, r: 4, x: 3, pf: 0.9, leading: false, mvar: 2 },
];

/** Voltage of the source that a load and its voltage need, kV, from the currents alone. */
function needed(f: Feeder, mw: number, kv: number): number {
  const v = c(kv / Math.sqrt(3));
  const q = mw * Math.tan(Math.acos(f.pf)) * (f.leading ? -1 : 1);
  const load = conj(div(scale(c(mw, q), 1 / 3), v));
  const capacitors = mul(c(0, f.mvar / f.kv ** 2), v);
  return Math.sqrt(3) * abs(add(v, mul(c(f.r, f.x), add(load, capacitors))));
}

describe("PV curve of a load behind a line", () => {
  it("agrees with the power flow and the continuation power flow of OpenFlux", () => {
    // openflux solve, and openflux cpf --direction load-only, version 0.23.0, on the same two buses with 47.5 MW.
    const reference: [Partial<Feeder>, { max: number; at: number; v: number; loss: number }][] = [
      [{ mvar: 20 }, { max: 92.70334871899534, at: 0.6004603585915457, v: 0.943389407646593, loss: 2.51953808597678 }],
      [{ pf: 0.9 }, { max: 77.78924613577682, at: 0.546175810232251, v: 0.840675647658752, loss: 3.9087792254922538 }],
      [{ pf: 0.97, leading: true }, { max: 134.3612439114309, at: 0.6914249958769592, v: 0.9770209382531714, loss: 2.491333594565537 }],
    ];
    for (const [change, r] of reference) {
      const f = { ...BASE, ...change };
      expect(nose(f).mw).toBeCloseTo(r.max, 6);
      expect(nose(f).kv / f.kv).toBeCloseTo(r.at, 5);
      const kv = voltages(f, 47.5)![0];
      expect(kv / f.kv).toBeCloseTo(r.v, 7);
      const mva = 47.5 / f.pf;
      expect(lineAt(f, { mw: 47.5, mva, mvar: Math.sqrt(mva ** 2 - 47.5 ** 2) * (f.leading ? -1 : 1), kv }).lossMw).toBeCloseTo(r.loss, 6);
    }
  });

  it("gives voltages that need exactly the voltage of the source", () => {
    for (const f of FEEDERS) {
      const top = nose(f);
      for (const share of [0.05, 0.4, 0.8, 0.999]) for (const kv of voltages(f, share * top.mw)!) expect(needed(f, share * top.mw, kv)).toBeCloseTo(f.kv, 6);
      expect(needed(f, top.mw, top.kv)).toBeCloseTo(f.kv, 6);
      for (const p of curve(f).slice(0, -1)) expect(needed(f, p.mw, p.kv)).toBeCloseTo(f.kv, 5);
    }
  });

  it("has no voltage beyond the nose, and two just before it", () => {
    for (const f of FEEDERS) {
      const top = nose(f).mw;
      expect(voltages(f, top * (1 + 1e-9))).toBeNull();
      const [high, low] = voltages(f, top * (1 - 1e-9))!;
      expect(high).toBeGreaterThan(low);
    }
  });

  it("finds the load at which the voltage reaches a limit", () => {
    for (const f of FEEDERS) {
      const p = loadAtVoltage(f, 0.9 * f.kv)!;
      if (p.kv > nose(f).kv) expect(voltages(f, p.mw)![0]).toBeCloseTo(p.kv, 8);
      // More load than that goes below the limit.
      if (p.mw * 1.001 < nose(f).mw) expect(voltages(f, p.mw * 1.001)![0]).toBeLessThan(0.9 * f.kv);
    }
    // Below the voltage of the nose the nose itself is the limit, and above the one without load there is none.
    expect(loadAtVoltage(BASE, 0.3 * BASE.kv)).toEqual(nose(BASE));
    expect(loadAtVoltage(BASE, 1.01 * BASE.kv)).toBeNull();
  });

  it("starts at the voltage without load, which capacitors raise", () => {
    expect(voltages(BASE, 0)![0]).toBeCloseTo(110, 9);
    const f = { ...BASE, mvar: 20 };
    expect(voltages(f, 0)![0]).toBeCloseTo(source(f).kv, 9);
    expect(source(f).kv).toBeGreaterThan(110);
    expect(source({ ...BASE, r: 0, mvar: 0.5 * resonance(BASE) }).kv).toBeCloseTo(220, 9);
  });
});
