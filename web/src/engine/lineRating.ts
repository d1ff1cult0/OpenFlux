/**
 * Current and temperature of a bare overhead conductor in steady weather, with the heat balance of IEEE 738:
 * what wind and radiation take away is what the current and the sun bring in. Heat in W per metre of conductor.
 */

export interface Wire {
  /** mm */
  diameter: number;
  /** AC resistance at 25 and 75 °C, Ω/km */
  r25: number;
  r75: number;
  /** How well the surface radiates, and how much sun it takes in: 0.2 to 0.3 when new, up to 0.9 when old. */
  emissivity: number;
  absorptivity: number;
}

export interface Weather {
  /** °C */
  air: number;
  /** m/s */
  wind: number;
  /** Angle between the wind and the line, degrees */
  angle: number;
  /** Radiation at right angles to the conductor, W/m² */
  sun: number;
  /** m above the sea */
  altitude: number;
}

/** Ω/m, on a straight line through the two known values. */
export const resistance = (c: Wire, celsius: number) => (c.r25 + ((c.r75 - c.r25) * (celsius - 25)) / 50) / 1000;

/** Everything that leads to the heat that the air takes away, for a conductor of `celsius`. */
export function convection(c: Wire, w: Weather, celsius: number) {
  const d = c.diameter / 1000;
  const film = (celsius + w.air) / 2;
  const density = (1.293 - 1.525e-4 * w.altitude + 6.379e-9 * w.altitude ** 2) / (1 + 0.00367 * film);
  const viscosity = (1.458e-6 * (film + 273) ** 1.5) / (film + 383.4);
  const conductivity = 2.424e-2 + 7.477e-5 * film - 4.407e-9 * film ** 2;
  const reynolds = (d * density * w.wind) / viscosity;
  const phi = (w.angle * Math.PI) / 180;
  const direction = 1.194 - Math.cos(phi) + 0.194 * Math.cos(2 * phi) + 0.368 * Math.sin(2 * phi);
  const rise = celsius - w.air;
  const low = direction * (1.01 + 1.35 * reynolds ** 0.52) * conductivity * rise;
  const high = direction * 0.754 * reynolds ** 0.6 * conductivity * rise;
  const still = 3.645 * Math.sqrt(density) * d ** 0.75 * Math.max(0, rise) ** 1.25;
  // Every formula gives too little outside its own range, so the largest one counts.
  return { film, density, viscosity, conductivity, reynolds, direction, low, high, still, heat: Math.max(low, high, still) };
}

export const radiated = (c: Wire, w: Weather, celsius: number) => 0.0178 * c.diameter * c.emissivity * (((celsius + 273) / 100) ** 4 - ((w.air + 273) / 100) ** 4);
export const fromSun = (c: Wire, w: Weather) => (c.absorptivity * w.sun * c.diameter) / 1000;

/** The current that keeps the conductor at a temperature, A. Null if the weather alone makes it hotter. */
export function rating(c: Wire, w: Weather, celsius: number): number | null {
  const left = convection(c, w, celsius).heat + radiated(c, w, celsius) - fromSun(c, w);
  return celsius > w.air && left >= 0 ? Math.sqrt(left / resistance(c, celsius)) : null;
}

/** The temperature of the conductor at a current, °C. Null if it would melt (above 600 °C). */
export function temperature(c: Wire, w: Weather, amps: number): number | null {
  const surplus = (t: number) => fromSun(c, w) + amps ** 2 * resistance(c, t) - convection(c, w, t).heat - radiated(c, w, t);
  let [low, high] = [w.air, 600];
  if (surplus(high) > 0) return null;
  for (let k = 0; k < 60; k++) {
    const middle = (low + high) / 2;
    if (surplus(middle) > 0) low = middle;
    else high = middle;
  }
  return (low + high) / 2;
}

/** Radiation at sea level from a clear sky, on a surface that faces the sun, by its height above the horizon in degrees. */
export const clearSky = (height: number) => Math.max(0, [-4.07608e-9, 1.94318e-6, -3.61118e-4, 3.46921e-2, -1.922, 63.8044, -42.2391].reduce((sum, k) => sum * height + k, 0));
