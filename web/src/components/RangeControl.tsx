"use client";

const DAY = 86_400_000;
export interface DayRange {
  start: string;
  end: string;
}

export function isoDay(ms: number) {
  return new Date(ms).toISOString().slice(0, 10);
}

const BRUSSELS_HOUR = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Brussels", hour: "2-digit", hourCycle: "h23" });

/** Whether the day-ahead prices of tomorrow are out: the auction publishes them around 13:00 in Brussels. */
export const pricesOfTomorrow = (now = Date.now()) => Number(BRUSSELS_HOUR.format(now)) >= 13;

/** Last `days` days up to and including today (UTC), or tomorrow. */
export function lastDays(days: number, includeTomorrow = false): DayRange {
  const today = Math.floor(Date.now() / DAY) * DAY;
  const end = includeTomorrow ? today + DAY : today;
  return { start: isoDay(end - (days - 1) * DAY), end: isoDay(end) };
}

export type Query = Record<string, string | string[] | undefined>;

/** The period of a link: ?days=30 for the last days, or ?start= and ?end=. */
export function rangeFromLink(q: Query, defaultDays: number, maxDays: number, includeTomorrow = false): DayRange {
  const day = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(Date.parse(v)) ? v : null);
  const [start, end] = [day(q.start), day(q.end)];
  if (start && end && start <= end && Date.parse(end) - Date.parse(start) < maxDays * DAY) return { start, end };
  const days = Number(q.days);
  return lastDays(Number.isInteger(days) && days > 0 && days <= maxDays ? days : defaultDays, includeTomorrow);
}

/** The same the other way round. A period that ends today (or tomorrow, if included) stays "the last days" for who opens the link later. */
export function rangeForLink(r: DayRange, defaultDays: number, includeTomorrow = false): { days: string | null; start: string | null; end: string | null } {
  if (r.end !== lastDays(1, includeTomorrow).end) return { days: null, start: r.start, end: r.end };
  const days = Math.round((Date.parse(r.end) - Date.parse(r.start)) / DAY) + 1;
  return { days: days === defaultDays ? null : String(days), start: null, end: null };
}

const PRESETS = [
  { label: "7 d", days: 7 },
  { label: "30 d", days: 30 },
  { label: "90 d", days: 90 },
  { label: "1 y", days: 365 },
];

export function RangeControl({
  value,
  onChange,
  maxDays = 400,
  presets = PRESETS,
  includeTomorrow = false,
}: {
  value: DayRange;
  onChange: (r: DayRange) => void;
  maxDays?: number;
  presets?: { label: string; days: number }[];
  includeTomorrow?: boolean;
}) {
  const spanDays = Math.round((Date.parse(value.end) - Date.parse(value.start)) / DAY) + 1;
  return (
    <div className="tool-group">
      <label htmlFor="range-start">Period</label>
      <div className="segmented" role="group" aria-label="Period presets">
        {presets
          .filter((p) => p.days <= maxDays)
          .map((p) => (
            <button
              key={p.label}
              aria-pressed={spanDays === p.days && value.end === lastDays(p.days, includeTomorrow).end}
              onClick={() => onChange(lastDays(p.days, includeTomorrow))}
            >
              {p.label}
            </button>
          ))}
      </div>
      <input
        id="range-start"
        type="date"
        value={value.start}
        max={value.end}
        onChange={(e) => e.target.value && onChange({ ...value, start: e.target.value })}
        aria-label="Start date"
      />
      <span aria-hidden="true">–</span>
      <input
        type="date"
        value={value.end}
        min={value.start}
        onChange={(e) => e.target.value && onChange({ ...value, end: e.target.value })}
        aria-label="End date"
      />
    </div>
  );
}
