"use client";

import { Announce } from "@/components/Announce";
import { firstSlope, overTime, relief, response, settled, type Grid, type Sample, type Settled } from "@/engine/frequency";
import { short } from "@/engine/parameters";
import { Calculator, type Field } from "./PerUnitTools";

const FIELDS = {
  hz: { heading: "Grid", label: "Frequency before", unit: "Hz", start: 50 },
  change: { label: "Change of the load", unit: "MW", start: 30, must: "any" },
  damping: { label: "Load change per 1 % of frequency", unit: "%", start: 1, must: "zero" },
  inertia: { label: "Inertia constant H", unit: "s", start: 5 },
  rated1: { heading: "Generator 1", label: "Rated power", unit: "MW", start: 100 },
  output1: { label: "Output before", unit: "MW", start: 50, must: "zero" },
  droop1: { label: "Droop", unit: "%", start: 4 },
  rated2: { heading: "Generator 2", label: "Rated power of 2", unit: "MW", start: 200 },
  output2: { label: "Output of 2 before", unit: "MW", start: 100, must: "zero" },
  droop2: { label: "Droop of 2", unit: "%", start: 5 },
  governor: { heading: "Both", label: "Time constant of the governor", unit: "s", start: 0.2 },
  turbine: { label: "Time constant of the turbine", unit: "s", start: 0.5 },
} satisfies Record<string, Field>;

const SECONDS = 20;
const four = (x: number) => short(x, 4);
const hertz = (x: number) => `${x.toFixed(3)} Hz`;
const mw = (x: number) => `${four(x)} MW`;
const signed = (x: number, digits: number) => `${x < 0 ? "−" : "+"}${Math.abs(x).toFixed(digits)}`;

/** A round step that divides a range in at most five. */
function step(range: number) {
  const ten = 10 ** Math.floor(Math.log10(range));
  return [0.1, 0.2, 0.5, 1, 2].map((k) => k * ten).find((k) => range / k <= 5)!;
}

const [LEFT, RIGHT, TOP, BOTTOM] = [70, 400, 36, 260];

/** The frequency in the first seconds, with its lowest point and where it settles. */
function Course({ g, at, far, end }: { g: Grid; at: Sample[]; far: Sample; end: Settled }) {
  const all = at.map((s) => s.df);
  const [low, high] = [Math.min(...all, end.df), Math.max(...all, end.df)];
  const by = step(high - low);
  const [bottom, top] = [Math.floor(low / by - 0.2) * by, Math.ceil(high / by + 0.01) * by];
  const x = (t: number) => LEFT + ((RIGHT - LEFT) * t) / SECONDS;
  const y = (df: number) => BOTTOM - ((BOTTOM - TOP) * (df - bottom)) / (top - bottom);
  const digits = Math.max(1, Math.ceil(-Math.log10(by) - 1e-9));
  const word = far.df < 0 ? "lowest" : "highest";
  const label = `Frequency in the first ${SECONDS} seconds: ${word} ${hertz(g.hz + far.df)} after ${far.t.toFixed(1)} seconds, and then to ${hertz(g.hz + end.df)}`;
  const lines = Array.from({ length: Math.round((top - bottom) / by) + 1 }, (_, k) => bottom + k * by);
  return (
    <svg className="power-triangle fault-along motor-curve" viewBox="0 0 540 312" role="img" aria-label={label}>
      <title>{label}</title>
      {lines.map((df) => (
        <g key={df}>
          <line x1={LEFT} x2={RIGHT} y1={y(df)} y2={y(df)} className="grid" />
          <text x={LEFT - 6} y={y(df) + 5} textAnchor="end">
            {(g.hz + df).toFixed(digits)}
          </text>
        </g>
      ))}
      {[0, 5, 10, 15, 20].map((t) => (
        <g key={t}>
          <line x1={x(t)} x2={x(t)} y1={TOP} y2={BOTTOM} className="grid" />
          <text x={x(t)} y={BOTTOM + 20} textAnchor="middle">
            {t}
          </text>
        </g>
      ))}
      <path d={at.map((s, i) => `${i ? "L" : "M"}${x(s.t).toFixed(1)} ${y(s.df).toFixed(1)}`).join("")} className="largest" />
      <circle cx={x(far.t)} cy={y(far.df)} r={5} className="now" />
      <text x={x(far.t) + 12} y={y(far.df) + (far.df < 0 ? 16 : -6)}>
        {hertz(g.hz + far.df)}
      </text>
      <text x={RIGHT + 10} y={y(end.df) + 5}>
        {hertz(g.hz + end.df)}
      </text>
      <text x={4} y={18}>
        frequency, Hz
      </text>
      <text x={(LEFT + RIGHT) / 2} y={BOTTOM + 44} textAnchor="middle">
        time, s
      </text>
    </svg>
  );
}

function Steps({ g, end }: { g: Grid; end: Settled }) {
  const perHz = g.units.map((u) => response(u, g.hz));
  const d = relief(g);
  const together = perHz[0] + perHz[1] + d;
  const before = g.units[0].output + g.units[1].output;
  const rated = g.units[0].rated + g.units[1].rated;
  const free = !end.limited.some(Boolean);
  return (
    <ol className="fault-steps">
      {g.units.map((u, i) => (
        <li key={i}>
          Generator {i + 1}: a drop of {four(u.droop)} %, or {four((u.droop / 100) * g.hz)} Hz, would take it from zero to {mw(u.rated)}. That is {four(u.rated)} / {four((u.droop / 100) * g.hz)} = <b>{four(perHz[i])} MW/Hz</b>.
        </li>
      ))}
      <li>
        Load: {four(g.damping)} % of {mw(before)} for each {four(g.hz / 100)} Hz, <b>{four(d)} MW/Hz</b>.
      </li>
      {free ? (
        <li>
          Together {four(together)} MW/Hz, so the frequency settles at {g.change > 0 ? "−" : ""}{four(Math.abs(g.change))} / {four(together)} = <b>{signed(end.df, 4)} Hz</b> from where it was.
        </li>
      ) : (
        <li>
          Generator {end.limited[0] && end.limited[1] ? "1 and 2 reach their" : `${end.limited[0] ? 1 : 2} reaches its`} limit. The rest makes up for what is left of the change, and the frequency settles at <b>{signed(end.df, 4)} Hz</b> from where it was.
        </li>
      )}
      <li>
        In the first moment nobody has reacted yet, and the power comes from the rotating masses: ΔP f / (2 H S) = {four(g.change)} × {four(g.hz)} / (2 × {four(g.inertia)} × {four(rated)}) = <b>{four(Math.abs(firstSlope(g)))} Hz per second</b>.
      </li>
      <li>
        To bring the frequency back to {four(g.hz)} Hz, the set points of the generators have to go {g.change > 0 ? "up" : "down"} by {mw(Math.abs(g.change))} together. That is secondary control, and takes minutes.
      </li>
    </ol>
  );
}

export function FrequencyTool() {
  return (
    <Calculator name="Frequency" fields={FIELDS}>
      {(v) => {
        const g: Grid = {
          hz: v.hz,
          change: v.change,
          damping: v.damping,
          inertia: v.inertia,
          governor: v.governor,
          turbine: v.turbine,
          units: [
            { rated: v.rated1, output: v.output1, droop: v.droop1 },
            { rated: v.rated2, output: v.output2, droop: v.droop2 },
          ],
        };
        const over = g.units.findIndex((u) => u.output > u.rated);
        if (over >= 0) return <p role="alert">Generator {over + 1} gives more than its rated power. Lower its output before the change.</p>;
        if (v.change === 0) return <p role="alert">Without a change of the load the frequency stays where it is.</p>;
        const end = settled(g);
        const room = g.units.reduce((sum, u) => sum + (v.change > 0 ? u.rated - u.output : u.output), 0);
        if (!end || Math.abs(end.df) > 0.1 * g.hz)
          return (
            <p role="alert">
              The generators can give {mw(room)} {v.change > 0 ? "more" : "less"}, and the change is {mw(Math.abs(v.change))}. The frequency would leave the range in which a grid can run. In reality {v.change > 0 ? "load" : "generation"} is switched off before that.
            </p>
          );
        const at = overTime(g, SECONDS);
        const far = at.reduce((a, b) => (Math.abs(b.df) > Math.abs(a.df) ? b : a));
        const last = at.slice(-80).map((s) => s.df);
        const swinging = Math.max(...last) - Math.min(...last) > 0.2 * Math.abs(end.df);
        const rows: [string, string][] = [
          [far.df < 0 ? "Lowest frequency" : "Highest frequency", `${hertz(g.hz + far.df)} after ${far.t.toFixed(1)} s`],
          ["Settles at", hertz(g.hz + end.df)],
          ["First moment", `${signed(firstSlope(g), 3)} Hz/s`],
          ["Generator 1", `${signed(end.more[0], 2)} MW, to ${mw(g.units[0].output + end.more[0])}`],
          ["Generator 2", `${signed(end.more[1], 2)} MW, to ${mw(g.units[1].output + end.more[1])}`],
          ["Load, by the frequency", `${signed(-end.relief, 2)} MW`],
        ];
        return (
          <>
            <Announce>{`${rows[0][0]} ${rows[0][1]}, settles at ${rows[1][1]}`}</Announce>
            <dl>
              {rows.map(([name, value]) => (
                <div key={name}>
                  <dt>{name}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
            {swinging && <p className="drop-warning">With these time constants the governors keep the frequency swinging, and it does not settle in {SECONDS} seconds. A larger droop or more inertia calms it.</p>}
            <Course g={g} at={at} far={far} end={end} />
            <h3>By hand</h3>
            <Steps g={g} end={end} />
          </>
        );
      }}
    </Calculator>
  );
}
