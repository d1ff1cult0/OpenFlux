import { describe, expect, it } from "vitest";
import { bestSchedule, type Battery } from "./battery";

/** Made-up prices between -90 and 110 EUR/MWh, always the same for a seed. */
function synthetic(seed: number, n: number): number[] {
  let s = seed;
  return Array.from({ length: n }, () => Math.round((s = (s * 16807) % 2147483647) / 2147483647 * 200) - 90);
}

/** Replays a schedule: whatever the solver says, this is what it earns, and it must be possible. */
function replay(prices: number[], step: number, power: number[], { hours, efficiency, cost }: Battery) {
  let [stored, earned] = [0, 0];
  for (const [i, p] of power.entries()) {
    expect(Math.abs(p)).toBeLessThanOrEqual(1 + 1e-9);
    stored -= p > 0 ? p * step : (p * step * efficiency) / 100;
    expect(stored).toBeGreaterThan(-1e-9);
    expect(stored).toBeLessThan(hours + 1e-9);
    earned += p * step * (prices[i] - (p > 0 ? cost : 0));
  }
  expect(stored).toBeCloseTo(0, 9);
  return earned;
}

describe("the best schedule of a battery", () => {
  it("buys in the cheapest hour and sells in the dearest", () => {
    const s = bestSchedule([50, 20, 60, 100], 1, { hours: 1, efficiency: 100, cost: 0 });
    expect(s.power).toEqual([0, -1, 0, 1]);
    expect(s.stored).toEqual([0, 1, 1, 0]);
    expect(s.earned).toBeCloseTo(80, 9);
  });

  it("needs more than an hour to charge when energy is lost, and the last part comes from the next cheapest hour", () => {
    // 1 MWh delivered takes 1.25 MWh: a whole hour at 20 and a quarter at 50.
    const s = bestSchedule([50, 20, 60, 100], 1, { hours: 1, efficiency: 80, cost: 0 });
    expect(s.power).toEqual([-0.25, -1, 0, 1]);
    expect(s.earned).toBeCloseTo(100 - 20 - 12.5, 9);
    expect(s.bought).toBeCloseTo(1.25, 9);
    expect(s.delivered).toBeCloseTo(1, 9);
  });

  it("does nothing when the difference does not pay for the losses or the costs", () => {
    expect(bestSchedule([90, 100], 1, { hours: 1, efficiency: 85, cost: 0 }).power).toEqual([0, 0]);
    expect(bestSchedule([20, 100], 1, { hours: 1, efficiency: 100, cost: 81 }).earned).toBe(0);
    expect(bestSchedule([20, 100], 1, { hours: 1, efficiency: 100, cost: 79 }).earned).toBeCloseTo(1, 9);
  });

  it("adds taxes and fees to what it buys, and then leaves out what no longer pays", () => {
    // Two MWh bought at 20 and 50, each with 30 on top, and sold at 100 and 70.
    const prices = [20, 100, 50, 70];
    expect(bestSchedule(prices, 1, { hours: 1, efficiency: 100, cost: 0 }).earned).toBeCloseTo(100, 9);
    const s = bestSchedule(prices, 1, { hours: 1, efficiency: 100, cost: 0, fee: 30 });
    expect(s.power).toEqual([-1, 1, 0, 0]);
    expect(s.earned).toBeCloseTo(50, 9);
  });

  it("earns with prices below zero without charging and discharging at the same time", () => {
    // Paid to buy twice, with an emptying in between at a price below zero.
    const s = bestSchedule([-100, -10, -100, 0], 1, { hours: 1, efficiency: 100, cost: 0 });
    expect(s.power).toEqual([-1, 1, -1, 1]);
    expect(s.earned).toBeCloseTo(190, 9);
  });

  // The same problem as a mixed-integer linear program in SciPy 1.18 (HiGHS, gap 1e-9).
  it.each([
    [7, 24, { hours: 2, efficiency: 85, cost: 0 }, 937.75],
    [8, 24, { hours: 4, efficiency: 90, cost: 10 }, 798.666667],
    [9, 96, { hours: 1, efficiency: 88, cost: 0 }, 1023.597273],
    [10, 96, { hours: 2, efficiency: 87, cost: 5 }, 1049.779885],
    [11, 24, { hours: 0.5, efficiency: 100, cost: 0 }, 319.5],
    [12, 96, { hours: 8, efficiency: 70, cost: 0 }, 1176.357143],
  ])("is as good as a mixed-integer program (prices %i, %i steps)", (seed, n, battery, expected) => {
    const prices = synthetic(seed, n);
    const s = bestSchedule(prices, 24 / n, battery);
    expect(s.earned).toBeCloseTo(expected, 5);
    expect(replay(prices, 24 / n, s.power, battery)).toBeCloseTo(expected, 5);
  });
});
