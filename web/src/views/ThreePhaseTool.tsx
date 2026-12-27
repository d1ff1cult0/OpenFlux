"use client";

import { Announce } from "@/components/Announce";
import { short } from "@/engine/parameters";
import { powerOf, powerOfImpedance, type Known, type Phase, type Power } from "@/engine/threePhase";
import { Calculator, type Choice, type Field } from "./PerUnitTools";

const LOAD = {
  v: { label: "Voltage", unit: "V", start: 400 },
  load: { label: "Load", unit: "", start: 15 },
  pf: { label: "Power factor", unit: "", start: 0.85, must: "share" },
} satisfies Record<string, Field>;

const LOAD_CHOICES = {
  known: { label: "The load is in", options: [["kw", "kW"], ["a", "A"], ["kva", "kVA"]] },
  phase: { label: "The load has", options: [["3", "Three phases"], ["1", "One phase"]] },
  current: { label: "The current is", options: [["lagging", "Lagging"], ["leading", "Leading"]] },
} satisfies Record<string, Choice>;

const IMPEDANCE = {
  v: { label: "Voltage between lines", unit: "V", start: 400 },
  r: { label: "Resistance of one phase", unit: "Ω", start: 8, must: "zero" },
  x: { label: "Reactance of one phase", unit: "Ω", start: 6, must: "any" },
} satisfies Record<string, Field>;

const IMPEDANCE_CHOICES = { connection: { label: "The phases are in", options: [["star", "Star (Y)"], ["delta", "Delta (Δ)"]] } } satisfies Record<string, Choice>;

const four = (x: number) => short(x, 4);
const signed = (x: number) => four(x).replace("-", "−");
const lags = (p: Power) => (Math.abs(p.kvar) < 1e-9 * p.kva ? "" : p.kvar > 0 ? " lagging" : " leading");

/** Active power to the right; reactive power up, or down when the current leads. */
function Triangle({ p }: { p: Power }) {
  const k = Math.min(300 / p.kw, 170 / Math.max(Math.abs(p.kvar), 1e-9));
  const high = Math.abs(p.kvar) * k;
  const down = p.kvar < 0;
  const [right, base, tip] = [70 + p.kw * k, down ? 34 : 30 + high, down ? 34 + high : 30];
  const label = `Power triangle: ${four(p.kw)} kW, ${signed(p.kvar)} kvar and ${four(p.kva)} kVA`;
  return (
    <svg className="power-triangle" viewBox={`0 0 540 ${high + 64}`} role="img" aria-label={label}>
      <title>{label}</title>
      <line x1={70} y1={base} x2={right} y2={base} />
      {high > 1 && <line x1={right} y1={base} x2={right} y2={tip} className="capacitors" />}
      {high > 1 && <line x1={70} y1={base} x2={right} y2={tip} className="after" />}
      <text x={(70 + right) / 2} y={down ? 20 : base + 24} textAnchor="middle">
        {four(p.kw)} kW
      </text>
      {high > 14 && (
        <>
          <text x={right + 12} y={(base + tip) / 2 + 5}>
            {signed(p.kvar)} kvar
          </text>
          <text x={(70 + right) / 2 - 12} y={(base + tip) / 2 + (down ? 26 : -12)} textAnchor="end">
            {four(p.kva)} kVA
          </text>
        </>
      )}
    </svg>
  );
}

/** `given` is the connection of the impedances that were entered; the other row is then a load that takes the same. */
function Results({ p, three = true, given }: { p: Power; three?: boolean; given?: "star" | "delta" }) {
  const forms: [string, Phase][] = p.delta
    ? [
        [given === "delta" ? "Same in star" : "Star (Y)", p.star],
        [given === "star" ? "Same in delta" : "Delta (Δ)", p.delta],
      ]
    : [["The load", p.star]];
  if (given === "delta") forms.reverse();
  return (
    <>
      <Announce>{`${four(p.amps)} A, ${four(p.kw)} kW`}</Announce>
      <dl>
        <div>
          <dt>{three ? "Current in each line" : "Current"}</dt>
          <dd>{four(p.amps)} A</dd>
        </div>
        <div>
          <dt>Active power P</dt>
          <dd>{four(p.kw)} kW</dd>
        </div>
        <div>
          <dt>Reactive power Q</dt>
          <dd>{signed(p.kvar)} kvar</dd>
        </div>
        <div>
          <dt>Apparent power S</dt>
          <dd>{four(p.kva)} kVA</dd>
        </div>
        <div>
          <dt>Power factor</dt>
          <dd>
            {four(p.pf)}
            {lags(p)}
          </dd>
        </div>
      </dl>
      {p.kw > 0 && <Triangle p={p} />}
      <h3>{three ? "One phase of the load" : "The load as an impedance"}</h3>
      <div className="transmission-scroll" tabIndex={0} role="region" aria-label="One phase of the load">
        <table>
          <thead>
            <tr>
              <td />
              <th scope="col">Volt</th>
              <th scope="col">Ampere</th>
              <th scope="col">R, Ω</th>
              <th scope="col">X, Ω</th>
            </tr>
          </thead>
          <tbody>
            {forms.map(([name, f]) => (
              <tr key={name}>
                <th scope="row">{name}</th>
                <td>{four(f.v)}</td>
                <td>{four(f.i)}</td>
                <td>{four(f.r)}</td>
                <td>{signed(f.x)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

/** Current, power and impedance from one of kW, A and kVA. */
export function LoadPowerCalculator() {
  return (
    <Calculator name="Three-phase power" fields={LOAD} choices={LOAD_CHOICES}>
      {({ v, load, pf }, { known, phase, current }) => {
        const three = phase === "3";
        const p = powerOf({ v, load, known: known as Known, pf, leading: current === "leading", phases: three ? 3 : 1 });
        const root = three ? "√3 × " : "";
        return (
          <>
            <Results p={p} three={three} />
            <h3>By hand</h3>
            <ol className="fault-steps">
              {known === "a" ? (
                <li>
                  Apparent power: S = {three ? "√3 " : ""}V I = {root}
                  {four(v)} × {four(p.amps)} = <b>{four(p.kva)} kVA</b>. Active power: P = S cos φ = <b>{four(p.kw)} kW</b>.
                </li>
              ) : (
                <>
                  <li>{known === "kw" ? <>Apparent power: S = P / cos φ = {four(p.kw)} / {four(pf)} = <b>{four(p.kva)} kVA</b>.</> : <>Active power: P = S cos φ = {four(p.kva)} × {four(pf)} = <b>{four(p.kw)} kW</b>.</>}</li>
                  <li>
                    Current: I = S / ({three ? "√3 " : ""}V) = {four(1000 * p.kva)} / ({root}
                    {four(v)}) = <b>{four(p.amps)} A</b>.
                  </li>
                </>
              )}
              <li>
                Reactive power: Q = √(S² − P²) = <b>{signed(Math.abs(p.kvar))} kvar</b>{p.kvar < 0 ? ", which a load with a leading current supplies: it counts as negative" : ""}.
              </li>
              {p.delta && (
                <li>
                  In star, a phase has {four(v)} / √3 = {four(p.star.v)} V and the whole line current. In delta it has the full {four(v)} V and {four(p.amps)} / √3 = {four(p.delta.i)} A, so its impedance is three times as large.
                </li>
              )}
            </ol>
          </>
        );
      }}
    </Calculator>
  );
}

/** Current and power of three equal impedances. */
export function LoadImpedanceCalculator() {
  return (
    <Calculator name="Load impedance" fields={IMPEDANCE} choices={IMPEDANCE_CHOICES}>
      {({ v, r, x }, { connection }) => {
        if (r === 0 && x === 0) return <p role="alert">Resistance and reactance are both 0. That is a short circuit.</p>;
        const p = powerOfImpedance(v, r, x, connection === "delta");
        const other = powerOfImpedance(v, r, x, connection !== "delta");
        return (
          <>
            <Results p={p} given={connection as "star" | "delta"} />
            <p>
              &ldquo;Same in {connection === "delta" ? "star" : "delta"}&rdquo; is the load that takes the same current and power. Your own three impedances in {connection === "delta" ? "star" : "delta"} would take {four(other.amps)} A and {four(other.kw)} kW: {connection === "delta" ? "a third" : "three times as much"}.
            </p>
          </>
        );
      }}
    </Calculator>
  );
}
