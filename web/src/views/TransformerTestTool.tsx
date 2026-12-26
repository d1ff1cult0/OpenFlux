"use client";

import { useState, type ReactNode } from "react";
import { Announce } from "@/components/Announce";
import { short } from "@/engine/parameters";
import { baseOhm, bestShare, circuitAt, impossible, ratedCurrent, underLoad, type Circuit, type Load, type TestInput } from "@/engine/transformerTests";
import { Calculator, type Field } from "./PerUnitTools";

const FIELDS = {
  kva: { label: "Rated power", unit: "kVA", start: 4, heading: "Nameplate" },
  high: { label: "High voltage", unit: "V", start: 400 },
  low: { label: "Low voltage", unit: "V", start: 200 },
  openV: { label: "Open circuit: voltage", unit: "V", start: 200, heading: "Open-circuit test, at the low-voltage side" },
  openI: { label: "Open circuit: current", unit: "A", start: 1 },
  openP: { label: "Open circuit: power", unit: "W", start: 100 },
  shortV: { label: "Short circuit: voltage", unit: "V", start: 15, heading: "Short-circuit test, at the high-voltage side" },
  shortI: { label: "Short circuit: current", unit: "A", start: 10 },
  shortP: { label: "Short circuit: power", unit: "W", start: 85 },
  percent: { label: "Load, of the rated current", unit: "%", start: 100, heading: "Load" },
  pf: { label: "Power factor", unit: "", start: 0.8, must: "share" },
} satisfies Record<string, Field>;

const n = (x: number, digits: number) => (Number(x.toFixed(digits)) === 0 ? 0 : x).toFixed(digits).replace("-", "−");
const four = (x: number) => short(x, 4);

function Choice<T extends string | number | boolean>({ label, options, value, onChange }: { label: string; options: [T, string][]; value: T; onChange: (value: T) => void }) {
  return (
    <div className="calculator-choice">
      <span>{label}</span>
      <div className="segmented" role="group" aria-label={label}>
        {options.map(([option, name]) => (
          <button key={name} type="button" aria-pressed={value === option} onClick={() => onChange(option)}>
            {name}
          </button>
        ))}
      </div>
    </div>
  );
}

/** The circuit seen from the high-voltage side, with its values. */
function CircuitDrawing({ c }: { c: Circuit }) {
  const label = `Equivalent circuit seen from the high-voltage side: ${four(c.rc)} ohm${c.xm === null ? "" : ` and j${four(c.xm)} ohm`} across the terminals, then ${four(c.r)} + j${four(c.x)} ohm in series`;
  return (
    <svg className="transformer-circuit" viewBox="0 0 540 190" role="img" aria-label={label}>
      <path d="M20 40H290M340 40H384M440 40H520M20 160H520M95 40V74M95 126V160" />
      <rect x="85" y="74" width="20" height="52" />
      {c.xm !== null && <path d="M205 40V72a9 9 0 0 1 0 18a9 9 0 0 1 0 18a9 9 0 0 1 0 18V160" />}
      <rect x="290" y="30" width="50" height="20" />
      <path d="M384 40a9.3 9.3 0 0 1 18.7 0a9.3 9.3 0 0 1 18.7 0a9.3 9.3 0 0 1 18.6 0" />
      {[20, 520].flatMap((x) => [40, 160].map((y) => <circle key={`${x} ${y}`} cx={x} cy={y} r="4" />))}
      <text x="114" y="105">{four(c.rc)} Ω</text>
      {c.xm !== null && <text x="224" y="105">j{four(c.xm)} Ω</text>}
      <text x="315" y="20" textAnchor="middle">
        {four(c.r)} Ω
      </text>
      <text x="412" y="20" textAnchor="middle">
        j{four(c.x)} Ω
      </text>
      <text x="14" y="184" className="side">
        high-voltage side
      </text>
      <text x="526" y="184" textAnchor="end" className="side">
        load
      </text>
    </svg>
  );
}

const W = 460;
const H = 270;
const BOX = { left: 46, right: 16, top: 16, bottom: 46 };
const across = W - BOX.left - BOX.right;
const down = H - BOX.bottom;

/** Round steps for an axis, from about 3 to 6 of them. */
function ticks(low: number, high: number): number[] {
  const rough = (high - low) / 4;
  const ten = 10 ** Math.floor(Math.log10(rough));
  const step = ten * [1, 2, 5, 10].find((k) => k * ten >= rough * 0.99)!;
  const from = Math.floor(low / step + 1e-9);
  const to = Math.ceil(high / step - 1e-9);
  return Array.from({ length: to - from + 1 }, (_, i) => Number(((from + i) * step).toPrecision(8)));
}

function Curve({ title, label, points, at, xs, below, marks, unit }: { title: string; label: string; points: [number, number][]; at: [number, number]; xs: [number, string][]; below: string; marks?: ReactNode; unit: string }) {
  const values = [...points.map((p) => p[1]), at[1]];
  const ys = ticks(Math.min(...values), Math.max(...values));
  const [low, high] = [ys[0], ys.at(-1)!];
  const [left, right] = [points[0][0], points.at(-1)![0]];
  const x = (v: number) => BOX.left + ((v - left) / (right - left)) * across;
  const y = (v: number) => down - ((v - low) / (high - low)) * (down - BOX.top);
  return (
    <figure>
      <figcaption>
        <b>{title}</b>, in {unit}
      </figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label}>
        <title>{label}</title>
        {ys.map((v) => (
          <g key={v}>
            <line x1={BOX.left} x2={W - BOX.right} y1={y(v)} y2={y(v)} className={v === 0 || v === low ? "axis" : "grid"} />
            <text x={BOX.left - 6} y={y(v) + 4} textAnchor="end">
              {String(v).replace("-", "−")}
            </text>
          </g>
        ))}
        {xs.map(([v, name]) => (
          <text key={v} x={x(v)} y={down + 17} textAnchor={v === left ? "start" : v === right ? "end" : "middle"}>
            {name}
          </text>
        ))}
        <text x={BOX.left + across / 2} y={H - 8} textAnchor="middle">
          {below}
        </text>
        {marks}
        <path d={points.map((p, i) => `${i ? "L" : "M"}${x(p[0]).toFixed(1)},${y(p[1]).toFixed(1)}`).join("")} className="curve" />
        {at[0] >= left && at[0] <= right && <circle cx={x(at[0])} cy={y(at[1])} r="5" className="point" />}
      </svg>
    </figure>
  );
}

/** Angle of a load, degrees: below 0 if the current lags. */
const angle = (pf: number, leading: boolean) => ((leading ? 1 : -1) * Math.acos(pf) * 180) / Math.PI;

function Charts({ t, load }: { t: TestInput; load: Load }) {
  const now = underLoad(t, load);
  const top = Math.max(1.25, load.share);
  const shares = Array.from({ length: 121 }, (_, i) => 0.05 * top + (0.95 * top * i) / 120);
  const every = top <= 1.5 ? 0.25 : Math.ceil(top / 5);
  const kind = load.pf === 1 ? "1" : `${load.pf} ${load.leading ? "leading" : "lagging"}`;
  const degrees = Array.from({ length: 121 }, (_, i) => i - 60);
  const at = angle(load.pf, load.leading);
  return (
    <div className="swing-charts">
      <Curve
        title="Efficiency"
        unit="%"
        label={`Efficiency against load at a power factor of ${kind}. At this load ${n(now.efficiency, 2)} %.`}
        points={shares.map((share) => [share, underLoad(t, { ...load, share }).efficiency])}
        at={[load.share, now.efficiency]}
        xs={Array.from({ length: Math.floor(top / every + 1e-9) }, (_, i) => (i + 1) * every).map((v) => [v, `${Math.round(100 * v)} %`])}
        below="load, of the rated current"
      />
      <Curve
        title="Voltage regulation"
        unit="%"
        label={`Voltage regulation against power factor at ${n(100 * load.share, 0)} % load. At this power factor ${n(now.regulation, 2)} %.`}
        points={degrees.map((d) => [d, underLoad(t, { share: load.share, pf: Math.cos((d * Math.PI) / 180), leading: d > 0 }).regulation])}
        at={[at, now.regulation]}
        xs={[[-60, "0.5"], [angle(0.8, false), "0.8 lag"], [0, "1"], [angle(0.8, true), "0.8 lead"], [60, "0.5"]]}
        below="power factor of the load"
      />
    </div>
  );
}

function Steps({ t, load }: { t: TestInput; load: Load }) {
  const phase = (v: number) => v / Math.sqrt(t.phases);
  const per = (v: number) => (t.phases === 3 ? `${four(v)}/√3` : four(v));
  const watts = (p: number) => (t.phases === 3 ? `${four(p)}/3` : four(p));
  const low = circuitAt(t, "low");
  const high = circuitAt(t, "high");
  const now = underLoad(t, load);
  const lossesI = t.openP / t.phases / phase(t.openV);
  const magnetising = Math.sqrt(Math.max(0, t.openI ** 2 - lossesI ** 2));
  const z = phase(t.shortV) / t.shortI;
  const a = t.high / t.low;
  const sin = Math.sqrt(1 - load.pf ** 2);
  const amps = load.share * ratedCurrent(t, t.high);
  const v = phase(t.high);
  const sign = load.leading ? ["−", "+"] : ["+", "−"];
  const inPhase = v + amps * (high.r * load.pf + (load.leading ? -1 : 1) * high.x * sin);
  const across = amps * (high.x * load.pf - (load.leading ? -1 : 1) * high.r * sin);
  return (
    <ol className="fault-steps">
      <li>
        Open circuit. The part of the current that makes losses is {watts(t.openP)} / {t.phases === 3 ? `(${per(t.openV)})` : per(t.openV)} = {four(lossesI)} A, and the magnetising part √({four(t.openI)}² − {four(lossesI)}²) = {four(magnetising)} A.
      </li>
      <li>
        So Rc = {four(phase(t.openV))} / {four(lossesI)} = <b>{four(low.rc)} Ω</b>
        {low.xm !== null && (
          <>
            {" "}
            and Xm = {four(phase(t.openV))} / {four(magnetising)} = <b>{four(low.xm)} Ω</b>
          </>
        )}
        , seen from the low-voltage side.
      </li>
      <li>
        Short circuit. R = {t.phases === 3 ? `(${watts(t.shortP)})` : watts(t.shortP)} / {four(t.shortI)}² = <b>{four(high.r)} Ω</b>, and Z = {t.phases === 3 ? `(${per(t.shortV)})` : per(t.shortV)} / {four(t.shortI)} = {four(z)} Ω. So X = √({four(z)}² − {four(high.r)}²) = <b>{four(high.x)} Ω</b>, seen from the high-voltage side.
      </li>
      <li>
        To the other side with the square of the ratio, ({four(t.high)} / {four(t.low)})² = {four(a * a)}: Rc and Xm times {four(a * a)} at the high side, R and X divided by {four(a * a)} at the low side.
      </li>
      <li>
        Rated current at the high side: {four(1000 * t.kva)} / {t.phases === 3 ? `(√3 × ${four(t.high)})` : four(t.high)} = {four(ratedCurrent(t, t.high))} A. The load takes {n(100 * load.share, 0)} % of it: {four(amps)} A.
      </li>
      <li>
        Voltage needed at the high side for the rated voltage at the load{t.phases === 3 ? ", per phase" : ""}: V + I (R cos φ {sign[0]} X sin φ) = {short(inPhase, 5)} V in phase, and I (X cos φ {sign[1]} R sin φ) = {n(across, 2)} V across. Its size is {short(Math.hypot(inPhase, across), 5)} V, so the regulation is ({short(Math.hypot(inPhase, across), 5)} − {short(v, 5)}) / {short(v, 5)} = <b>{n(now.regulation, 2)} %</b>.
      </li>
      <li>
        Losses: {t.phases === 3 ? "3 × " : ""}{four(amps)}² × {four(high.r)} = {four(now.copper)} W in the copper
        {t.openV === t.low ? `, and ${four(now.iron)} W in the iron, as in the open-circuit test` : `, and ${four(t.openP)} × (${four(t.low)} / ${four(t.openV)})² = ${four(now.iron)} W in the iron`}. The efficiency is {four(now.output)} / ({four(now.output)} + {four(now.copper)} + {four(now.iron)}) = <b>{n(now.efficiency, 2)} %</b>.
      </li>
    </ol>
  );
}

export function TransformerTestTool() {
  const [phases, setPhases] = useState<1 | 3>(1);
  const [leading, setLeading] = useState(false);
  return (
    <Calculator
      name="Transformer tests"
      fields={FIELDS}
      extra={
        <>
          <Choice label="The current of the load is" options={[[false, "Lagging"], [true, "Leading"]]} value={leading} onChange={setLeading} />
          <Choice label="The transformer has" options={[[1, "One phase"], [3, "Three phases"]]} value={phases} onChange={(p) => setPhases(p as 1 | 3)} />
        </>
      }
    >
      {({ percent, pf, ...values }) => {
        const t: TestInput = { ...values, phases };
        const problem = impossible(t);
        if (problem) return <p role="alert">{problem}</p>;
        const load: Load = { share: percent / 100, pf, leading };
        const [high, low] = [circuitAt(t, "high"), circuitAt(t, "low")];
        const now = underLoad(t, load);
        const best = bestShare(t);
        const base = baseOhm(t, t.high);
        const rows: [string, (c: Circuit) => number | null][] = [
          ["Resistance R", (c) => c.r],
          ["Reactance X", (c) => c.x],
          ["Iron losses Rc", (c) => c.rc],
          ["Magnetising Xm", (c) => c.xm],
        ];
        const ohm = (v: number | null) => (v === null ? "none" : `${four(v)} Ω`);
        return (
          <>
            <Announce>{`Voltage regulation ${n(now.regulation, 2)} %, efficiency ${n(now.efficiency, 2)} %`}</Announce>
            <dl>
              <div>
                <dt>Voltage regulation</dt>
                <dd>{n(now.regulation, 2)} %</dd>
              </div>
              <div>
                <dt>Efficiency</dt>
                <dd>{n(now.efficiency, 2)} %</dd>
              </div>
              <div>
                <dt>Highest efficiency</dt>
                <dd>
                  {n(underLoad(t, { ...load, share: best }).efficiency, 2)} % at {n(100 * best, 0)} % load
                </dd>
              </div>
            </dl>
            <CircuitDrawing c={high} />
            <div className="transmission-scroll" tabIndex={0} role="region" aria-label="Equivalent circuit">
              <table>
                <thead>
                  <tr>
                    <th scope="col">{phases === 3 ? "Per phase, as a star" : "Seen from the"}</th>
                    <th scope="col">High side</th>
                    <th scope="col">Low side</th>
                    <th scope="col">Per unit</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(([name, value]) => (
                    <tr key={name}>
                      <th scope="row">{name}</th>
                      <td>{ohm(value(high))}</td>
                      <td>{ohm(value(low))}</td>
                      <td>{value(high) === null ? "none" : four(value(high)! / base)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Charts t={t} load={load} />
            <h3>By hand</h3>
            <Steps t={t} load={load} />
          </>
        );
      }}
    </Calculator>
  );
}
