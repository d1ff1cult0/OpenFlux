"use client";

import { useId, useState } from "react";
import { abs, add, argDeg, polar, sequence, sub, type C } from "../physics";
import type { InteractiveProps } from "./index";

/**
 * Three-phase phasors: change the magnitude and angle of each phase voltage
 * and see the phasor diagram, the instantaneous waveforms, the line voltages
 * and the symmetrical components (Fortescue) follow.
 */

// Phase colours after the European wiring convention (IEC 60445): L1 brown, L2 black, L3 grey.
const COL = ["#8a4b1d", "#16202a", "#6b7685"];
const NAMES = ["a", "b", "c"];

const PRESETS: Record<string, { label: string; m: number[]; d: number[] }> = {
  balanced: { label: "Balanced", m: [1, 1, 1], d: [0, -120, 120] },
  sag: { label: "Voltage dip on phase a", m: [0.6, 1, 1], d: [0, -120, 120] },
  loss: { label: "Phase a lost", m: [0, 1, 1], d: [0, -120, 120] },
  shift: { label: "Phase b shifted", m: [1, 1, 1], d: [0, -100, 120] },
  reversed: { label: "Reversed sequence", m: [1, 1, 1], d: [0, 120, -120] },
};

function Slider({ label, value, min, max, step, unit, onChange }: { label: string; value: number; min: number; max: number; step: number; unit: string; onChange: (v: number) => void }) {
  const id = useId();
  return (
    <div className="tp-slider">
      <label htmlFor={id}>{label}</label>
      <input id={id} type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
      <output htmlFor={id}>
        {value.toFixed(step < 1 ? 2 : 0)}
        {unit}
      </output>
    </div>
  );
}

const fmtPhasor = (p: C) => {
  // Angles that round to zero (or of a zero phasor) print as 0, never as -0.0.
  const deg = abs(p) < 1e-9 || Math.abs(argDeg(p)) < 0.05 ? 0 : argDeg(p);
  return `${abs(p).toFixed(3)} ∠ ${deg.toFixed(1)}°`;
};

export function ThreePhase(props: InteractiveProps) {
  const start = PRESETS[String(props.preset ?? "balanced")] ?? PRESETS.balanced;
  const [m, setM] = useState(start.m);
  const [d, setD] = useState(start.d);
  const v = [0, 1, 2].map((i) => polar(m[i], d[i]));
  const seq = sequence(v[0], v[1], v[2]);
  const sum = add(add(v[0], v[1]), v[2]);
  const line = [sub(v[0], v[1]), sub(v[1], v[2]), sub(v[2], v[0])];
  const unbalance = abs(seq.pos) > 1e-9 ? (100 * abs(seq.neg)) / abs(seq.pos) : null;

  // Phasor diagram geometry (y up in maths, down in SVG).
  const R = 80;
  const cx = 100;
  const cy = 100;
  const tip = (p: C, k = 1) => [cx + R * p.re * k, cy - R * p.im * k];
  // Waveforms over one period: v(t) = |V| cos(wt + theta).
  const WW = 300;
  const WH = 200;
  const wave = (mag: number, deg: number) =>
    Array.from({ length: 121 }, (_, i) => {
      const wt = (i / 120) * 2 * Math.PI;
      const y = mag * Math.cos(wt + (deg * Math.PI) / 180);
      return `${i === 0 ? "M" : "L"}${(i / 120) * WW},${WH / 2 - y * 55}`;
    }).join(" ");

  return (
    <div className="tp">
      <div className="tp-presets" role="group" aria-label="Examples">
        {Object.entries(PRESETS).map(([k, p]) => (
          <button
            key={k}
            type="button"
            className="ghost"
            aria-pressed={m.every((x, i) => x === p.m[i]) && d.every((x, i) => x === p.d[i])}
            onClick={() => {
              setM(p.m);
              setD(p.d);
            }}
          >
            {p.label}
          </button>
        ))}
      </div>
      <div className="tp-plots">
        <svg viewBox="0 0 200 200" role="img" aria-label={`Phasor diagram: ${NAMES.map((n, i) => `V${n} ${fmtPhasor(v[i])}`).join(", ")}; sum ${fmtPhasor(sum)}`}>
          <circle cx={cx} cy={cy} r={R} fill="none" stroke="var(--rule)" />
          <line x1={cx - R - 8} y1={cy} x2={cx + R + 8} y2={cy} stroke="var(--rule)" />
          <line x1={cx} y1={cy - R - 8} x2={cx} y2={cy + R + 8} stroke="var(--rule)" />
          {v.map((p, i) => {
            const [x, y] = tip(p);
            return (
              <g key={i}>
                <line x1={cx} y1={cy} x2={x} y2={y} stroke={COL[i]} strokeWidth={2.5} markerEnd={`url(#tp-arrow-${i})`} />
                {abs(p) > 0.05 && (
                  <text x={cx + (x - cx) * 1.13} y={cy + (y - cy) * 1.13 + 4} textAnchor="middle" className="tp-label" fill={COL[i]}>
                    V{NAMES[i]}
                  </text>
                )}
              </g>
            );
          })}
          {abs(sum) > 0.01 && (() => {
            const [x, y] = tip(sum);
            return <line x1={cx} y1={cy} x2={x} y2={y} stroke="var(--bad)" strokeWidth={1.6} strokeDasharray="4 3" />;
          })()}
          <defs>
            {COL.map((col, i) => (
              <marker key={i} id={`tp-arrow-${i}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
                <path d="M0,0 L10,5 L0,10 z" fill={col} />
              </marker>
            ))}
          </defs>
        </svg>
        <svg viewBox={`0 0 ${WW} ${WH}`} role="img" aria-label="Instantaneous phase voltages over one period, and their sum (dashed)" className="tp-wave">
          <line x1={0} y1={WH / 2} x2={WW} y2={WH / 2} stroke="var(--rule)" />
          {v.map((_, i) => (
            <path key={i} d={wave(m[i], d[i])} stroke={COL[i]} strokeWidth={1.8} fill="none" />
          ))}
          <path d={wave(abs(sum), argDeg(sum))} stroke="var(--bad)" strokeWidth={1.4} strokeDasharray="4 3" fill="none" />
          <text x={4} y={14} className="tp-axis">
            v(t), pu
          </text>
          <text x={WW - 4} y={WH - 6} textAnchor="end" className="tp-axis">
            one period
          </text>
        </svg>
      </div>
      <div className="tp-controls">
        {[0, 1, 2].map((i) => (
          <fieldset key={i} className="tp-phase" style={{ borderTopColor: COL[i] }}>
            <legend>Phase {NAMES[i]}</legend>
            <Slider label="Magnitude" unit=" pu" value={m[i]} min={0} max={1.5} step={0.01} onChange={(x) => setM(m.map((y, j) => (j === i ? x : y)))} />
            <Slider label="Angle" unit="°" value={d[i]} min={-180} max={180} step={1} onChange={(x) => setD(d.map((y, j) => (j === i ? x : y)))} />
          </fieldset>
        ))}
      </div>
      <dl className="tp-results" aria-live="polite">
        <div>
          <dt>Sum of the phases (dashed)</dt>
          <dd>{fmtPhasor(sum)}</dd>
        </div>
        <div>
          <dt>Line voltages ab, bc, ca</dt>
          <dd>{line.map((l) => abs(l).toFixed(3)).join(", ")} pu</dd>
        </div>
        <div>
          <dt>Positive sequence</dt>
          <dd>{fmtPhasor(seq.pos)}</dd>
        </div>
        <div>
          <dt>Negative sequence</dt>
          <dd>{fmtPhasor(seq.neg)}</dd>
        </div>
        <div>
          <dt>Zero sequence</dt>
          <dd>{fmtPhasor(seq.zero)}</dd>
        </div>
        <div>
          <dt>Unbalance |V₂|/|V₁|</dt>
          <dd>{unbalance === null ? "undefined (no positive sequence)" : `${unbalance.toFixed(1)} %`}</dd>
        </div>
      </dl>
    </div>
  );
}
