"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { short } from "@/engine/parameters";
import { packNetwork } from "@/engine/sharedNetwork";
import { degrees, loadOf, sendingEnd, size, twoBuses, type Model, type SendingEnd, type TransmissionInput } from "@/engine/transmission";
import { add, scale, type C } from "@/learn/physics";
import { Calculator, type Field } from "./PerUnitTools";

const LINE = {
  v: { label: "Voltage at the load, line to line", unit: "kV", start: 210 },
  mw: { label: "Active power of the load", unit: "MW", start: 127.5, must: "zero" },
  pf: { label: "Power factor of the load", unit: "", start: 0.85, must: "share" },
  km: { label: "Length", unit: "km", start: 140 },
  r: { label: "Resistance", unit: "Ω/km", start: 0.12, must: "zero" },
  x: { label: "Reactance", unit: "Ω/km", start: 0.88 },
  b: { label: "Shunt susceptance", unit: "µS/km", start: 4.1, must: "zero" },
} satisfies Record<string, Field>;

const MODELS: [Model, string][] = [
  ["short", "Short line"],
  ["medium", "Medium, nominal π"],
  ["long", "Long, exact"],
];

const sign = (x: number, digits: number) => (Number(x.toFixed(digits)) === 0 ? 0 : x).toFixed(digits).replace("-", "−");
const phasor = (z: C, digits: number, unit = "") => `${sign(size(z), digits)}${unit && ` ${unit}`} ∠ ${sign(degrees(z), 2)}°`;

const ROWS: [string, (s: SendingEnd) => string][] = [
  ["Voltage, line to line", (s) => phasor(s.v, 2, "kV")],
  ["Current", (s) => phasor(s.i, 1, "A")],
  ["Active power", (s) => `${sign(s.mw, 2)} MW`],
  ["Reactive power", (s) => `${sign(s.mvar, 2)} Mvar`],
  ["Losses", (s) => `${sign(s.lossesMw, 2)} MW`],
  ["Efficiency", (s) => (s.efficiency === null ? "–" : `${sign(s.efficiency, 2)} %`)],
  ["Voltage regulation", (s) => `${sign(s.regulation, 2)} %`],
  ["A = D", (s) => phasor(s.A, 5)],
  ["B", (s) => phasor(s.B, 2, "Ω")],
  ["C", (s) => (size(s.C) ? phasor(scale(s.C, 1e6), 2, "µS") : "0")],
];

/** How V_S comes about: A V_R, plus B I_R. The current has its own scale. */
function Phasors({ input, s }: { input: TransmissionInput; s: SendingEnd }) {
  const unit = (z: C) => scale(z, 1 / input.v);
  const first = s.A;
  const total = unit(s.v);
  const { i } = loadOf(input);
  const current = size(i) ? scale(i, 0.45 / size(i)) : null;
  const load: C = { re: 1, im: 0 };
  const points = [{ re: 0, im: 0 }, first, total, ...(current ? [current] : []), load];
  const [left, right] = [Math.min(...points.map((p) => p.re)), Math.max(...points.map((p) => p.re))];
  const [low, high] = [Math.min(...points.map((p) => p.im)), Math.max(...points.map((p) => p.im))];
  const k = Math.min(420 / (right - left), 230 / Math.max(high - low, 0.1));
  const at = (p: C) => [50 + (p.re - left) * k, 40 + (high - p.im) * k] as const;
  const height = 80 + (high - low) * k;
  const arrows: [name: string, from: C, to: C, label: string, dx: number, dy: number][] = [
    ["load", { re: 0, im: 0 }, load, "V_R", 6, 16],
    ["part", { re: 0, im: 0 }, first, "A V_R", -52, -8],
    ["total", { re: 0, im: 0 }, total, "V_S", -10, -8],
  ];
  // Without load no current flows there, and both voltages differ only by A.
  if (current) {
    arrows.push(["part", first, total, "B I_R", 8, 4], ["current", { re: 0, im: 0 }, current, "I_R", 6, current.im > 0 ? -4 : 14]);
  }
  return (
    <svg className="phasors" viewBox={`0 0 540 ${height}`} role="img" aria-label={`Phasor diagram: the voltage at the sending end is ${phasor(s.v, 1, "kV")}, that at the load ${input.v} kV at 0°`}>
      <defs>
        {["load", "part", "total", "current"].map((name) => (
          <marker key={name} id={`phasor-${name}`} className={name} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M0 0L10 5L0 10z" />
          </marker>
        ))}
      </defs>
      {arrows.map(([name, from, to, label, dx, dy]) => {
        const [x1, y1] = at(from);
        const [x2, y2] = at(to);
        const inside = label === "B I_R" || label === "A V_R";
        const [x, y] = inside ? [(x1 + x2) / 2, (y1 + y2) / 2] : [x2, y2];
        const [letter, below] = [label.slice(0, -2), label.slice(-1)];
        return (
          <g key={label} className={name}>
            <line x1={x1} y1={y1} x2={x2} y2={y2} markerEnd={`url(#phasor-${name})`} />
            <text x={x + dx} y={y + dy}>
              {letter}
              <tspan dy="4" fontSize="11">
                {below}
              </tspan>
            </text>
          </g>
        );
      })}
    </svg>
  );
}

export function TransmissionTool() {
  const router = useRouter();
  const [leading, setLeading] = useState(false);
  const [note, setNote] = useState("");
  const solve = async (input: TransmissionInput) => {
    const packed = await packNetwork(twoBuses(input)).catch(() => null);
    if (packed) router.push(`/engineer/grid#${packed}`);
    else setNote("This browser cannot make the link to the workbench.");
  };
  return (
    <Calculator
      name="Transmission line"
      fields={LINE}
      extra={
        <div className="calculator-choice">
          <span>The current of the load is</span>
          <div className="segmented" role="group" aria-label="Current of the load">
            {[false, true].map((is) => (
              <button key={String(is)} type="button" aria-pressed={leading === is} onClick={() => setLeading(is)}>
                {is ? "Leading" : "Lagging"}
              </button>
            ))}
          </div>
        </div>
      }
    >
      {(values) => {
        const input = { ...values, leading };
        const load = loadOf(input);
        const results = MODELS.map(([model]) => sendingEnd(input, model));
        const exact = results[2];
        const off = (s: SendingEnd) => (100 * size(add(s.v, scale(exact.v, -1)))) / size(exact.v);
        return (
          <>
            <p>
              {input.mw === 0 ? "Nothing is connected at the end of the line." : `The load takes ${short(input.mw, 5)} MW and ${sign(load.mvar, 1)} Mvar: ${phasor(load.i, 1, "A")}.`}
            </p>
            <div className="transmission-scroll" tabIndex={0} role="region" aria-label="Sending end by line model">
              <table>
                <thead>
                  <tr>
                    <th scope="col">Sending end</th>
                    {MODELS.map(([model, label]) => (
                      <th key={model} scope="col">
                        {label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {ROWS.map(([label, value]) => (
                    <tr key={label}>
                      <th scope="row">{label}</th>
                      {results.map((s, k) => (
                        <td key={k}>{value(s)}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p>
              For this line the short model is {short(off(results[0]), 2)} % off in voltage, and the medium one {short(off(results[1]), 2)} %.
            </p>
            <Phasors input={input} s={exact} />
            <p>
              <button type="button" className="primary" onClick={() => void solve(input)}>
                Open as a load flow
              </button>
            </p>
            {note && <p role="status">{note}</p>}
          </>
        );
      }}
    </Calculator>
  );
}
