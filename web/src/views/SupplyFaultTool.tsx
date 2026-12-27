"use client";

import { Announce } from "@/components/Announce";
import { short } from "@/engine/parameters";
import { size, supplyFault, type SupplyFault, type SupplyInput } from "@/engine/supplyFault";
import type { Metal } from "@/engine/voltageDrop";
import { Calculator, type Choice, type Field } from "./PerUnitTools";

const FIELDS = {
  gridMva: { heading: "Grid and transformer", label: "Short-circuit power of the grid", unit: "MVA", start: 500 },
  kva: { label: "Rated power", unit: "kVA", start: 630 },
  v: { label: "Low voltage, between lines", unit: "V", start: 400 },
  uk: { label: "Short-circuit voltage", unit: "%", start: 4 },
  pk: { label: "Load losses", unit: "kW", start: 4.6, must: "zero" },
  length: { heading: "Cable", label: "Length", unit: "m", start: 50, must: "zero" },
  area: { label: "Cross-section", unit: "mm²", start: 95 },
  x: { label: "Reactance", unit: "Ω/km", start: 0.08, must: "zero" },
  hot: { label: "Temperature after the fault", unit: "°C", start: 160 },
} satisfies Record<string, Field>;

const CHOICES = {
  metal: { label: "Conductor", options: [["cu", "Copper"], ["al", "Aluminium"]] },
  tolerance: { label: "Tolerance of the voltage", options: [["6", "±6 %"], ["10", "±10 %"]] },
} satisfies Record<string, Choice>;

const four = (x: number) => short(x, 4);
const kA = (x: number) => `${short(x, 3)} kA`;
const milli = (x: number) => short(1000 * x, 4);

/** The largest and the smallest current for a fault anywhere along the cable. */
function Along({ input, r }: { input: SupplyInput; r: SupplyFault }) {
  const top = r.largest.start.three;
  const at = Array.from({ length: 41 }, (_, i) => supplyFault({ ...input, length: (input.length * i) / 40 })!);
  const y = (i: number) => 200 - (165 * i) / top;
  const path = (value: (f: SupplyFault) => number) => at.map((f, i) => `${i ? "L" : "M"}${50 + (320 * i) / 40} ${y(value(f)).toFixed(1)}`).join("");
  const label = `Along ${four(input.length)} m of cable the largest current goes from ${kA(top)} to ${kA(r.largest.end.three)}, and the smallest from ${kA(r.smallest.start.two)} to ${kA(r.smallest.end.two)}`;
  const [high, low] = [y(r.largest.end.three), y(r.smallest.end.two)];
  const push = Math.max(0, 20 - (low - high)) / 2;
  return (
    <svg className="power-triangle fault-along" viewBox="0 0 540 232" role="img" aria-label={label}>
      <title>{label}</title>
      <line x1={50} y1={200} x2={370} y2={200} />
      <path d={path((f) => f.largest.end.three)} className="largest" />
      <path d={path((f) => f.smallest.end.two)} className="smallest" />
      <text x={50} y={y(top) - 12}>
        {kA(top)}
      </text>
      <text x={380} y={high + 5 - push}>
        {kA(r.largest.end.three)} largest
      </text>
      <text x={380} y={low + 5 + push}>
        {kA(r.smallest.end.two)} smallest
      </text>
      <text x={50} y={222}>
        0 m
      </text>
      <text x={370} y={222} textAnchor="end">
        {four(input.length)} m
      </text>
    </svg>
  );
}

function Steps({ input, r }: { input: SupplyInput; r: SupplyFault }) {
  const { grid, transformer, cable, kt, c, end } = r.largest;
  const small = r.smallest;
  const rows: [string, { r: number; x: number }][] = [["Grid", grid], ["Transformer", transformer], ["Cable, 20 °C", cable], ["Together", end.z]];
  return (
    <>
      <p>The largest current, at the end of the cable. Every impedance is seen from the low side, in milliohm:</p>
      <div className="transmission-scroll" tabIndex={0} role="region" aria-label="Impedances up to the fault">
        <table>
          <thead>
            <tr>
              <td />
              <th scope="col">R, mΩ</th>
              <th scope="col">X, mΩ</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(([name, z]) => (
              <tr key={name}>
                <th scope="row">{name}</th>
                <td>{milli(z.r)}</td>
                <td>{milli(z.x)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ol className="fault-steps">
        <li>
          Grid: Z = 1.1 V² / S = 1.1 × {four(input.v)}² / {four(input.gridMva)} MVA = <b>{milli(size(grid))} mΩ</b>, with R = 0.1 X.
        </li>
        <li>
          Transformer: Z = {four(input.uk)} % × V² / S = {milli(((input.uk / 100) * input.v ** 2) / (1000 * input.kva))} mΩ. R follows from the load losses, and X is the rest. IEC 60909 corrects both with K = 0.95 × {c} / (1 + 0.6 x) = <b>{four(kt)}</b>.
        </li>
        <li>
          Together: Z = √({milli(end.z.r)}² + {milli(end.z.x)}²) = <b>{milli(size(end.z))} mΩ</b>.
        </li>
        <li>
          Current: I = {c} V / (√3 Z) = {c} × {four(input.v)} / (√3 × {milli(size(end.z))} mΩ) = <b>{kA(end.three)}</b>.
        </li>
        <li>
          Peak: κ = 1.02 + 0.98 e<sup>−3R/X</sup> = {four(end.kappa)}, and κ √2 I = <b>{kA(end.peak)}</b>.
        </li>
        <li>
          The smallest current has a factor of {small.c} instead of {c}, no correction of the transformer, and a cable of {four(input.hot)} °C. That gives {kA(small.end.three)} for three phases, and √3 / 2 of it between two: <b>{kA(small.end.two)}</b>.
        </li>
      </ol>
    </>
  );
}

export function SupplyFaultTool() {
  return (
    <Calculator name="Supply fault" fields={FIELDS} choices={CHOICES}>
      {(values, { metal, tolerance }) => {
        const input: SupplyInput = { ...values, metal: metal as Metal, tolerance: tolerance === "10" ? 10 : 6 };
        const r = supplyFault(input);
        if (!r) return <p role="alert">These load losses need a short-circuit voltage of more than {four((100 * input.pk) / input.kva)} %. Check the losses in kW and the rated power in kVA.</p>;
        const rows: [string, number, number][] = [
          ["Largest, 3-phase", r.largest.start.three, r.largest.end.three],
          ["Its peak", r.largest.start.peak, r.largest.end.peak],
          ["Smallest, 3-phase", r.smallest.start.three, r.smallest.end.three],
          ["Smallest, 2-phase", r.smallest.start.two, r.smallest.end.two],
        ];
        return (
          <>
            <Announce>{`${kA(r.largest.start.three)} at the transformer, ${kA(r.largest.end.three)} at the end of the cable`}</Announce>
            <div className="transmission-scroll" tabIndex={0} role="region" aria-label="Short-circuit currents">
              <table>
                <thead>
                  <tr>
                    <td />
                    <th scope="col">Transformer</th>
                    <th scope="col">Cable end</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(([name, start, end]) => (
                    <tr key={name}>
                      <th scope="row">{name}</th>
                      <td>{kA(start)}</td>
                      <td>{kA(end)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="drop-warning">
              A breaker must be able to break the largest current at its place, and the protection must still see the smallest one. A fault from one phase to neutral or earth can be smaller still, and is not in this calculation.
            </p>
            {input.length > 0 && <Along input={input} r={r} />}
            <h3>By hand</h3>
            <Steps input={input} r={r} />
          </>
        );
      }}
    </Calculator>
  );
}
