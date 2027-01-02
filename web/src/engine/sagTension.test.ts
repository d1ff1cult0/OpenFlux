import { expect, test } from "vitest";
import { byHand, changed, hang, load, rulingSpan, stiffness, type Conductor, type Load } from "./sagTension";

/**
 * Bureau of Reclamation, Transmission Line Design Manual (1980), figure 9 and example 3: 403 mm² ACSR 26/7 "Drake" in a
 * span of 366 m. https://www.usbr.gov/tsc/techreferences/mands/mands-pdfs/TrnsLine.pdf
 */
const DRAKE: Conductor = { mass: 15.9657 / 9.80665, diameter: 28.14, area: 468, modulus: 74.188, expansion: 18.9 };
const SPAN = { length: 366, rise: 0 };
const BARE = load(DRAKE);

/** The manual gives the tension at the support. */
function horizontal(w: Load, support: number) {
  let [low, high] = [support / 2, support];
  for (let k = 0; k < 60; k++) {
    const h = (low + high) / 2;
    if (hang(SPAN, w, h).left < support) low = h;
    else high = h;
  }
  return low;
}

test("the manual's table of sag and tension by temperature", () => {
  const cold = hang(SPAN, BARE, horizontal(BARE, 20061));
  expect(Math.abs(cold.sag - 13.495)).toBeLessThan(0.005);
  for (const [celsius, sag, tension] of [[-1, 14.033, 19312], [15.5, 14.556, 18638], [32, 15.063, 18029], [49, 15.557, 17475]]) {
    // Its steps are of 30 °F, rounded to whole degrees in the table: the length grows by the same 315 · 10⁻⁶ each time.
    const steps = [-1, 15.5, 32, 49].indexOf(celsius) + 1;
    const s = changed(SPAN, DRAKE, cold, BARE, (steps * 30) / 1.8);
    expect(Math.abs(s.sag - sag)).toBeLessThan(0.01);
    expect(Math.abs(s.left / tension - 1)).toBeLessThan(0.001);
  }
});

test("the manual's ice and wind, and from there to the bare conductor after creep", () => {
  // Half an inch of ice at 57 lb/ft³, 4 lb/ft² of wind. The manual adds a constant of 0.30 lb/ft to the resultant.
  const heavy = load(DRAKE, 12.7, 191.52, 913);
  expect(heavy.down).toBeCloseTo(30.5625, 1);
  expect(heavy.side).toBeCloseTo(10.2551, 2);
  const w = { down: 36.6142, side: 0 };
  const iced = hang(SPAN, w, horizontal(w, 44482));
  expect(Math.abs(iced.sag - 13.97)).toBeLessThan(0.01);
  // It loads with the initial modulus and unloads with the final one: the difference is a stretch like the 0.842 mm/m.
  const initial = { ...DRAKE, modulus: 56.44 };
  const extra = 1e3 * iced.mean * (1 / stiffness(initial) - 1 / stiffness(DRAKE));
  const bare = changed(SPAN, DRAKE, iced, BARE, 0, 0.842 - extra);
  expect(Math.abs(bare.sag - 13.495)).toBeLessThan(0.02);
});

test("the manual's catenary: sag by span at one tension", () => {
  const a = 1152.7839;
  for (const [half, sag] of [[50, 1.084], [200, 17.393], [500, 110.144]]) expect(hang({ length: 2 * half, rise: 0 }, BARE, a * BARE.down).sag).toBeCloseTo(sag, 2);
});

test("length, mean tension and supports agree with the curve itself, also on a slope with wind", () => {
  for (const [rise, side] of [[0, 0], [60, 0], [-60, 12], [250, 30]]) {
    const span = { length: 400, rise };
    const s = hang(span, { down: 16, side }, 20000);
    expect(s.height(0)).toBeCloseTo(0, 9);
    expect(s.height(400)).toBeCloseTo(rise, 9);
    // The whole weight hangs on the supports: what goes up on both sides is the weight, in the plane of the pull.
    const up = (t: number) => Math.sqrt(t ** 2 - s.h ** 2);
    const high = Math.max(s.left, s.right);
    const low = Math.min(s.left, s.right);
    const pulls = [up(high) + up(low), up(high) - up(low)];
    expect(Math.min(...pulls.map((p) => Math.abs(p / (s.w * s.long) - 1)))).toBeLessThan(1e-9);
    // The sum over short pieces. Sideways it moves with the sag, in the ratio of wind to weight.
    const n = 20000;
    let long = 0;
    let least = Infinity;
    for (let k = 0; k < n; k++) {
      const [x, y] = [(400 * k) / n, (400 * (k + 1)) / n];
      const dy = s.height(y) - s.height(x);
      const dz = (rise / n - dy) * (side / 16);
      long += Math.hypot(400 / n, dy, dz);
      least = Math.min(least, s.height(x), s.height(y));
    }
    expect(long).toBeCloseTo(s.long, 4);
    expect(s.lowest.y).toBeCloseTo(least, 4);
    expect(s.mean).toBeGreaterThan(s.h);
    expect(s.mean).toBeLessThan(high);
  }
});

test("nothing changes without a change, and back again gives the start", () => {
  const span = { length: 300, rise: 25 };
  const start = hang(span, BARE, 25000);
  expect(changed(span, DRAKE, start, BARE, 0).h).toBeCloseTo(25000, 3);
  const iced = load(DRAKE, 20, 300);
  const there = changed(span, DRAKE, start, iced, -25);
  expect(there.h).toBeGreaterThan(25000);
  // Expansion is linear in the change, so 25 °C down and up again leaves (25 α)² of the length.
  const back = (1 + 25 * 18.9e-6) * (1 - 25 * 18.9e-6);
  expect(changed(span, DRAKE, there, BARE, 25, 1e3 * (1 / back - 1)).h).toBeCloseTo(25000, 1);
});

test("the cubic by hand is close to the catenary, and solves its own equation", () => {
  const start = hang(SPAN, BARE, 25000);
  for (const warmer of [-40, 0, 60]) {
    const hand = byHand(366, DRAKE, 25000, BARE.down, BARE.down, warmer);
    expect((hand.h ** 2 * (hand.h + hand.k)) / hand.m).toBeCloseTo(1, 9);
    const s = changed(SPAN, DRAKE, start, BARE, warmer);
    expect(Math.abs(hand.h / s.h - 1)).toBeLessThan(0.005);
    expect(Math.abs(hand.sag / s.sag - 1)).toBeLessThan(0.01);
  }
});

test("ruling span", () => {
  expect(rulingSpan([300, 300])).toBeCloseTo(300, 9);
  expect(rulingSpan([250, 300, 400])).toBeCloseTo(Math.sqrt((250 ** 3 + 300 ** 3 + 400 ** 3) / 950), 9);
});
