import { describe, expect, it } from "vitest";
import { around, oneMore, parseLimited, parseLoads, parseOffers, prices, type Market } from "./lmp";

const market = (lines: string, offers: string, loads: string): Market => ({ lines: parseLimited(lines), offers: parseOffers(offers), loads: parseLoads(loads) });
const close = (a: number[], b: number[], digits = 6) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i], digits));

/** Three equal lines, the limit on the one from the cheap unit to the load. */
const THREE = market("1 2 0.1\n1 3 0.1 80\n2 3 0.1", "1 20 300\n2 40 200", "3 150");
const PJM = market(
  "1 2 0.0281 400\n1 4 0.0304\n1 5 0.0064\n2 3 0.0108\n3 4 0.0297\n4 5 0.0297 240",
  "1 14 40\n1 15 170\n3 30 520\n4 40 200\n5 10 600",
  "2 300\n3 300\n4 400",
);

describe("locational marginal prices", () => {
  it("gives a price above every offer, as by hand", () => {
    // f13 = 2/3 P1 + 1/3 P2 = 80 and P1 + P2 = 150. One MW more at bus 3: 2 MW more from unit 2 and 1 MW less from unit 1.
    const r = prices(THREE);
    close(r.output, [90, 60]);
    close(r.price, [20, 40, 60]);
    close(r.flow, [10, 80, 70]);
    close(r.shadow, [0, 60, 0]);
    expect(r).toMatchObject({ ambiguous: false });
    expect(r.cost).toBeCloseTo(4200, 6);
    expect(r.unlimited).toBeCloseTo(3000, 6);
    close(oneMore(THREE, r, 3)!, [-1, 2]);
  });

  it("gives the prices of the PJM 5-bus system that pandapower finds", () => {
    // Network and costs: F. Li, R. Bo, "Small Test Systems for Power System Economic Studies", IEEE PES General Meeting 2010.
    const r = prices(PJM);
    close(r.price, [16.98, 26.38, 30, 39.94, 10], 2);
    expect(r.cost).toBeCloseTo(17479.9, 1);
    expect(r.flow[5]).toBeCloseTo(-240, 6);
  });

  it("has one price without a full line, and the difference between two zones is that of their last units", () => {
    const two = (limit: number) => prices(market(`1 2 0.1 ${limit}`, "1 20 500\n2 50 500", "1 100\n2 300"));
    close(two(0).price, [20, 20]);
    close(two(200).price, [20, 50]);
    expect(two(200).paid - two(200).received).toBeCloseTo(200 * 30, 6);
    expect(two(300).ambiguous).toBe(true);
    expect(two(200).ambiguous).toBe(false);
  });

  it("finds an optimum: the conditions for one hold in 400 random networks", () => {
    let seed = 7;
    const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    let congested = 0;
    let solved = 0;
    for (let k = 0; k < 400; k++) {
      const n = 3 + Math.floor(random() * 10);
      const line = (from: number, to: number) => ({ from, to, x: 0.01 + random() / 5, limit: random() < 0.6 ? 20 + random() * 150 : Infinity });
      const lines = Array.from({ length: n - 1 }, (_, i) => line(i + 2, 1 + Math.floor(random() * (i + 1))));
      for (let i = 0; i < n / 2; i++) {
        const from = 1 + Math.floor(random() * n);
        lines.push(line(from, 1 + ((from + Math.floor(random() * (n - 1))) % n)));
      }
      const offers = Array.from({ length: 2 + Math.floor(random() * 7) }, () => ({ bus: 1 + Math.floor(random() * n), price: Math.round(random() * 90 - 10), max: Math.round(random() * 200) }));
      const loads = Array.from({ length: 1 + Math.floor(random() * n) }, () => ({ bus: 1 + Math.floor(random() * n), mw: random() * 60 }));
      let r;
      try {
        r = prices({ lines, offers, loads });
      } catch (e) {
        expect((e as Error).message).toMatch(/cannot be served|together make at most/);
        continue;
      }
      solved++;
      const position = (b: number) => r.buses.indexOf(b);
      // The balance of every bus, and flows that follow from angles: the sum of x · flow around every loop is 0.
      const net = r.buses.map(() => 0);
      offers.forEach((o, i) => (net[position(o.bus)] += r.output[i]));
      loads.forEach((l) => (net[position(l.bus)] -= l.mw));
      lines.forEach((l, i) => {
        net[position(l.from)] -= r.flow[i];
        net[position(l.to)] += r.flow[i];
      });
      net.forEach((v) => expect(v).toBeCloseTo(0, 6));
      const angle = new Map([[lines[0].from, 0]]);
      for (let i = 0; i < n; i++)
        lines.forEach((l, j) => {
          if (angle.has(l.from) && !angle.has(l.to)) angle.set(l.to, angle.get(l.from)! - l.x * r.flow[j]);
          else if (angle.has(l.to) && !angle.has(l.from)) angle.set(l.from, angle.get(l.to)! + l.x * r.flow[j]);
        });
      lines.forEach((l, i) => expect(angle.get(l.from)! - angle.get(l.to)!).toBeCloseTo(l.x * r.flow[i], 6));
      // Within the limits; a unit that is not full does not earn, one that runs does not lose; only full lines have a price.
      offers.forEach((o, i) => {
        const gain = r.price[position(o.bus)] - o.price;
        expect(r.output[i]).toBeLessThan(o.max + 1e-6);
        expect(r.output[i]).toBeGreaterThan(-1e-6);
        if (r.output[i] < o.max - 1e-6) expect(gain).toBeLessThan(1e-6);
        if (r.output[i] > 1e-6) expect(gain).toBeGreaterThan(-1e-6);
      });
      lines.forEach((l, i) => {
        expect(Math.abs(r.flow[i])).toBeLessThan(l.limit + 1e-6);
        if (Math.abs(r.flow[i]) < l.limit - 1e-6) expect(r.shadow[i]).toBeCloseTo(0, 6);
      });
      // With these, strong duality proves the optimum: what the loads pay less what the units get is the rent of the full lines.
      const rent = lines.reduce((sum, l, i) => sum + (r.shadow[i] > 1e-9 ? r.shadow[i] * l.limit : 0), 0);
      expect(r.paid - r.received).toBeCloseTo(rent, 4);
      expect(r.cost).toBeGreaterThan(r.unlimited - 1e-6);
      if (rent > 1) congested++;
      const bus = r.buses[Math.floor(random() * n)];
      const more = oneMore({ lines, offers, loads }, r, bus);
      if (more) expect(more.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 4);
    }
    expect(solved).toBeGreaterThan(150);
    expect(congested).toBeGreaterThan(50);
  });

  it("says what is wrong", () => {
    expect(() => prices(market("1 2 0.1", "1 20 100", "2 150"))).toThrow("The demand is 150 MW, and all units together make at most 100 MW.");
    expect(() => prices(market("1 2 0.1 60", "1 20 100", "2 90"))).toThrow("at least 30 MW of the demand cannot be served");
    expect(() => prices(market("1 2 0.1", "3 20 100", "2 90"))).toThrow("There is a unit at bus 3, but no line goes there.");
    expect(() => parseLimited("1 2 0")).toThrow("Line 1: x must be above 0.");
    expect(() => parseOffers("1 20")).toThrow("Unit 1: give the bus, the cost per MWh and the largest output in MW.");
    expect(() => parseLoads("1 -5")).toThrow("the demand cannot be negative");
  });

  it("puts the buses of a ring in its order", () => {
    expect(around([1, 2, 3, 4, 5], parseLimited("1 3 1\n3 5 1\n5 2 1\n2 4 1\n4 1 1"))).toEqual(expect.arrayContaining([1, 2, 3, 4, 5]));
    const ring = around([1, 2, 3, 4, 5], parseLimited("1 3 1\n3 5 1\n5 2 1\n2 4 1\n4 1 1")).join("");
    expect(["13524", "14253"]).toContain(ring);
  });
});
