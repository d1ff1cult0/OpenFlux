/** Formats a number with `sig` significant digits, without exponent for ordinary magnitudes. */
export function fmt(x: number, sig = 4): string {
  if (!Number.isFinite(x)) return "–";
  if (x === 0) return "0";
  const a = Math.abs(x);
  if (a >= 1e-3 && a < 1e6) return String(Number(x.toPrecision(sig)));
  return x.toExponential(sig - 1).replace("e", "\\times 10^{") + "}";
}
