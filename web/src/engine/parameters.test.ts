import { describe, expect, it } from "vitest";
import { lineData, matpowerRow, short, transformerData } from "./parameters";

const LINE = { sbase: 100, v: 110, km: 60, r: 0.1188, x: 0.39, c: 9, amps: 645, circuits: 2, hz: 50 };
const TRANSFORMER = { sbase: 100, sn: 40, vn1: 115, vn2: 21, vb1: 110, vb2: 20, uk: 16.2, pk: 136, p0: 18, i0: 0.05, tapPos: 3, tapStep: 1.25 };

describe("branch data from datasheets", () => {
  // The expected values are from the internal case of pandapower 3.5 for the same elements
  // (trafo_model="pi", whose magnetising admittance is that of the shunt here).
  it("agrees with pandapower for a line with two circuits", () => {
    const line = lineData(LINE);
    expect(line.r).toBeCloseTo(0.029454545454545455, 12);
    expect(line.x).toBeCloseTo(0.09669421487603307, 12);
    expect(line.b).toBeCloseTo(0.04105433279711142, 12);
    expect(line.rate).toBeCloseTo(Math.sqrt(3) * 110 * 1.29, 9);
  });

  it("agrees with pandapower for a transformer with other rated voltages and a tap", () => {
    const t = transformerData(TRANSFORMER);
    expect(t.r).toBeCloseTo(0.00937125, 12);
    expect(t.x).toBeCloseTo(0.44641414889056497, 12);
    expect(t.tap).toBeCloseTo(1.033008658008658, 12);
    expect(t.gs / 100).toBeCloseTo(0.000163265306122449, 12);
    expect(t.bs / 100).toBeCloseTo(-7.90729967082208e-5, 12);
  });

  it("agrees with the hand calculation of the per-unit lesson", () => {
    // 50 MVA, 150/36 kV, 10 %: 0.2 pu on 100 MVA and 45 ohm on the 150 kV side.
    const t = transformerData({ ...TRANSFORMER, sn: 50, vn1: 150, vn2: 36, vb1: 150, vb2: 36, uk: 10, pk: 0, p0: 0, i0: 0, tapPos: 0 });
    expect(t.x).toBeCloseTo(0.2, 12);
    expect(t.tap).toBeCloseTo(1, 12);
    expect(t.z1Ohm).toBeCloseTo(45, 12);
    expect(Object.is(t.bs, 0)).toBe(true);
  });

  it("gives a long line without losses its closed form", () => {
    const line = lineData({ ...LINE, r: 0, v: 400, x: 0.3, c: 12, km: 500, circuits: 1 });
    const angle = Math.sqrt(line.x * line.b);
    expect(line.long.x).toBeCloseTo((line.x * Math.sin(angle)) / angle, 12);
    expect(line.long.b).toBeCloseTo((line.b * Math.tan(angle / 2)) / (angle / 2), 12);
    expect(line.long.r).toBe(0);
    // Loaded with its natural load, a line needs no reactive power: x I² = b V².
    expect((line.naturalLoad! / 100) ** 2 * line.x).toBeCloseTo(line.b, 12);
  });

  it("writes a MATPOWER row", () => {
    expect(matpowerRow(lineData(LINE))).toContain("1 2 0.0294545 0.0966942 0.0410543 245.78 245.78 245.78 0 0 1 -360 360;");
    expect(short(1.2e-9)).toBe("0.0000000012");
  });
});
