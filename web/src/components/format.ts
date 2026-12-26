/** Decimals for a load of `mw` in total, so that a feeder of 4 MW shows something; losses and single elements get one more. */
export const powerDigits = (mw: number | null | undefined) => ((mw ?? 1000) < 10 ? 2 : (mw ?? 1000) < 100 ? 1 : 0);

export function fmt(v: number | string | null | undefined, digits = 1): string {
  if (v === null || v === undefined || (typeof v === "number" && !Number.isFinite(v))) return "–";
  if (typeof v === "string") return v;
  // Rounded to nothing, a small negative number has no minus sign.
  return (Number(v.toFixed(digits)) === 0 ? 0 : v).toLocaleString("en-GB", { minimumFractionDigits: digits, maximumFractionDigits: digits });
}
