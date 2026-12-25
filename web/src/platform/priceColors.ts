/** Colours of electricity prices: light to dark above zero, and blue only below zero. */
const ABOVE = ["#fbeecb", "#f3dcae", "#e6b071", "#cf7a45", "#a8442d", "#6e2418"];
const BELOW = ["#c4d9e8", "#2f6f9f"];
/** The strongest blue is for this price or lower, in EUR/MWh. */
const DEEP = -100;
/** A chart mixes neighbouring colours, so with few steps the blue would run on above zero. */
const STEPS = 500;

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
function between(ramp: string[], t: number): string {
  const at = Math.min(1, Math.max(0, t)) * (ramp.length - 1);
  const i = Math.min(ramp.length - 2, Math.floor(at));
  const [a, b] = [rgb(ramp[i]), rgb(ramp[i + 1])];
  return `#${a.map((v, k) => Math.round(v + (b[k] - v) * (at - i)).toString(16).padStart(2, "0")).join("")}`;
}

export const priceColor = (price: number, min: number, max: number) => (price < 0 ? between(BELOW, price / Math.min(DEEP, min)) : between(ABOVE, max > 0 ? price / max : 0));

/** Evenly spaced colours from `min` to `max`, as a chart wants them. */
export function priceColors(min: number, max: number): string[] {
  if (min >= 0) return ABOVE;
  return Array.from({ length: STEPS + 1 }, (_, i) => priceColor(min + ((max - min) * i) / STEPS, min, max));
}
