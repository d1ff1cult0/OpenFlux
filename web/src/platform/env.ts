/**
 * Environment variables with defaults. A variable that is set but empty (as in
 * a copied .env file) counts as unset, so it never replaces a default.
 */

/** The trimmed value of `name`, or `fallback` when it is unset or blank. */
export function envString(name: string, fallback: string): string {
  return process.env[name]?.trim() || fallback;
}

/**
 * The value of `name` as a number between `min` and `max`. Unset, blank and
 * non-numeric values give `fallback`; numbers outside the range are clamped.
 */
export function envNumber(name: string, fallback: number, min: number, max = Number.MAX_SAFE_INTEGER): number {
  const text = process.env[name]?.trim();
  const value = text ? Number(text) : NaN;
  return Math.min(max, Math.max(min, Number.isFinite(value) ? value : fallback));
}

/** Base URL of openflux-server. */
export function engineUrl(): string {
  return envString("OPENFLUX_ENGINE_URL", "http://127.0.0.1:8650");
}
