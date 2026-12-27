"use client";

import { Announce } from "@/components/Announce";
import { short } from "@/engine/parameters";
import { setOfNegative, setOfPositive, setOfZero, unbalanceOf } from "@/engine/symmetrical";
import { PHASE_COLOURS } from "@/learn/interactive/phaseColours";
import { A, abs, add, argDeg, mul, phases, polar, scale, sequence, type C } from "@/learn/physics";
import { Calculator, type Field } from "./PerUnitTools";

const FROM_PHASES = {
  am: { label: "Magnitude", unit: "", start: 100, must: "zero", heading: "Phase a" },
  ad: { label: "Angle", unit: "°", start: 0, must: "any" },
  bm: { label: "Magnitude", unit: "", start: 40, must: "zero", heading: "Phase b" },
  bd: { label: "Angle", unit: "°", start: -120, must: "any" },
  cm: { label: "Magnitude", unit: "", start: 110, must: "zero", heading: "Phase c" },
  cd: { label: "Angle", unit: "°", start: 140, must: "any" },
} satisfies Record<string, Field>;

const FROM_SETS = {
  zm: { label: "Magnitude", unit: "", start: 0.307, must: "zero", heading: "Zero sequence" },
  zd: { label: "Angle", unit: "°", start: 180, must: "any" },
  pm: { label: "Magnitude", unit: "", start: 0.644, must: "zero", heading: "Positive sequence" },
  pd: { label: "Angle", unit: "°", start: 0, must: "any" },
  nm: { label: "Magnitude", unit: "", start: 0.356, must: "zero", heading: "Negative sequence" },
  nd: { label: "Angle", unit: "°", start: 180, must: "any" },
} satisfies Record<string, Field>;

const A2 = mul(A, A);
const four = (x: number) => short(x, 4);

/** Zero when it is nothing but rounding beside the largest phasor. */
const tidy = (p: C, size: number): C => ({ re: Math.abs(p.re) < 1e-9 * size ? 0 : p.re, im: Math.abs(p.im) < 1e-9 * size ? 0 : p.im });
const angle = (p: C) => (abs(p) === 0 ? "0" : short(Number(argDeg(p).toFixed(2)), 5));
const polarText = (p: C) => (abs(p) === 0 ? "0" : `${four(abs(p))} ∠ ${angle(p)}°`);
const rectangular = (p: C) => `${four(p.re)} ${p.im < 0 ? "−" : "+"} j${four(Math.abs(p.im))}`;

function Dial({ name, set, size }: { name: string; set: readonly C[]; size: number }) {
  const at = (p: C, k = 1) => [80 + (62 * p.re * k) / size, 80 - (62 * p.im * k) / size];
  const same = abs(set[0]) > 0 && set.every((p) => abs({ re: p.re - set[0].re, im: p.im - set[0].im }) < 1e-9 * size);
  const label = `${name}: ${set.map((p, i) => `${"abc"[i]} ${polarText(p)}`).join(", ")}`;
  return (
    <figure>
      <svg viewBox="0 0 160 160" role="img" aria-label={label}>
        <title>{label}</title>
        <line x1={8} y1={80} x2={152} y2={80} className="axis" />
        <line x1={80} y1={8} x2={80} y2={152} className="axis" />
        {set.map((p, i) => {
          if (abs(p) < 0.01 * size || (same && i)) return null;
          const [x, y] = at(p);
          const out = 1 + ((same ? 0.34 : 0.2) * size) / abs(p);
          const [tx, ty] = at(p, out);
          return (
            <g key={i}>
              <line x1={80} y1={80} x2={x} y2={y} stroke={same ? "var(--ink)" : PHASE_COLOURS[i]} strokeWidth={2.5} />
              <circle cx={x} cy={y} r={3.5} fill={same ? "var(--ink)" : PHASE_COLOURS[i]} />
              <text x={tx} y={ty + 5} textAnchor="middle">
                {same ? "abc" : "abc"[i]}
              </text>
            </g>
          );
        })}
      </svg>
      <figcaption>{name}</figcaption>
    </figure>
  );
}

function Dials({ given, zero, pos, neg }: { given: readonly C[]; zero: C; pos: C; neg: C }) {
  const size = Math.max(...[...given, zero, pos, neg].map(abs), 1e-12);
  return (
    <div className="dials">
      <Dial name="The three phases" set={given} size={size} />
      <Dial name="Zero sequence" set={setOfZero(zero)} size={size} />
      <Dial name="Positive sequence" set={setOfPositive(pos)} size={size} />
      <Dial name="Negative sequence" set={setOfNegative(neg)} size={size} />
    </div>
  );
}

function Rows({ head, rows }: { head: string; rows: [string, C][] }) {
  return (
    <div className="transmission-scroll" tabIndex={0} role="region" aria-label={head}>
      <table>
        <thead>
          <tr>
            <th scope="col">{head}</th>
            <th scope="col">Magnitude</th>
            <th scope="col">Angle</th>
            <th scope="col">Rectangular</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([name, p]) => (
            <tr key={name}>
              <th scope="row">{name}</th>
              <td>{four(abs(p))}</td>
              <td>{angle(p)}°</td>
              <td>{rectangular(p)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const percent = (x: number | null) => (x === null ? "no positive sequence" : `${short(Math.abs(x) < 1e-6 ? 0 : x, 3)} %`);

export function SymmetricalTool() {
  return (
    <>
      <Calculator name="Symmetrical components" fields={FROM_PHASES}>
        {(v) => {
          const given = [polar(v.am, v.ad), polar(v.bm, v.bd), polar(v.cm, v.cd)] as const;
          const size = Math.max(v.am, v.bm, v.cm);
          if (!size) return <p role="alert">All three phasors are zero.</p>;
          const raw = sequence(...given);
          const [zero, pos, neg] = [raw.zero, raw.pos, raw.neg].map((p) => tidy(p, size));
          const u = unbalanceOf(...given);
          const [a, b, c] = given.map((p) => tidy(p, size));
          const turned = (k: C, p: C) => rectangular(tidy(mul(k, p), size));
          const sum = (x: C, y: C) => rectangular(tidy(add(add(a, x), y), size));
          return (
            <>
              <Announce>{`Positive sequence ${polarText(pos)}`}</Announce>
              <dl>
                <div>
                  <dt>Zero sequence</dt>
                  <dd>{polarText(zero)}</dd>
                </div>
                <div>
                  <dt>Positive sequence</dt>
                  <dd>{polarText(pos)}</dd>
                </div>
                <div>
                  <dt>Negative sequence</dt>
                  <dd>{polarText(neg)}</dd>
                </div>
                <div>
                  <dt>Negative / positive</dt>
                  <dd>{percent(u.negative)}</dd>
                </div>
                <div>
                  <dt>Zero / positive</dt>
                  <dd>{percent(u.zero)}</dd>
                </div>
              </dl>
              <Dials given={[a, b, c]} zero={zero} pos={pos} neg={neg} />
              <h3>By hand</h3>
              <Rows
                head="Phasor"
                rows={[
                  ["a", a],
                  ["b", b],
                  ["c", c],
                ]}
              />
              <ol className="fault-steps">
                <li>
                  Zero sequence, a third of the sum: ({sum(b, c)}) / 3 = <b>{rectangular(zero)}</b>.
                </li>
                <li>
                  Turn b by 120° and c by 240°: {turned(A, b)} and {turned(A2, c)}. With a, a third of the sum is the positive sequence: ({sum(mul(A, b), mul(A2, c))}) / 3 = <b>{rectangular(pos)}</b>.
                </li>
                <li>
                  The other way round, b by 240° and c by 120°: {turned(A2, b)} and {turned(A, c)}. That gives the negative sequence: ({sum(mul(A2, b), mul(A, c))}) / 3 = <b>{rectangular(neg)}</b>.
                </li>
                <li>
                  Check: the three together are phase a again, {rectangular(tidy(add(add(zero, pos), neg), size))}.
                </li>
              </ol>
              <p>
                If these are currents, the neutral or the earth carries three times the zero sequence: {polarText(tidy(scale(zero, 3), size))}.
                {u.lines !== null && ` If they are voltages, the voltages between the lines differ by up to ${percent(u.lines)} from their mean.`}
              </p>
            </>
          );
        }}
      </Calculator>
      <h2 id="back">From components to phases</h2>
      <p>It starts with the voltages at a line-to-ground fault on phase a, from an example of ABB.</p>
      <Calculator name="Phases from components" fields={FROM_SETS}>
        {(v) => {
          const [zero, pos, neg] = [polar(v.zm, v.zd), polar(v.pm, v.pd), polar(v.nm, v.nd)];
          const size = Math.max(v.zm, v.pm, v.nm);
          if (!size) return <p role="alert">All three components are zero.</p>;
          const p = phases(zero, pos, neg);
          const given = [p.a, p.b, p.c].map((x) => tidy(x, size));
          return (
            <>
              <Announce>{`Phase a ${polarText(given[0])}`}</Announce>
              <Rows
                head="Phase"
                rows={[
                  ["a = X₀ + X₁ + X₂", given[0]],
                  ["b = X₀ + a²X₁ + aX₂", given[1]],
                  ["c = X₀ + aX₁ + a²X₂", given[2]],
                ]}
              />
              <Dials given={given} zero={zero} pos={pos} neg={neg} />
            </>
          );
        }}
      </Calculator>
    </>
  );
}
