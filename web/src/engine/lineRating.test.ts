import { expect, test } from "vitest";
import { clearSky, convection, fromSun, radiated, rating, resistance, temperature, type Weather, type Wire } from "./lineRating";

/** The worked example of IEEE 738 (clause 4.6.1): ACSR 26/7 Drake at 100 °C, in air of 40 °C with 0.61 m/s of wind across. */
const DRAKE: Wire = { diameter: 28.14, r25: 0.07283, r75: 0.08688, emissivity: 0.8, absorptivity: 0.8 };
const HOT: Weather = { air: 40, wind: 0.61, angle: 90, sun: clearSky(74.9) * Math.sin((76.1 * Math.PI) / 180), altitude: 0 };
const within = (got: number, want: number, share: number) => expect(Math.abs(got / want - 1)).toBeLessThan(share);

test("the example of the standard: 1025 A", () => {
  within(convection(DRAKE, HOT, 100).heat, 82.1, 0.001);
  within(radiated(DRAKE, HOT, 100), 39.11, 0.001);
  within(fromSun(DRAKE, HOT), 22.45, 0.002);
  within(resistance(DRAKE, 100), 9.391e-5, 0.0001);
  expect(Math.round(rating(DRAKE, HOT, 100)!)).toBe(1025);
});

test("annex B of the standard: the heat that the wind takes at 100.7 °C", () => {
  const wire = { diameter: 28.12, r25: 0.07284, r75: 0.08689, emissivity: 0.5, absorptivity: 0.5 };
  within(convection(wire, { ...HOT, air: 40 }, 100.7).heat, 83.061, 0.001);
});

test("current and temperature are each other's inverse, in any weather", () => {
  for (const air of [-20, 10, 40])
    for (const wind of [0, 0.5, 3, 15])
      for (const angle of [0, 30, 90])
        for (const sun of [0, 1000]) {
          const w = { air, wind, angle, sun, altitude: 500 };
          const amps = rating(DRAKE, w, 80);
          expect(amps).not.toBeNull();
          expect(temperature(DRAKE, w, amps!)!).toBeCloseTo(80, 6);
        }
});

test("colder air, more wind, wind across and no sun all allow more", () => {
  const at = (change: Partial<Weather>) => rating(DRAKE, { air: 30, wind: 1, angle: 45, sun: 800, altitude: 0, ...change }, 75)!;
  expect(at({ air: 20 })).toBeGreaterThan(at({}));
  expect(at({ wind: 2 })).toBeGreaterThan(at({}));
  expect(at({ angle: 90 })).toBeGreaterThan(at({}));
  expect(at({ sun: 0 })).toBeGreaterThan(at({}));
  expect(at({ altitude: 2000 })).toBeLessThan(at({}));
});

test("the factor for the direction of the wind is 1 across the line, and lowest along it", () => {
  const factor = (angle: number) => convection(DRAKE, { ...HOT, angle }, 100).direction;
  expect(factor(90)).toBeCloseTo(1, 9);
  expect(factor(0)).toBeCloseTo(0.388, 9);
});

test("no rating where the weather alone is too hot, and no temperature where it would melt", () => {
  expect(rating(DRAKE, HOT, 40)).toBeNull();
  expect(rating(DRAKE, { ...HOT, wind: 0 }, 45)).toBeNull();
  expect(temperature(DRAKE, HOT, 20000)).toBeNull();
  // Without current the sun still heats it.
  expect(temperature(DRAKE, HOT, 0)!).toBeGreaterThan(45);
});

test("a clear sky", () => {
  expect(clearSky(74.896)).toBeCloseTo(1027.28, 1);
  expect(clearSky(0)).toBe(0);
});
