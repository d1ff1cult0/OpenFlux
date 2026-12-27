import { describe, expect, it } from "vitest";
import { abs, add, argDeg, c, phases, polar, sequence, sub } from "../learn/physics";
import { setOfNegative, setOfPositive, setOfZero, unbalanceOf } from "./symmetrical";

const CASES = [
  [polar(100, 0), polar(80, -130), polar(110, 115)],
  [polar(10, 0), polar(10, 180), c(0)],
  [c(3, -4), c(-7, 2), c(0.5, 9)],
] as const;

describe("symmetrical components", () => {
  it("gives both directions of a published example", () => {
    // ABB Protective Relay School, Symmetrical Components Examples and Application (2013), slide 53.
    const v = phases(c(-0.307), c(0.644), c(-0.356));
    expect(abs(v.a)).toBeLessThan(0.02);
    expect(Math.abs(abs(v.b) - 0.976)).toBeLessThan(0.02);
    expect(Math.abs(argDeg(v.b) + 117.5)).toBeLessThan(1);
    const s = sequence(c(0), polar(0.976, -117.5), polar(0.976, 117.5));
    expect(Math.abs(s.zero.re + 0.307)).toBeLessThan(0.01);
    expect(Math.abs(s.pos.re - 0.644)).toBeLessThan(0.02);
    expect(Math.abs(s.neg.re + 0.356)).toBeLessThan(0.02);
  });

  it("adds up to the three phasors again", () => {
    for (const given of CASES) {
      const s = sequence(...given);
      const sets = [setOfZero(s.zero), setOfPositive(s.pos), setOfNegative(s.neg)];
      given.forEach((phasor, i) => expect(abs(sub(add(add(sets[0][i], sets[1][i]), sets[2][i]), phasor))).toBeLessThan(1e-9));
    }
  });

  it("measures how unbalanced they are", () => {
    const balanced = unbalanceOf(...setOfPositive(polar(230, 17)));
    expect(balanced.negative).toBeCloseTo(0, 9);
    expect(balanced.lines).toBeCloseTo(0, 9);
    // One line open: the positive and the negative sequence are equally large, and there is no zero sequence.
    const open = unbalanceOf(...CASES[1]);
    expect(open.negative).toBeCloseTo(100, 9);
    expect(open.zero).toBeCloseTo(0, 9);
    expect(unbalanceOf(...setOfNegative(c(1))).negative).toBeNull();
    expect(unbalanceOf(c(0), c(0), c(0))).toEqual({ negative: null, zero: null, lines: null });
    // A zero sequence does not reach the voltages between the lines.
    expect(unbalanceOf(...setOfZero(c(1))).lines).toBeNull();
  });
});
