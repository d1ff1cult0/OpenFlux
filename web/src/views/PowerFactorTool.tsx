"use client";

import { useState } from "react";
import { Announce } from "@/components/Announce";
import { short } from "@/engine/parameters";
import { correct, pointAt, type Correction, type LoadInput } from "@/engine/powerFactor";
import { Calculator, Choice, type Field } from "./PerUnitTools";

const FIELDS = {
  kw: { label: "Active power", unit: "kW", start: 100 },
  v: { label: "Voltage", unit: "V", start: 400 },
  now: { label: "Power factor now, lagging", unit: "", start: 0.75, must: "share" },
  target: { label: "Power factor wanted", unit: "", start: 0.95, must: "share" },
  hz: { label: "Frequency", unit: "Hz", start: 50 },
} satisfies Record<string, Field>;

const four = (x: number) => short(x, 4);

/** Active power to the right, reactive power up, before and after. */
function Triangle({ load, r }: { load: LoadInput; r: Correction }) {
  const k = Math.min(300 / load.kw, 190 / Math.max(r.before.kvar, 1e-9));
  const [right, low] = [70 + load.kw * k, 30 + r.before.kvar * k];
  const middle = low - r.after.kvar * k;
  const label = `Power triangle: ${four(load.kw)} kW with ${four(r.before.kvar)} kvar before and ${four(r.after.kvar)} kvar after; the capacitors make ${four(r.kvar)} kvar`;
  return (
    <svg className="power-triangle" viewBox={`0 0 540 ${low + 34}`} role="img" aria-label={label}>
      <title>{label}</title>
      <line x1={70} y1={low} x2={right} y2={low} />
      <line x1={right} y1={low} x2={right} y2={middle} />
      <line x1={70} y1={low} x2={right} y2={30} className="before" />
      <line x1={70} y1={low} x2={right} y2={middle} className="after" />
      <line x1={right} y1={middle} x2={right} y2={30} className="capacitors" />
      <text x={(70 + right) / 2} y={low + 22} textAnchor="middle">
        {four(load.kw)} kW
      </text>
      <text x={right + 12} y={(30 + middle) / 2 + 5}>
        {four(r.kvar)} kvar from capacitors
      </text>
      {r.after.kvar * k > 22 && (
        <text x={right + 12} y={(middle + low) / 2 + 5}>
          {four(r.after.kvar)} kvar left
        </text>
      )}
      <text x={(70 + right) / 2 - 12} y={(low + 30) / 2 - 8} textAnchor="end">
        {four(r.before.kva)} kVA before
      </text>
    </svg>
  );
}

function Steps({ load, r }: { load: LoadInput; r: Correction }) {
  const tan = (pf: number) => four(Math.sqrt(1 / pf ** 2 - 1));
  const three = load.phases === 3;
  return (
    <ol className="fault-steps">
      <li>
        The active power stays {four(load.kw)} kW. From tan φ = √(1/cos²φ − 1), tan φ is {tan(load.now)} now and {tan(load.target)} afterwards.
      </li>
      <li>
        Reactive power: {four(load.kw)} × {tan(load.now)} = {four(r.before.kvar)} kvar now, and {four(load.kw)} × {tan(load.target)} = {four(r.after.kvar)} kvar afterwards. The capacitors make the difference: <b>{four(r.kvar)} kvar</b>.
      </li>
      <li>
        Current: P / ({three ? "√3 " : ""}V cos φ) = {four(r.before.amps)} A now, and {four(r.after.amps)} A afterwards. The losses in the supply go with the square: 1 − ({four(r.after.amps)} / {four(r.before.amps)})² = <b>{short(r.lossesSaved, 3)} %</b> less.
      </li>
      <li>
        {three ? "In delta, each of the three capacitors has the line voltage and makes a third" : "The capacitor has the voltage of the load"}: C = Q / (2π f V²) = {four((1000 * r.kvar) / load.phases)} / (2π × {four(load.hz)} × {four(load.v)}²) = <b>{four(r.delta)} µF</b>.
      </li>
      {r.star !== null && (
        <li>
          In star the voltage is √3 times lower, so the same kvar takes three times the capacitance: <b>{four(r.star)} µF</b> each.
        </li>
      )}
    </ol>
  );
}

export function PowerFactorTool() {
  const [phases, setPhases] = useState<1 | 3>(3);
  return (
    <Calculator name="Power factor" fields={FIELDS} extra={<Choice label="The load has" options={[[1, "One phase"], [3, "Three phases"]]} value={phases} onChange={(p) => setPhases(p as 1 | 3)} />}>
      {(values) => {
        const load: LoadInput = { ...values, phases };
        if (load.target < load.now) return <p role="alert">The power factor wanted is lower than the one now. Capacitors raise it.</p>;
        const r = correct(load);
        const targets = [...new Set([0.9, 0.95, 0.98, 1, load.target])].filter((pf) => pf >= load.now).sort((a, b) => a - b);
        return (
          <>
            <Announce>{`Capacitors of ${four(r.kvar)} kvar`}</Announce>
            <dl>
              <div>
                <dt>Capacitors, together</dt>
                <dd>{four(r.kvar)} kvar</dd>
              </div>
              <div>
                <dt>{phases === 3 ? "Each of three, in delta" : "Capacitance"}</dt>
                <dd>{four(r.delta)} µF</dd>
              </div>
              {r.star !== null && (
                <div>
                  <dt>Each of three, in star</dt>
                  <dd>{four(r.star)} µF</dd>
                </div>
              )}
              <div>
                <dt>Current</dt>
                <dd>
                  {four(r.before.amps)} → {four(r.after.amps)} A
                </dd>
              </div>
              <div>
                <dt>Losses in the supply</dt>
                <dd>{r.lossesSaved ? `${short(r.lossesSaved, 3)} % lower` : "the same"}</dd>
              </div>
            </dl>
            <Triangle load={load} r={r} />
            <h3>What each target takes</h3>
            <div className="transmission-scroll" tabIndex={0} role="region" aria-label="Capacitors by power factor">
              <table>
                <thead>
                  <tr>
                    <th scope="col">Power factor</th>
                    <th scope="col">Capacitors</th>
                    <th scope="col">Current</th>
                    <th scope="col">Apparent power</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <th scope="row">{load.now} now</th>
                    <td>0 kvar</td>
                    <td>{four(r.before.amps)} A</td>
                    <td>{four(r.before.kva)} kVA</td>
                  </tr>
                  {targets.map((pf) => {
                    const p = pointAt(load, pf);
                    return (
                      <tr key={pf}>
                        <th scope="row">{pf}</th>
                        <td>{four(r.before.kvar - p.kvar)} kvar</td>
                        <td>{four(p.amps)} A</td>
                        <td>{four(p.kva)} kVA</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <h3>By hand</h3>
            <Steps load={load} r={r} />
          </>
        );
      }}
    </Calculator>
  );
}
