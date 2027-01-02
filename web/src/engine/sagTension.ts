/**
 * Sag and tension of an overhead line: a flexible conductor that hangs as a catenary between two supports, and what
 * happens with it when the temperature, ice, wind or permanent stretch change. Lengths in m, forces in N.
 */

export const GRAVITY = 9.80665;
/** Glaze ice, kg/m³, IEC 60826. */
export const ICE = 900;

export interface Conductor {
  /** kg/m */
  mass: number;
  /** mm */
  diameter: number;
  /** mm², of all strands together */
  area: number;
  /** Modulus of elasticity of the whole conductor, GPa */
  modulus: number;
  /** Thermal expansion, 10⁻⁶ per °C */
  expansion: number;
}

export interface Span {
  /** Horizontal distance between the supports, m */
  length: number;
  /** How much higher the right support is, m */
  rise: number;
}

/** What pulls on a metre of conductor, N/m. */
export interface Load {
  down: number;
  side: number;
}

/** Ice as a layer of the same thickness all around, in mm; wind as a pressure in Pa on the conductor with its ice. */
export function load(c: Conductor, ice = 0, wind = 0, iceDensity = ICE): Load {
  return {
    down: GRAVITY * (c.mass + iceDensity * Math.PI * (c.diameter + ice) * ice * 1e-6),
    side: wind * (c.diameter + 2 * ice) * 1e-3,
  };
}

export interface Hanging {
  /** Horizontal tension, the same along the whole span, N */
  h: number;
  /** Weight and wind together, N/m */
  w: number;
  /** Catenary constant H / w, m */
  a: number;
  /** Largest distance to the straight line between the supports, in the plane in which the conductor hangs, m */
  sag: number;
  /** Angle of that plane with the vertical, rad */
  swing: number;
  /** Length of the conductor, m */
  long: number;
  /** Tension at the left and the right support, N */
  left: number;
  right: number;
  /** Mean tension along the conductor, which stretches it, N */
  mean: number;
  /** Lowest point: distance from the left support, and height compared with it, m */
  lowest: { x: number; y: number };
  /** Height compared with the left support at a distance from it, m */
  height: (x: number) => number;
}

/** The conductor at a known horizontal tension. */
export function hang({ length, rise }: Span, { down, side }: Load, h: number): Hanging {
  const w = Math.hypot(down, side);
  const a = h / w;
  const swing = Math.atan2(side, down);
  // Across the pull of weight and wind together, and along it. Without wind: the span and the rise.
  const across = Math.hypot(length, rise * Math.sin(swing));
  const along = rise * Math.cos(swing);
  const half = Math.sinh(across / 2 / a);
  // Position of the supports compared with the vertex of the catenary.
  const middle = a * Math.asinh(along / (2 * a * half));
  const [from, to] = [middle - across / 2, middle + across / 2];
  /** Distance to the straight line between the supports. */
  const below = (u: number) => (along * u) / across - 2 * a * Math.sinh((2 * from + u) / 2 / a) * Math.sinh(u / 2 / a);
  const height = (x: number) => (rise * x) / length - below((x * across) / length) * Math.cos(swing);
  const long = Math.hypot(along, 2 * a * half);
  const vertex = a * Math.asinh((-rise * Math.sin(swing) ** 2) / (Math.cos(swing) * across));
  const x = ((Math.min(Math.max(vertex, from), to) - from) * length) / across;
  return {
    h,
    w,
    a,
    sag: below(a * Math.asinh(along / across) - from),
    swing,
    long,
    left: h * Math.cosh(from / a),
    right: h * Math.cosh(to / a),
    mean: (h / long) * (across / 2 + (a / 4) * (Math.sinh((2 * to) / a) - Math.sinh((2 * from) / a))),
    lowest: { x, y: height(x) },
    height,
  };
}

/** Stiffness E A, N. */
export const stiffness = (c: Conductor) => c.modulus * c.area * 1e3;

/** Length the conductor would have without tension, at the temperature it has now. */
const slack = (c: Conductor, s: Hanging) => s.long / (1 + s.mean / stiffness(c));

/**
 * The same conductor in another condition: `warmer` °C warmer, with another load, and after a permanent stretch in mm
 * per m. The length without tension changes by the temperature and the stretch only, which leaves one horizontal tension.
 */
export function changed(span: Span, c: Conductor, before: Hanging, after: Load, warmer: number, stretch = 0): Hanging {
  const target = slack(c, before) * (1 + c.expansion * 1e-6 * warmer) * (1 + stretch * 1e-3);
  const w = Math.hypot(after.down, after.side);
  // A tighter conductor is shorter without its tension, so the tension can be halved in.
  let [low, high] = [Math.log((w * span.length) / 40), Math.log(stiffness(c))];
  for (let k = 0; k < 80; k++) {
    const middle = (low + high) / 2;
    if (slack(c, hang(span, after, Math.exp(middle))) > target) low = middle;
    else high = middle;
  }
  return hang(span, after, Math.exp((low + high) / 2));
}

/** The same with a parabola and a level span, as by hand: H² (H + k) = m, in N. */
export function byHand(length: number, c: Conductor, h: number, before: number, after: number, warmer: number, stretch = 0) {
  const ea = stiffness(c);
  const k = (ea * (before * length) ** 2) / (24 * h ** 2) + ea * (c.expansion * 1e-6 * warmer + stretch * 1e-3) - h;
  const m = (ea * (after * length) ** 2) / 24;
  let [low, high] = [Math.max(0, -k), Math.max(0, -k) + Math.cbrt(m)];
  for (let n = 0; n < 100; n++) {
    const middle = (low + high) / 2;
    if (middle ** 2 * (middle + k) < m) low = middle;
    else high = middle;
  }
  const next = (low + high) / 2;
  return { ea, k, m, h: next, sag: (after * length ** 2) / (8 * next) };
}

/** One span that behaves as several between two dead ends. */
export const rulingSpan = (spans: number[]) => Math.sqrt(spans.reduce((t, s) => t + s ** 3, 0) / spans.reduce((t, s) => t + s, 0));
