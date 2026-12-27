import { describe, expect, it } from "vitest";
import { motorAt, pullOutSlip, synchronous, thevenin, type Motor } from "./inductionMotor";

/** A. Knight, University of Calgary: andymikeknight.github.io/machines/induction/im_circuit_examples.html
 * The question has X2 = 0.756 Ω, the solution calculates with 0.765 (Z2 = 10.32 + j0.765), so that is here. */
const CALGARY: Motor = { v: 480, hz: 60, poles: 6, delta: true, r1: 0.461, x1: 0.51, r2: 0.258, x2: 0.765, xm: 30.74, rotational: 1300 };
/** A. Stolp, University of Utah, ECE 3600: my.ece.utah.edu/~ece3600/Notes_Ind_mot_Ex.pdf, examples 1, 2 and 4. */
const UTAH: Motor = { v: 480, hz: 60, poles: 6, delta: true, r1: 0.48, x1: 0.5, r2: 0.6, x2: 0.6, xm: 30, rotational: 950 };
const STAR: Motor = { v: 480, hz: 60, poles: 4, delta: false, r1: 1, x1: 2, r2: 0.6, x2: 2, xm: 75, rotational: 300 };

/** Equal to a published number, to its last digit. */
const as = (got: number, want: string) => expect(Math.abs(got - Number(want)), `${got} for ${want}`).toBeLessThanOrEqual(0.51 * 10 ** -(want.split(".")[1]?.length ?? 0));

describe("induction motor", () => {
  it("gives the example of the University of Calgary", () => {
    expect(synchronous(CALGARY)).toBe(1200);
    const p = motorAt(CALGARY, (1200 - 1170) / 1200);
    as(p.i1, "47.0");
    as(p.input / 1000, "61.8");
    as(p.gap / 1000, "58.7");
    as(p.torque, "467");
    as(p.shaft / 1000, "55.95");
    // The page prints an efficiency of 88.9 %, which does not follow from its own 55.95 kW and 61.8 kW.
    expect(p.efficiency).toBeCloseTo(55.95 / 61.8, 2);
    const t = thevenin(CALGARY);
    as(t.v, "472.1");
    as(t.z.re, "0.446");
    as(t.z.im, "0.508");
    as(pullOutSlip(CALGARY), "0.191");
    as(motorAt(CALGARY, pullOutSlip(CALGARY)).torque, "1482");
    as(motorAt(CALGARY, 1).torque, "649");
  });

  it("gives the examples of the University of Utah", () => {
    const p = motorAt(UTAH, 0.04);
    as(p.i1, "34.59");
    as(p.line, "59.91");
    as(p.statorLoss / 1000, "1.723");
    as(p.gap / 1000, "41.72");
    as(p.mechanical / 1000, "40.05");
    as(p.torque, "332");
    as(p.shaft / 1000, "39.105");
    as(p.shaftTorque, "324.152");
    as(100 * p.efficiency!, "90.006");
    as(100 * pullOutSlip(UTAH), "50.287");
    as(motorAt(UTAH, pullOutSlip(UTAH)).torque, "1605");
    // The question of example 4 gives the current as 24 A.
    as(motorAt(STAR, 0.06).line, "24.0");
    expect(motorAt(STAR, 0.06).gap / 16122).toBeCloseTo(1, 3);
  });

  it("keeps its powers in balance and has its largest torque at the pull-out slip", () => {
    for (const m of [CALGARY, UTAH, STAR]) {
      for (const slip of [0.01, 0.05, 0.3, 1]) {
        const p = motorAt(m, slip);
        expect(p.input / (p.statorLoss + p.rotorLoss + p.shaft + m.rotational)).toBeCloseTo(1, 10);
        expect(p.pf).toBeCloseTo(p.input / (Math.sqrt(3) * m.v * p.line), 10);
      }
      const best = motorAt(m, pullOutSlip(m)).torque;
      for (const k of [0.9, 0.99, 1.01, 1.1]) expect(motorAt(m, k * pullOutSlip(m)).torque).toBeLessThan(best);
    }
  });

  it("gives no torque at synchronous speed, and a third of current and torque in star", () => {
    const idle = motorAt(CALGARY, 0);
    expect(idle.torque).toBe(0);
    expect(idle.efficiency).toBeNull();
    const [delta, star] = [motorAt(CALGARY, 1), motorAt({ ...CALGARY, delta: false }, 1)];
    expect(delta.line / star.line).toBeCloseTo(3, 10);
    expect(delta.torque / star.torque).toBeCloseTo(3, 10);
  });
});
