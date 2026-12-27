"use client";

import { Announce } from "@/components/Announce";
import { short } from "@/engine/parameters";
import { currentOf, dropOf, hotter, longest, resistance20, sizesOf, smallestSize, type CableInput, type Drop, type Metal, type Supply } from "@/engine/voltageDrop";
import { Calculator, type Choice, type Field } from "./PerUnitTools";

const FIELDS = {
  v: { label: "Voltage", unit: "V", start: 400 },
  load: { label: "Load", unit: "A or kW", start: 63 },
  pf: { label: "Power factor, lagging", unit: "", start: 0.85, must: "share" },
  length: { label: "Length, one way", unit: "m", start: 80 },
  area: { label: "Cross-section", unit: "mm²", start: 16 },
  celsius: { label: "Conductor temperature", unit: "°C", start: 70, must: "zero" },
  x: { label: "Reactance", unit: "Ω/km", start: 0.08, must: "zero" },
  limit: { label: "Largest drop allowed", unit: "%", start: 3 },
} satisfies Record<string, Field>;

const CHOICES = {
  unit: { label: "The load is in", options: [["a", "A"], ["kw", "kW"]] },
  supply: { label: "Supply", options: [["three", "Three phases"], ["one", "One phase"], ["dc", "DC"]] },
  metal: { label: "Conductor", options: [["cu", "Copper"], ["al", "Aluminium"]] },
} satisfies Record<string, Choice>;

const four = (x: number) => short(x, 4);
const three = (x: number) => short(x, 3);

/** The voltage from the start of the cable to its end, with the limit. */
function Along({ cable, d, limit }: { cable: CableInput; d: Drop; limit: number }) {
  const deepest = 1.25 * Math.max(d.percent, limit);
  const y = (percent: number) => 30 + (170 * percent) / deepest;
  const label = `The voltage goes down from ${four(cable.v)} V to ${four(cable.v - d.volts)} V over ${four(cable.length)} m; the limit is ${four(cable.v * (1 - limit / 100))} V`;
  // The labels at the right must not touch.
  const apart = Math.abs(y(d.percent) - y(limit)) < 22;
  const limitAbove = limit < d.percent;
  return (
    <svg className="power-triangle drop-along" viewBox="0 0 540 232" role="img" aria-label={label}>
      <title>{label}</title>
      <line x1={50} y1={30} x2={400} y2={30} className="start" />
      <line x1={50} y1={y(limit)} x2={400} y2={y(limit)} className="before" />
      <line x1={50} y1={30} x2={400} y2={y(d.percent)} className="after" />
      <circle cx={400} cy={y(d.percent)} r={4.5} />
      <text x={50} y={20}>
        {four(cable.v)} V
      </text>
      <text x={412} y={y(d.percent) + 5 + (apart ? (limitAbove ? 9 : -9) : 0)}>
        {four(cable.v - d.volts)} V
      </text>
      <text x={412} y={y(limit) + 5 + (apart ? (limitAbove ? -9 : 9) : 0)}>
        limit {limit} %
      </text>
      <text x={50} y={226}>
        0 m
      </text>
      <text x={400} y={226} textAnchor="end">
        {four(cable.length)} m
      </text>
    </svg>
  );
}

function Steps({ cable, d, kw }: { cable: CableInput; d: Drop; kw: number | null }) {
  const dc = cable.supply === "dc";
  const root = cable.supply === "three" ? "√3 × " : "";
  const sin = Math.sqrt(1 - cable.pf ** 2);
  const standard = sizesOf(cable.metal).includes(cable.area);
  return (
    <ol className="fault-steps">
      {kw !== null && (
        <li>
          Current: {four(1000 * kw)} W / ({root}
          {four(cable.v)} V{dc ? "" : ` × ${cable.pf}`}) = <b>{four(cable.amps)} A</b>.
        </li>
      )}
      <li>
        Resistance at 20 °C of {four(cable.area)} mm² {cable.metal === "cu" ? "copper" : "aluminium"}: {four(resistance20(cable.metal, cable.area))} Ω/km{standard ? "" : ", from the nearest standard size"}. At {four(cable.celsius)} °C it is {four(hotter(cable.metal, cable.celsius))} times that: <b>{four(d.r)} Ω/km</b>.
      </li>
      <li>
        {dc ? "The current goes there and back, so the drop is 2 I R L" : `${cable.supply === "three" ? "Between the lines the drop is √3" : "The current goes there and back, so the drop is 2"} I L (R cos φ + X sin φ)`}: {cable.supply === "three" ? "√3" : "2"} × {four(cable.amps)} × {four(cable.length / 1000)} km × {dc ? four(d.r) : `(${four(d.r)} × ${cable.pf} + ${four(d.x)} × ${four(sin)})`} = <b>{four(d.volts)} V</b>.
      </li>
      <li>
        Of {four(cable.v)} V that is <b>{three(d.percent)} %</b>.
      </li>
      <li>
        The cable becomes warm with {cable.supply === "three" ? "3" : "2"} I² R L = {cable.supply === "three" ? "3" : "2"} × {four(cable.amps)}² × {four(d.r)} × {four(cable.length / 1000)} = <b>{four(d.lossW)} W</b>.
      </li>
    </ol>
  );
}

export function VoltageDropTool() {
  return (
    <Calculator name="Voltage drop" fields={FIELDS} choices={CHOICES}>
      {({ load, limit, ...values }, { unit, ...chosen }) => {
        const supply = chosen.supply as Supply;
        const metal = chosen.metal as Metal;
        const kw = unit === "kw" ? load : null;
        const cable: CableInput = { ...values, supply, metal, amps: kw === null ? load : currentOf({ ...values, supply }, kw) };
        const d = dropOf(cable);
        const size = smallestSize(cable, limit);
        const fits = d.percent <= limit + 1e-9;
        if (d.atLoad === null) return <p role="alert">This cable cannot bring that current to the load: the whole voltage would be lost on the way. Check the length in m and the load.</p>;
        const sizes = sizesOf(metal);
        const from = Math.max(0, Math.min(sizes.length - 6, (size === null ? sizes.length : sizes.indexOf(size)) - 2));
        const shown = [...new Set([...sizes.slice(from, from + 6), cable.area])].sort((a, b) => a - b);
        return (
          <>
            <Announce>{`Voltage drop ${three(d.percent)} percent`}</Announce>
            <dl>
              <div>
                <dt>Voltage drop</dt>
                <dd>
                  {three(d.volts)} V, {three(d.percent)} %
                </dd>
              </div>
              <div>
                <dt>Within {limit} %</dt>
                <dd>{fits ? "yes" : "no"}</dd>
              </div>
              <div>
                <dt>Smallest size for {limit} %</dt>
                <dd>{size === null ? `above ${sizes.at(-1)} mm²` : `${size} mm²`}</dd>
              </div>
              <div>
                <dt>Greatest length with {four(cable.area)} mm²</dt>
                <dd>{three(longest(cable, limit))} m</dd>
              </div>
              <div>
                <dt>Lost in the cable</dt>
                <dd>{three(d.lossW)} W</dd>
              </div>
            </dl>
            <p className="drop-warning">
              This is about the voltage only. Whether a cable of this size may carry {four(cable.amps)} A depends on how it is laid: look that up as well.
            </p>
            <Along cable={cable} d={d} limit={limit} />
            <h3>Other sizes</h3>
            <div className="transmission-scroll" tabIndex={0} role="region" aria-label="Voltage drop by cross-section">
              <table>
                <thead>
                  <tr>
                    <th scope="col">Cross-section</th>
                    <th scope="col">Drop</th>
                    <th scope="col">At the load</th>
                    <th scope="col">Lost</th>
                    <th scope="col">Greatest length</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((area) => {
                    const c = { ...cable, area };
                    const o = dropOf(c);
                    return (
                      <tr key={area}>
                        <th scope="row">
                          {four(area)} mm²{area === cable.area ? " (yours)" : ""}
                        </th>
                        <td>{three(o.percent)} %</td>
                        <td>{four(cable.v - o.volts)} V</td>
                        <td>{three(o.lossW)} W</td>
                        <td>{three(longest(c, limit))} m</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <h3>By hand</h3>
            <Steps cable={cable} d={d} kw={kw} />
            {supply !== "dc" && (
              <p>
                With phasors instead of this usual formula, the voltage at the load is {short(d.atLoad, 5)} V instead of {short(cable.v - d.volts, 5)} V.
              </p>
            )}
          </>
        );
      }}
    </Calculator>
  );
}
