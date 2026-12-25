import { describe, expect, it } from "vitest";
import { randomFrom } from "./assignment";
import { costOf, dispatch, parseUnits, range, type Unit } from "./economic";

const THREE = "500 5.3 0.004 200 450\n400 5.5 0.006 150 350\n200 5.8 0.009 100 225";

/** Random units; some have a constant marginal cost, and with `losses` some have losses. */
function some(seed: number, losses: boolean): Unit[] {
  const random = randomFrom(`dispatch ${seed}`);
  return Array.from({ length: 2 + Math.floor(random() * 5) }, (_, i) => {
    const min = Math.round(random() * 100);
    return { name: `${i}`, a: 100 * random(), b: Math.round(5 + 40 * random()), c: random() < 0.3 ? 0 : 0.05 * random(), min, max: min + 20 + Math.round(random() * 300), loss: losses && random() < 0.6 ? 2e-4 * random() : 0 };
  });
}

describe("economic dispatch", () => {
  it("gives the results of worked examples in the books", () => {
    const free = dispatch(parseUnits(THREE), 800);
    expect(free.lambda).toBeCloseTo(8.5, 9);
    [400, 250, 150].forEach((p, i) => expect(free.shares[i].p).toBeCloseTo(p, 7));
    // With unit 1 at its limit.
    const tight = dispatch(parseUnits(THREE), 975);
    expect(tight.lambda).toBeCloseTo(9.4, 9);
    [450, 325, 200].forEach((p, i) => expect(tight.shares[i].p).toBeCloseTo(p, 7));
    expect(tight.shares.map((s) => s.at)).toEqual(["max", null, null]);
    expect(tight.rounds!.map((r) => r.fixed.length)).toEqual([1, 0]);
    // With losses.
    const lossy = dispatch(parseUnits("200 7.0 0.008 10 85 0.000218\n180 6.3 0.009 10 80 0.000228\n140 6.8 0.007 10 70 0.000179"), 150);
    expect(lossy.lambda).toBeCloseTo(7.6789, 4);
    [35.0907, 64.1317, 52.4767].forEach((p, i) => expect(lossy.shares[i].p).toBeCloseTo(p, 3));
    expect(lossy.losses).toBeCloseTo(1.6991, 3);
  });

  it("cannot be made cheaper by moving output from one unit to another", () => {
    for (const losses of [false, true])
      for (let seed = 0; seed < 400; seed++) {
        const units = some(seed, losses);
        const [least, most] = range(units);
        const demand = least + (most - least) * randomFrom(`demand ${seed}`)();
        const r = dispatch(units, demand);
        const p = r.shares.map((s) => s.p);
        p.forEach((v, i) => expect(v >= units[i].min - 1e-6 && v <= units[i].max + 1e-6).toBe(true));
        expect(p.reduce((sum, v) => sum + v, 0) - r.losses).toBeCloseTo(demand, 6);
        for (const step of [0.01, 1, 10])
          for (let i = 0; i < units.length; i++)
            for (let k = 0; k < units.length; k++) {
              if (i === k || p[i] - step < units[i].min) continue;
              // What unit k must make more, so that as much reaches the load.
              const net = (n: number, v: number) => v - units[n].loss * v * v;
              const goal = net(k, p[k]) + net(i, p[i]) - net(i, p[i] - step);
              const B = units[k].loss;
              const more = B ? (1 - Math.sqrt(Math.max(0, 1 - 4 * B * goal))) / (2 * B) : goal;
              if (more > units[k].max || 4 * B * goal > 1) continue;
              const change = costOf(units[i], p[i] - step) - costOf(units[i], p[i]) + costOf(units[k], more) - costOf(units[k], p[k]);
              expect(change, `seed ${seed}, ${i} to ${k}`).toBeGreaterThan(-1e-6);
            }
      }
  });

  it("comes out the same by hand", () => {
    let withLimits = 0;
    for (let seed = 0; seed < 400; seed++) {
      const units = some(seed, false).map((u) => ({ ...u, c: u.c || 0.01 }));
      const [least, most] = range(units);
      const r = dispatch(units, least + (most - least) * (0.02 + 0.96 * randomFrom(`d${seed}`)()));
      const last = r.rounds!.at(-1)!;
      if (r.rounds!.length > 2) withLimits++;
      last.p.forEach((p, i) => expect(p).toBeCloseTo(r.shares[i].p, 5));
      if (r.shares.some((s) => !s.at)) expect(last.lambda).toBeCloseTo(r.lambda, 6);
    }
    expect(withLimits).toBeGreaterThan(20);
  });

  it("uses units with a constant cost in the order of that cost", () => {
    const r = dispatch(parseUnits("0 40 0 0 100\n0 10 0 0 100\n0 25 0 0 100"), 150);
    expect(r.shares.map((s) => Math.round(s.p * 1e6) / 1e6)).toEqual([0, 100, 50]);
    expect(r.lambda).toBeCloseTo(25, 9);
    expect(r.rounds).toBeNull();
  });

  it("says what is wrong", () => {
    expect(() => parseUnits("1 2 3")).toThrow("Unit 1");
    expect(() => parseUnits("1 2 -0.1 0 100")).toThrow("negative");
    expect(() => parseUnits("1 2 0.1 0 100 0.02")).toThrow("per unit");
    expect(() => dispatch(parseUnits(THREE), 2000)).toThrow("from 450 to 1025 MW");
  });
});
