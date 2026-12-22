"use client";

import { useEffect, useId, useState } from "react";
import { dayLabel, type Hours, possibleAt, WEEK, worstWeek, yearOf } from "../curtailment";
import type { InteractiveProps } from "./index";
import { Slider } from "./Slider";

/**
 * A wind and a solar plant behind one connection with a limit per hour. The limits were computed beforehand with the
 * OpenFlux engine (N-1 for every hour takes minutes); the curtailment is computed here.
 */

const W = 640;
const H = 270;
const BOX = { left: 40, right: 8, top: 16, bottom: 26 };
const px = (hour: number) => BOX.left + (hour / WEEK) * (W - BOX.left - BOX.right);

export function SharedConnection(props: InteractiveProps) {
  const clip = useId();
  const [hours, setHours] = useState<Hours>();
  const [failed, setFailed] = useState(false);
  const [wind, setWind] = useState(typeof props.wind === "number" ? props.wind : 30);
  const [solar, setSolar] = useState(typeof props.solar === "number" ? props.solar : 60);
  /** Chosen by the reader; until then the week with the most curtailment. */
  const [chosen, setChosen] = useState<number>();

  useEffect(() => {
    const stale = new AbortController();
    fetch("/data/flexible-connection.json", { signal: stale.signal })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then(setHours)
      .catch(() => {
        if (!stale.signal.aborted) setFailed(true);
      });
    return () => stale.abort();
  }, []);

  if (failed) return <p role="alert">The hours of the year could not be loaded. Reload the page to try again.</p>;
  if (!hours) return <div className="interactive-loading">Loading the hours of the year…</div>;

  const year = yearOf(hours, wind, solar);
  const weeks = Math.floor(hours.room_mw.length / WEEK);
  const week = chosen ?? worstWeek(hours, wind, solar);
  const from = week * WEEK;
  const at = Array.from({ length: WEEK }, (_, k) => from + k);
  const peak = Math.max(20, ...at.map((i) => possibleAt(hours, i, wind, solar)));
  const step = peak > 100 ? 40 : peak > 50 ? 20 : 10;
  const top = Math.ceil((1.1 * peak) / step) * step;
  const py = (mw: number) => H - BOX.bottom - (mw / top) * (H - BOX.top - BOX.bottom);
  // Every hour is a step from its start to its end.
  const edge = (value: (i: number) => number) => at.map((i, k) => [`${px(k).toFixed(1)},${py(value(i)).toFixed(1)}`, `${px(k + 1).toFixed(1)},${py(value(i)).toFixed(1)}`]);
  const line = (value: (i: number) => number) => edge(value).flat().join(" ");
  const between = (low: (i: number) => number, high: (i: number) => number) =>
    `${line(high)} ${edge(low)
      .reverse()
      .flatMap(([a, b]) => [b, a])
      .join(" ")}`;
  const possible = (i: number) => possibleAt(hours, i, wind, solar);
  const room = (i: number) => hours.room_mw[i];
  const days = `${dayLabel(hours.start, from)} to ${dayLabel(hours.start, from + WEEK - 1)}`;
  const curtailed = at.filter((i) => possible(i) > room(i) + 1e-6).length;

  return (
    <div className="tp">
      <div className="pv-controls">
        <Slider label="Wind farm" unit=" MW" value={wind} min={0} max={120} step={5} onChange={setWind} />
        <Slider label="Solar plant" unit=" MW" value={solar} min={0} max={120} step={5} onChange={setSolar} />
      </div>
      <dl className="tp-results" aria-live="polite">
        <div>
          <dt>Delivered in the year</dt>
          <dd>
            {year.deliveredGWh.toFixed(1)} of {year.possibleGWh.toFixed(1)} GWh
          </dd>
        </div>
        <div>
          <dt>Lost to curtailment</dt>
          <dd>{(100 * year.lost).toFixed(1)} %</dd>
        </div>
        <div>
          <dt>Hours with curtailment</dt>
          <dd>
            {year.hoursCurtailed.toLocaleString("en-GB")} of {hours.room_mw.length.toLocaleString("en-GB")}
          </dd>
        </div>
      </dl>
      <div className="shared-key" aria-hidden="true">
        <span>
          <i style={{ background: "var(--shared-wind)" }} /> wind
        </span>
        <span>
          <i style={{ background: "var(--shared-solar)" }} /> solar
        </span>
        <span>
          <i style={{ background: "var(--bad)" }} /> curtailed
        </span>
        <span>
          <i className="shared-key-line" /> room on the grid
        </span>
      </div>
      <svg
        className="pv-plot shared-plot"
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`The week of ${days}, hour by hour. The plants could produce up to ${Math.max(...at.map(possible)).toFixed(0)} MW; the room on the grid goes down to ${Math.min(...at.map(room)).toFixed(0)} MW. ${curtailed ? `Production is curtailed in ${curtailed} hours.` : "Nothing is curtailed."}`}
      >
        {Array.from({ length: top / step + 1 }, (_, k) => k * step).map((mw) => (
          <g key={mw}>
            <line x1={BOX.left} x2={W - BOX.right} y1={py(mw)} y2={py(mw)} stroke="var(--rule)" />
            <text x={BOX.left - 6} y={py(mw) + 4} textAnchor="end" className="tp-axis">
              {mw}
            </text>
          </g>
        ))}
        <text x={BOX.left} y={10} className="tp-axis">
          MW
        </text>
        {Array.from({ length: 7 }, (_, d) => (
          <text key={d} x={px(24 * d + 12)} y={H - 8} textAnchor="middle" className="tp-axis">
            {dayLabel(hours.start, from + 24 * d)}
          </text>
        ))}
        <polygon points={between(() => 0, (i) => wind * hours.wind[i])} fill="var(--shared-wind)" />
        <polygon points={between((i) => wind * hours.wind[i], possible)} fill="var(--shared-solar)" />
        <polygon points={between((i) => Math.min(room(i), possible(i)), possible)} fill="var(--bad)" />
        {/* The line leaves the chart where there is more room than the axis shows. */}
        <clipPath id={clip}>
          <rect x={BOX.left} y={BOX.top - 1} width={W - BOX.left - BOX.right} height={H - BOX.top - BOX.bottom + 2} />
        </clipPath>
        <polyline points={line(room)} fill="none" stroke="var(--ink)" strokeWidth={1.8} clipPath={`url(#${clip})`} />
      </svg>
      <div className="shared-week">
        <Slider label={`Week of ${days}`} unit="" value={week + 1} min={1} max={weeks} step={1} onChange={(w) => setChosen(w - 1)} />
        <button type="button" className="ghost" disabled={chosen === undefined} onClick={() => setChosen(undefined)}>
          Week with the most curtailment
        </button>
      </div>
    </div>
  );
}
