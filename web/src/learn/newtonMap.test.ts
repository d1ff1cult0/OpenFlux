import { describe, expect, it } from "vitest";
import { newton, paint, phasor, readSpot, solutions, spotLink, WHOLE, zoomOut } from "./newtonMap";
import { pvVoltages } from "./physics";

const net = { r: 0.02, x: 0.2, p: 1, q: 0.3 };
const deg = Math.PI / 180;

describe("Newton-Raphson of the two-bus map", () => {
  it("has the two voltages of the closed form", () => {
    const [high, low] = solutions({ r: 0, x: 0.1, p: 3, q: 0.6 })!;
    const expected = pvVoltages(3, 0.1, 0.2)!;
    expect(high).toBeCloseTo(expected[0], 12);
    expect(low).toBeCloseTo(expected[1], 12);
    expect(solutions({ ...net, p: 5 })).toBeNull();
  });
  // Mismatches and solutions of OpenFlux 0.2.0 for the same network and starting voltages.
  it.each([
    [1, 0, 0.8853353241827635, -12.657704744396364, [1, 0.108884, 0.00548832, 1.73426e-5, 1.79516e-10]],
    [0.4, -60, 0.23702608266561392, -54.93245788118746, [0.734704, 0.133835, 0.0161924, 0.000147769, 1.56547e-8]],
  ])("takes the engine's steps from %d pu at %d degrees", (v, a, vEnd, aEnd, mismatches) => {
    const end: [number, number] = [0, 0];
    const path: { v: number; a: number; mismatch: number }[] = [];
    const k = newton(net, v, a * deg, end, path);
    expect(k).toBe(path.length - 1);
    expect(end[0]).toBeCloseTo(vEnd, 10);
    expect(end[1] / deg).toBeCloseTo(aEnd, 8);
    mismatches.forEach((m, i) => expect(Math.abs(path[i].mismatch / m - 1)).toBeLessThan(i < 4 ? 1e-5 : 1e-2));
  });
  it("paints the solution that each starting point reaches", () => {
    const colours = { high: [0, 200, 0], low: [200, 0, 0], none: [0, 0, 0] };
    const at = (a: number, v: number) => [...paint(net, { a0: a - 1, a1: a + 1, v0: v - 0.01, v1: v + 0.01 }, 1, 1, colours)];
    expect(at(0, 1)[1]).toBeGreaterThan(150);
    expect(at(-60, 0.4)[0]).toBeGreaterThan(150);
    // Beyond the largest load nothing converges.
    expect([...paint({ ...net, p: 5 }, { a0: -180, a1: 180, v0: 0, v1: 1.6 }, 9, 5, colours)].every((c, i) => c === (i % 4 === 3 ? 255 : 0))).toBe(true);
  });
  it("writes a negative magnitude as the phasor it is", () => {
    expect(phasor(-0.5, 0)).toEqual({ v: 0.5, deg: 180 });
    expect(phasor(1, -3 * Math.PI).deg).toBeCloseTo(180, 9);
    expect(phasor(1, 2.5 * Math.PI).deg).toBeCloseTo(90, 9);
  });

  it("keeps a spot in a link, and refuses what the map cannot show", () => {
    const spot = { p: 1.25, q: 0.3, start: { a: 91.23456789, v: 0.8 }, view: { a0: 91.2345, a1: 91.2347, v0: 0.79999, v1: 0.80001 } };
    expect(readSpot(spotLink(spot))).toEqual(spot);
    for (const bad of ["", "#top", "#map=", "#map=1,2,3", "#map=1,0.3,0,1,10,-10,0,1", "#map=99,0.3,0,1,-10,10,0,1", "#map=1,0.3,0,x,-10,10,0,1", "#map=1,0.3,0,1,-9999,9999,0,1"]) expect(readSpot(bad), bad).toBeNull();
  });
  it("zooms out around the middle, up to the whole map", () => {
    const once = zoomOut({ a0: 10, a1: 20, v0: 0.5, v1: 0.6 });
    expect(once).toMatchObject({ a0: -5, a1: 35 });
    expect(once.v1 - once.v0).toBeCloseTo(0.4, 12);
    expect(zoomOut(zoomOut(zoomOut(once)))).toBe(WHOLE);
  });
});
