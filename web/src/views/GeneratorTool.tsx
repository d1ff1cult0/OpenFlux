"use client";

import { Announce } from "@/components/Announce";
import { capability, excitation, largestEmf, reactiveRange, type Limit, type Machine } from "@/engine/generator";
import { short } from "@/engine/parameters";
import { Calculator, type Field } from "./PerUnitTools";

const FIELDS = {
  mva: { label: "Rated power", unit: "MVA", start: 100, heading: "Machine" },
  kv: { label: "Rated voltage, line to line", unit: "kV", start: 13.8 },
  pf: { label: "Rated power factor, lagging", unit: "", start: 0.85, must: "share" },
  xs: { label: "Synchronous reactance", unit: "pu", start: 1.8 },
  turbine: { label: "Most power of the turbine", unit: "MW", start: 85 },
  angle: { label: "Largest load angle allowed", unit: "°", start: 70 },
  v: { label: "Terminal voltage, line to line", unit: "kV", start: 13.8, heading: "Working point" },
  p: { label: "Active power", unit: "MW", start: 70, must: "zero" },
  q: { label: "Reactive power, supplied", unit: "Mvar", start: 30, must: "any" },
} satisfies Record<string, Field>;

const BY: Record<Limit, string> = { stator: "current in the stator", field: "current in the field winding", angle: "load angle" };
const NAME: Record<Limit, string> = { stator: "stator", field: "field", angle: "load angle" };
const minus = (text: string) => text.replace("-", "−");
const three = (x: number) => minus(short(x, 3));
const four = (x: number) => minus(short(x, 4));

/** A round step that gives about n parts. */
function stepFor(span: number, n: number) {
  const raw = span / n;
  const ten = 10 ** Math.floor(Math.log10(raw));
  return ten * [1, 2, 5, 10].find((k) => k * ten >= raw)!;
}

function Diagram({ m, v, p, q, fits }: { m: Machine; v: number; p: number; q: number; fits: boolean }) {
  const edge = capability(m, v);
  // All in per unit; the centre of the circles of constant EMF is at −V²/X.
  const centre = -(v ** 2) / m.xs;
  const left = Math.min(centre, q, ...edge.map((e) => e.range.min)) - 0.08;
  const right = Math.max(q, 0.1, ...edge.map((e) => e.range.max)) + 0.12;
  const top = Math.max(p, 0.1, ...edge.map((e) => e.p)) * 1.08;
  const k = Math.min(560 / (right - left), 400 / top);
  const width = 80 + (right - left) * k;
  const height = 72 + top * k;
  const x = (at: number) => 50 + (at - left) * k;
  const y = (at: number) => 18 + (top - at) * k;
  const step = stepFor((right - left) * m.mva, 9);
  const ticks = (from: number, to: number) => {
    const out: number[] = [];
    for (let i = Math.ceil((from * m.mva) / step); i * step <= to * m.mva; i++) out.push(i * step);
    return out;
  };
  const line = (points: [number, number][]) => points.map(([a, b]) => `${x(a).toFixed(1)},${y(b).toFixed(1)}`).join(" ");
  const region: [number, number][] = [...edge.map((e): [number, number] => [e.range.max, e.p]), ...edge.toReversed().map((e): [number, number] => [e.range.min, e.p])];
  const { e, delta } = excitation(p, q, v, m.xs);
  const r = Math.min(34, ((e * v) / m.xs) * k * 0.5);
  // The limits, named along the edge of the area.
  const named = [edge[Math.floor(edge.length * 0.85)], edge[Math.floor(edge.length * 0.4)]];
  const label = `Capability curve. The working point, ${four(p * m.mva)} MW and ${four(q * m.mva)} Mvar, is ${fits ? "inside" : "outside"} it.`;
  return (
    <svg className="capability" viewBox={`0 0 ${width.toFixed(1)} ${height.toFixed(1)}`} role="img" aria-label={label}>
      <title>{label}</title>
      {edge.length > 1 && <polygon className="region" points={line(region)} />}
      {ticks(left, right).map((t) => (
        <g key={t}>
          <line className="grid" x1={x(t / m.mva)} x2={x(t / m.mva)} y1={y(0)} y2={y(0) + 6} />
          <text x={x(t / m.mva)} y={y(0) + 22} textAnchor="middle">
            {four(t)}
          </text>
        </g>
      ))}
      {ticks(0, top).map((t) => (
        <g key={t}>
          <line className="grid" x1={x(left)} x2={x(right)} y1={y(t / m.mva)} y2={y(t / m.mva)} />
          <text x={x(left) - 6} y={y(t / m.mva) + 4} textAnchor="end">
            {four(t)}
          </text>
        </g>
      ))}
      <line className="axis" x1={x(left)} x2={x(right)} y1={y(0)} y2={y(0)} />
      <line className="axis" x1={x(0)} x2={x(0)} y1={y(0)} y2={y(top)} />
      <line className="phasor" x1={x(centre)} y1={y(0)} x2={x(0)} y2={y(0)} />
      <line className="phasor emf" x1={x(centre)} y1={y(0)} x2={x(q)} y2={y(p)} />
      <line className="phasor" x1={x(0)} y1={y(0)} x2={x(q)} y2={y(p)} />
      {delta > 2 && (
        <>
          <path className="angle" d={`M${x(centre) + r} ${y(0)}A${r} ${r} 0 0 0 ${x(centre) + r * Math.cos((delta * Math.PI) / 180)} ${y(0) - r * Math.sin((delta * Math.PI) / 180)}`} />
          <text className="name" x={x(centre) + (r + 10) * Math.cos((delta * Math.PI) / 360)} y={y(0) + 4 - (r + 10) * Math.sin((delta * Math.PI) / 360)} textAnchor="middle">
            δ
          </text>
        </>
      )}
      {edge.length > 1 && (
        <>
          <text className="limit" x={x(named[0].range.min) + 10} y={y(named[0].p) + 4}>
            {NAME[named[0].range.minBy]}
          </text>
          <text className="limit" x={x(named[1].range.max) - 10} y={y(named[1].p) + 4} textAnchor="end">
            {NAME[named[1].range.maxBy]}
          </text>
          {m.turbine <= v * m.mva && (
            <text className="limit" x={x((edge.at(-1)!.range.min + edge.at(-1)!.range.max) / 2)} y={y(edge.at(-1)!.p) + 20} textAnchor="middle">
              turbine
            </text>
          )}
        </>
      )}
      <text className="name" x={(x(centre) + x(0)) / 2} y={y(0) - 8} textAnchor="middle">
        V
      </text>
      <text className="name" x={(x(centre) + x(q)) / 2 - 8} y={(y(0) + y(p)) / 2 - 8} textAnchor="end">
        E
      </text>
      <circle className={fits ? "point" : "point out"} cx={x(q)} cy={y(p)} r={6} />
      <text x={x(right)} y={y(0) + 46} textAnchor="end">
        Reactive power supplied, Mvar
      </text>
      <text x={x(0) + 6} y={y(top) + 4}>
        MW
      </text>
    </svg>
  );
}

export function GeneratorTool() {
  return (
    <Calculator name="Synchronous generator" fields={FIELDS}>
      {(f) => {
        if (f.angle > 90) return <p role="alert">Beyond a load angle of 90° the machine loses step. Allow at most 90°.</p>;
        const m: Machine = f;
        const [p, q, v] = [f.p / m.mva, f.q / m.mva, f.v / m.kv];
        const { e, delta } = excitation(p, q, v, m.xs);
        const range = reactiveRange(m, p, v);
        const most = largestEmf(m);
        const current = Math.hypot(p, q) / v;
        const base = m.mva / (Math.sqrt(3) * m.kv);
        const pullOut = (v * e) / m.xs;
        const over = [
          p * m.mva > m.turbine * (1 + 1e-9) && "the power of the turbine",
          current > 1 + 1e-9 && "the current in the stator",
          e > most + 1e-9 && "the current in the field winding",
          delta > m.angle + 1e-9 && "the load angle",
        ].filter((x) => x !== false);
        return (
          <>
            <Announce>{`Load angle ${three(delta)} degrees, ${over.length ? "outside" : "inside"} the capability curve`}</Announce>
            <p className={over.length ? "swing-verdict lost" : "swing-verdict"}>{over.length ? `Not allowed. Too large: ${over.join(" and ")}.` : "The machine can work here."}</p>
            <dl>
              <div>
                <dt>EMF E</dt>
                <dd>
                  {four(e)} pu, {four(e * m.kv)} kV
                </dd>
              </div>
              <div>
                <dt>Load angle δ</dt>
                <dd>{four(delta)}°</dd>
              </div>
              <div>
                <dt>Current in the stator</dt>
                <dd>
                  {four(current * base)} kA, {three(100 * current)} %
                </dd>
              </div>
              <div>
                <dt>Pull-out power with this excitation</dt>
                <dd>{four(pullOut * m.mva)} MW</dd>
              </div>
              <div>
                <dt>Reactive power possible at {four(f.p)} MW</dt>
                <dd>{range ? `${three(range.min * m.mva)} to ${three(range.max * m.mva)} Mvar` : "none"}</dd>
              </div>
            </dl>
            <Diagram m={m} v={v} p={p} q={q} fits={!over.length} />
            <p>
              The coloured area is where the machine may work{range && <>. At {four(f.p)} MW the {BY[range.maxBy]} sets the upper limit and the {BY[range.minBy]} the lower one</>}. The triangle is that of the voltages, times V/X: the terminal voltage V along the axis, the EMF E dashed, and the voltage across the reactance up to the working point.
            </p>
            <h3>By hand</h3>
            <ol className="fault-steps">
              <li>
                Per unit on the rating: P = {four(p)}, Q = {four(q)}, V = {four(v)}.
              </li>
              <li>
                E = V + X Q / V + j X P / V = {four(v + (m.xs * q) / v)} + j{four((m.xs * p) / v)} = <b>{four(e)} ∠ {four(delta)}°</b>.
              </li>
              <li>
                Pull-out power, at 90°: E V / X = {four(pullOut)} = <b>{four(pullOut * m.mva)} MW</b>.
              </li>
              <li>
                Largest EMF, from step 2 at the rating (P = {four(m.pf)}, Q = {four(Math.sqrt(1 - m.pf ** 2))}, V = 1): {four(most)}.
              </li>
              {range && (
                <li>
                  Highest Q at this P: the stator allows √(V² − P²) = {four(Math.sqrt(v ** 2 - p ** 2))}, the field √((E V / X)² − P²) − V² / X = {four(Math.sqrt(((most * v) / m.xs) ** 2 - p ** 2) - v ** 2 / m.xs)}. The smaller one counts: <b>{three(range.max * m.mva)} Mvar</b>.
                </li>
              )}
              {range && (
                <li>
                  Lowest Q: the stator allows −{four(Math.sqrt(v ** 2 - p ** 2))}, the load angle P / tan {four(m.angle)}° − V² / X = {four(p / Math.tan((m.angle * Math.PI) / 180) - v ** 2 / m.xs)}. The higher one counts: <b>{three(range.min * m.mva)} Mvar</b>.
                </li>
              )}
            </ol>
          </>
        );
      }}
    </Calculator>
  );
}
