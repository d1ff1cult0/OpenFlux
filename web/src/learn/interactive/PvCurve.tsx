"use client";

import { useState } from "react";
import { pvNose, pvVoltages } from "../physics";
import type { InteractiveProps } from "./index";
import { Slider } from "./Slider";

/** PV curve of a load behind a reactance: both voltages, the nose, and the margin left. */

const FACTORS = [
  { label: "0.95 lagging", tan: Math.tan(Math.acos(0.95)) },
  { label: "1", tan: 0 },
  { label: "0.95 leading", tan: -Math.tan(Math.acos(0.95)) },
];

const W = 520;
const H = 260;
const BOX = { left: 44, right: 12, top: 14, bottom: 38 };
const MAX = { p: 9, v: 1.2 };
const px = (p: number) => BOX.left + (p / MAX.p) * (W - BOX.left - BOX.right);
const py = (v: number) => H - BOX.bottom - (v / MAX.v) * (H - BOX.top - BOX.bottom);

export function PvCurve(props: InteractiveProps) {
  const [x, setX] = useState(typeof props.x === "number" ? props.x : 0.1);
  const [p, setP] = useState(typeof props.p === "number" ? props.p : 3);
  const [factor, setFactor] = useState(1);
  const tan = FACTORS[factor].tan;
  const nose = pvNose(x, tan);
  const now = pvVoltages(p, x, tan);
  const margin = nose.p - p;

  // Steps that shrink towards the nose, where the curve is steep.
  const branch = (which: 0 | 1) =>
    Array.from({ length: 81 }, (_, i) => {
      const load = nose.p * Math.sin((i / 80) * (Math.PI / 2));
      const v = i === 80 ? nose.v : (pvVoltages(load, x, tan)?.[which] ?? nose.v);
      return `${i ? "L" : "M"}${px(load).toFixed(2)},${py(v).toFixed(2)}`;
    }).join(" ");

  return (
    <div className="tp">
      <div className="tp-presets" role="group" aria-label="Power factor of the load">
        {FACTORS.map((f, i) => (
          <button key={f.label} type="button" className="ghost" aria-pressed={i === factor} onClick={() => setFactor(i)}>
            Power factor {f.label}
          </button>
        ))}
      </div>
      <svg
        className="pv-plot"
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`Voltage against load. The largest load is ${nose.p.toFixed(2)} pu at ${nose.v.toFixed(3)} pu. ${now ? `At ${p.toFixed(2)} pu the voltage is ${now[0].toFixed(3)} pu.` : `At ${p.toFixed(2)} pu there is no solution.`}`}
      >
        {[0, 0.2, 0.4, 0.6, 0.8, 1, 1.2].map((v) => (
          <g key={v}>
            <line x1={BOX.left} x2={W - BOX.right} y1={py(v)} y2={py(v)} stroke="var(--rule)" />
            <text x={BOX.left - 6} y={py(v) + 4} textAnchor="end" className="tp-axis">
              {v.toFixed(1)}
            </text>
          </g>
        ))}
        {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((load) => (
          <text key={load} x={px(load)} y={H - BOX.bottom + 16} textAnchor="middle" className="tp-axis">
            {load}
          </text>
        ))}
        <text x={BOX.left} y={10} className="tp-axis">
          voltage, pu
        </text>
        <text x={W - BOX.right} y={H - 6} textAnchor="end" className="tp-axis">
          load P, pu
        </text>
        <path d={branch(0)} fill="none" stroke="var(--accent)" strokeWidth={2.2} />
        <path d={branch(1)} fill="none" stroke="var(--accent)" strokeWidth={2.2} strokeDasharray="5 4" />
        <line x1={px(p)} x2={px(p)} y1={py(0)} y2={py(MAX.v)} stroke={now ? "var(--ink-3)" : "var(--bad)"} strokeDasharray="2 3" />
        <circle cx={px(nose.p)} cy={py(nose.v)} r={4} fill="var(--paper)" stroke="var(--accent)" strokeWidth={2} />
        <text x={px(nose.p) + 9} y={py(nose.v) + 4} className="tp-axis">
          nose
        </text>
        {now?.map((v, i) => <circle key={i} cx={px(p)} cy={py(v)} r={5} fill={i ? "var(--paper)" : "var(--ink)"} stroke={i ? "var(--ink)" : "var(--paper)"} strokeWidth={2} />)}
      </svg>
      <div className="pv-controls">
        <Slider label="Load P" unit=" pu" value={p} min={0} max={MAX.p} step={0.05} onChange={setP} />
        <Slider label="Reactance x" unit=" pu" value={x} min={0.08} max={0.3} step={0.01} onChange={setX} />
      </div>
      <dl className="tp-results" aria-live="polite">
        <div>
          <dt>Voltage at the load</dt>
          <dd>{now ? `${now[0].toFixed(3)} pu (low solution ${now[1].toFixed(3)} pu)` : "no solution"}</dd>
        </div>
        <div>
          <dt>Largest load</dt>
          <dd>
            {nose.p.toFixed(2)} pu at {nose.v.toFixed(3)} pu
          </dd>
        </div>
        <div>
          <dt>Margin</dt>
          <dd>{margin >= 0 ? `${margin.toFixed(2)} pu` : `exceeded by ${(-margin).toFixed(2)} pu`}</dd>
        </div>
      </dl>
    </div>
  );
}
