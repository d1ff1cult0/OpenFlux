import { describe, expect, it } from "vitest";
import { abs, add, c, mul, polar, sub } from "../learn/physics";
import { currentOf, dropOf, longest, resistance20, sizesOf, smallestSize, type CableInput } from "./voltageDrop";

const CABLE: CableInput = { supply: "three", metal: "cu", v: 400, amps: 63, pf: 0.85, length: 80, area: 25, celsius: 20, x: 0.08 };
const CASES: CableInput[] = [
  CABLE,
  { ...CABLE, metal: "al", celsius: 70, area: 150, amps: 220, length: 200 },
  { ...CABLE, supply: "one", v: 230, amps: 16, area: 2.5, length: 30, pf: 1, celsius: 70 },
  { ...CABLE, supply: "dc", v: 48, amps: 20, area: 6, length: 12 },
];

describe("voltage drop in a cable", () => {
  it("gives the voltage of a published example", () => {
    // Glasgow Caledonian University, week 8, example 1: 250 kW at 400 V behind 10.56 + j12.78 Ω, seen from 11 kV.
    // The solution has 6491.7 V per phase at the start, and 13.12 A.
    const like = { ...CABLE, v: Math.sqrt(3) * 6491.7, amps: 13.12, pf: 1, length: 1000, x: 12.78 };
    const drop = dropOf({ ...like, area: resistance20("cu", 1.5) * (1.5 / 10.56) });
    expect(drop.r).toBeCloseTo(10.56, 9);
    expect(Math.abs(drop.atLoad! - 11000)).toBeLessThan(1);
    // Its first part, 138.5 V per phase, is that of the usual formula.
    expect(Math.abs(drop.volts / Math.sqrt(3) - 138.5)).toBeLessThan(0.5);
  });

  it("agrees with the phasors at both ends", () => {
    for (const cable of CASES) {
      const d = dropOf(cable);
      const pf = cable.supply === "dc" ? 1 : cable.pf;
      // Voltage to the star point, or across both conductors.
      const scale = cable.supply === "three" ? Math.sqrt(3) : 1;
      const conductors = cable.supply === "three" ? 1 : 2;
      const z = c((conductors * d.r * cable.length) / 1000, (conductors * d.x * cable.length) / 1000);
      const load = c(d.atLoad! / scale, 0);
      const i = polar(cable.amps, (-Math.acos(pf) * 180) / Math.PI);
      const start = add(load, mul(z, i));
      expect(abs(start) * scale).toBeCloseTo(cable.v, 8);
      // The usual formula leaves out the part across; that is little in a cable.
      expect(Math.abs(cable.v - d.atLoad! - d.volts) / cable.v).toBeLessThan(0.001);
      expect((sub(start, load).re * scale) / d.volts).toBeCloseTo(1, 9);
      expect(d.lossW).toBeCloseTo(((cable.supply === "three" ? 3 : 1) * z.re) * cable.amps ** 2, 8);
    }
  });

  it("finds the smallest size and the greatest length for a limit", () => {
    for (const cable of CASES) {
      const size = smallestSize(cable, 3)!;
      const smaller = sizesOf(cable.metal).filter((s) => s < size);
      expect(dropOf({ ...cable, area: size }).percent).toBeLessThanOrEqual(3);
      for (const area of smaller) expect(dropOf({ ...cable, area }).percent).toBeGreaterThan(3);
      expect(dropOf({ ...cable, length: longest(cable, 3) }).percent).toBeCloseTo(3, 9);
    }
    expect(smallestSize({ ...CABLE, length: 1e6 }, 3)).toBeNull();
  });

  it("has a current from the power, and sizes that are not standard", () => {
    expect(currentOf({ supply: "three", v: 400, pf: 0.8 }, 22.17)).toBeCloseTo(40, 1);
    expect(currentOf({ supply: "dc", v: 48, pf: 0.1 }, 0.96)).toBeCloseTo(20, 9);
    // 12 AWG, 3.31 mm²: between the resistances of 2.5 and 4 mm².
    expect(resistance20("cu", 3.31)).toBeGreaterThan(4.61);
    expect(resistance20("cu", 3.31)).toBeLessThan(7.41);
    expect(dropOf({ ...CABLE, amps: 1e5 }).atLoad).toBeNull();
  });
});
