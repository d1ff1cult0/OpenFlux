"use client";

const DAY = 86_400_000;
export interface DayRange {
  start: string;
  end: string;
}

export function isoDay(ms: number) {
  return new Date(ms).toISOString().slice(0, 10);
}

/** Last `days` complete days up to and including today (UTC). */
export function lastDays(days: number, includeTomorrow = false): DayRange {
  const today = Math.floor(Date.now() / DAY) * DAY;
  const end = includeTomorrow ? today + DAY : today;
  return { start: isoDay(end - (days - 1) * DAY), end: isoDay(end) };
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
