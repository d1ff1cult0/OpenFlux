/** Time handling. All internal timestamps are Unix milliseconds in UTC. */

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

export interface Range {
  start: number; // inclusive, ms UTC
  end: number; // exclusive, ms UTC
}

/** Parses YYYY-MM-DD as midnight UTC. */
export function parseDay(s: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new Error(`invalid date ${JSON.stringify(s)}, expected YYYY-MM-DD`);
  const t = Date.parse(`${s}T00:00:00Z`);
  if (!Number.isFinite(t)) throw new Error(`invalid date ${s}`);
  return t;
}

export function formatDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

export function startOfDayUtc(ms: number): number {
  return Math.floor(ms / DAY) * DAY;
}

/** Splits a range into calendar-month chunks (UTC) for cacheable requests. */
export function monthChunks(r: Range): Range[] {
  const out: Range[] = [];
  let s = r.start;
  while (s < r.end) {
    const d = new Date(s);
    const next = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
    out.push({ start: s, end: Math.min(next, r.end) });
    s = next;
  }
  return out;
}

/** Cache TTL for a chunk: immutable once it ended more than 3 days ago. */
export function chunkTtl(chunk: Range, now = Date.now()): number | null {
  return chunk.end < now - 3 * DAY ? null : 15 * MINUTE;
}

/** Parses a range from query parameters with defaults and a size limit. */
export function rangeFromQuery(params: URLSearchParams, defaultDays: number, maxDays = 400): Range {
  const now = Date.now();
  const end = params.get("end") ? parseDay(params.get("end")!) + DAY : startOfDayUtc(now) + DAY;
  const start = params.get("start") ? parseDay(params.get("start")!) : end - defaultDays * DAY;
  if (!(start < end)) throw new Error("start must be before end");
  if (end - start > maxDays * DAY) throw new Error(`range longer than ${maxDays} days`);
  return { start, end };
}
