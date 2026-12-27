"use client";

import { Announce } from "@/components/Announce";
import { short } from "@/engine/parameters";
import { CURVES, grade, tripTime, type CurveId, type Grading, type GradingInput } from "@/engine/relay";
import { Calculator, type Choice, type Field } from "./PerUnitTools";

const FIELDS = {
  pickup1: { heading: "Relay 1, nearest the fault", label: "Pick-up current", unit: "A", start: 200 },
  tms1: { label: "Time multiplier", unit: "", start: 0.1 },
  pickup2: { heading: "Relay 2, nearer the source", label: "Pick-up current of relay 2", unit: "A", start: 400 },
  fault: { heading: "Between them", label: "Largest fault current", unit: "A", start: 4000 },
  margin: { label: "Grading margin", unit: "s", start: 0.3, must: "zero" },
} satisfies Record<string, Field>;

const options = Object.entries(CURVES).map(([id, c]) => [id, c.name] as const);
const CHOICES = {
  curve1: { label: "Curve of relay 1", options },
  curve2: { label: "Curve of relay 2", options },
} satisfies Record<string, Choice>;

const four = (x: number) => short(x, 4);
const s = (x: number) => `${x < 10 ? x.toFixed(3) : short(x, 4)} s`;
const amps = (x: number) => `${short(x, 4)} A`;

/** Ticks 1, 2, 5, 10 ... within a range. */
const ticks = (from: number, to: number) =>
  Array.from({ length: 16 }, (_, k) => k - 5)
    .flatMap((e) => [1, 2, 5].map((m) => m * 10 ** e))
    .filter((t) => t >= from * 0.999 && t <= to * 1.001);

const [LEFT, RIGHT, TOP, BOTTOM] = [56, 372, 34, 270];

/** Both curves with logarithmic axes, as on a coordination sheet. */
function Curves({ input, r }: { input: GradingInput; r: Grading }) {
  const [c1, c2] = [CURVES[input.curve1], CURVES[input.curve2]];
  const [x0, x1] = [input.pickup1, input.fault * 1.15];
  const low = Math.min(r.t1, r.t2) / 1.8;
  const high = Math.max(20 * low, 12 * r.t2);
  const x = (i: number) => LEFT + ((RIGHT - LEFT) * Math.log(i / x0)) / Math.log(x1 / x0);
  const y = (t: number) => BOTTOM - ((BOTTOM - TOP) * Math.log(t / low)) / Math.log(high / low);
  const path = (time: (i: number) => number, pickup: number) => {
    const at = Array.from({ length: 161 }, (_, k) => pickup * 1.001 * (input.fault / pickup / 1.001) ** (k / 160)).filter((i) => time(i) <= high);
    return at.map((i, k) => `${k ? "L" : "M"}${x(i).toFixed(1)} ${y(time(i)).toFixed(1)}`).join("");
  };
  const label = `Trip time against current for both relays, on logarithmic axes. At ${amps(input.fault)} relay 1 trips after ${s(r.t1)} and relay 2 after ${s(r.t2)}`;
  const all = ticks(x0, x1);
  const across = all.length > 6 ? all.filter((t) => /^[15]/.test(t.toExponential())) : all;
  const up = ticks(low, high);
  const [y1, y2] = [y(r.t1), y(r.t2)];
  const push = Math.max(0, 22 - (y1 - y2)) / 2;
  return (
    <svg className="power-triangle fault-along relay-curves" viewBox="0 0 540 320" role="img" aria-label={label}>
      <title>{label}</title>
      {up.map((t) => (
        <g key={t}>
          <line x1={LEFT} x2={RIGHT} y1={y(t)} y2={y(t)} className="grid" />
          {(up.length <= 6 || /^1/.test(t.toExponential())) && (
            <text x={LEFT - 6} y={y(t) + 5} textAnchor="end">
              {four(t)}
            </text>
          )}
        </g>
      ))}
      {across.map((i) => (
        <g key={i}>
          <line x1={x(i)} x2={x(i)} y1={TOP} y2={BOTTOM} className="grid" />
          <text x={x(i)} y={BOTTOM + 19} textAnchor="middle">
            {four(i)}
          </text>
        </g>
      ))}
      <path d={path((i) => tripTime(c1, input.tms1, i / input.pickup1), input.pickup1)} className="largest" />
      <path d={path((i) => tripTime(c2, r.tms2, i / input.pickup2), input.pickup2)} className="smallest" />
      <line x1={x(input.fault)} x2={x(input.fault)} y1={y2} y2={y1} />
      <text x={x(input.fault) + 10} y={y2 + 5 - push}>
        Relay 2: {s(r.t2)}
      </text>
      <text x={x(input.fault) + 10} y={y1 + 5 + push}>
        Relay 1: {s(r.t1)}
      </text>
      <text x={(LEFT + RIGHT) / 2} y={BOTTOM + 42} textAnchor="middle">
        current, A
      </text>
      <text x={4} y={18}>
        time, s
      </text>
    </svg>
  );
}

/** The formula of a curve with its numbers. */
function Formula({ id, tms, m }: { id: CurveId; tms: string; m: number }) {
  const c = CURVES[id];
  const fraction = `${c.a} / (${four(m)}${c.p === 1 ? "" : "^"}`;
  return (
    <>
      {tms} × {c.b ? "(" : ""}
      {fraction.replace("^", "")}
      {c.p !== 1 && <sup>{c.p}</sup>} − 1){c.b ? ` + ${c.b})` : ""}
    </>
  );
}

function Steps({ input, r }: { input: GradingInput; r: Grading }) {
  const elsewhere = r.needed > r.atFault * 1.0001;
  return (
    <ol className="fault-steps">
      <li>
        Relay 1 sees {four(input.fault)} / {four(input.pickup1)} = {four(r.m1)} times its pick-up current, and trips after <Formula id={input.curve1} tms={four(input.tms1)} m={r.m1} /> = <b>{s(r.t1)}</b>.
      </li>
      <li>
        Relay 2 must wait {four(input.margin)} s longer: {s(r.t1 + input.margin)}.
      </li>
      <li>
        It sees {four(input.fault)} / {four(input.pickup2)} = {four(r.m2)} times its pick-up current. With a multiplier of 1 that takes <Formula id={input.curve2} tms="1" m={r.m2} /> = {s(r.unit2)}.
      </li>
      <li>
        Its multiplier is the ratio: {s(r.t1 + input.margin)} / {s(r.unit2)} = {elsewhere ? four(r.atFault) : <b>{four(r.atFault)}</b>}.
      </li>
      {elsewhere && (
        <li>
          But the two curves come closer at a smaller current. To keep the margin at {amps(r.closest)} too, it must be <b>{four(r.needed)}</b>.
        </li>
      )}
      <li>
        Rounded up to a step of 0.01: <b>{r.tms2.toFixed(2)}</b>. Relay 2 then trips after {s(r.t2)} at the largest fault current.
      </li>
    </ol>
  );
}

export function RelayTool() {
  return (
    <Calculator name="Relays" fields={FIELDS} choices={CHOICES}>
      {(values, { curve1, curve2 }) => {
        const input: GradingInput = { ...values, curve1: curve1 as CurveId, curve2: curve2 as CurveId };
        const r = grade(input);
        if (!r)
          return (
            <p role="alert">
              {input.pickup2 < input.pickup1
                ? "Relay 2 must not pick up before relay 1: give it the same pick-up current or a larger one. All currents are those in the line, not behind the current transformers."
                : `At ${amps(input.fault)} relay 2 does not trip. The fault current must be larger than its pick-up current.`}
            </p>
          );
        const rows: [string, string][] = [
          ["Multiplier of relay 2", r.tms2.toFixed(2)],
          ["Relay 1 trips after", s(r.t1)],
          ["Relay 2 trips after", s(r.t2)],
          ["Smallest time between them", `${s(r.gap)} at ${amps(r.closest)}`],
        ];
        return (
          <>
            <Announce>{`Multiplier of relay 2: ${r.tms2.toFixed(2)}. Relay 1 trips after ${s(r.t1)}, relay 2 after ${s(r.t2)}`}</Announce>
            <dl>
              {rows.map(([name, value]) => (
                <div key={name}>
                  <dt>{name}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
            <Curves input={input} r={r} />
            <h3>By hand</h3>
            <Steps input={input} r={r} />
          </>
        );
      }}
    </Calculator>
  );
}
