"use client";

import { Announce } from "@/components/Announce";
import { short } from "@/engine/parameters";
import { byHand, changed, GRAVITY, hang, load, type Conductor, type Hanging, type Span } from "@/engine/sagTension";
import { Calculator, type Field } from "./PerUnitTools";

/** ACSR 26/7 Drake, as in the manual that the tests compare with. */
const FIELDS = {
  length: { heading: "Span", label: "Distance between the supports", unit: "m", start: 350 },
  rise: { label: "Right support higher by", unit: "m", start: 0, must: "any" },
  mass: { heading: "Conductor", label: "Mass", unit: "kg/m", start: 1.628 },
  diameter: { label: "Diameter", unit: "mm", start: 28.14 },
  area: { label: "Cross-section, all strands", unit: "mm²", start: 468 },
  modulus: { label: "Modulus of elasticity", unit: "GPa", start: 74.2 },
  expansion: { label: "Thermal expansion", unit: "10⁻⁶/°C", start: 18.9 },
  strength: { label: "Rated strength", unit: "kN", start: 140 },
  tension: { heading: "Known condition, without ice and wind", label: "Horizontal tension", unit: "kN", start: 25 },
  from: { label: "Conductor temperature", unit: "°C", start: 15, must: "any" },
  to: { heading: "New condition", label: "New temperature", unit: "°C", start: 75, must: "any" },
  ice: { label: "Ice around the conductor", unit: "mm", start: 0, must: "zero" },
  wind: { label: "Wind pressure", unit: "Pa", start: 0, must: "zero" },
  stretch: { label: "Creep since then", unit: "mm/m", start: 0, must: "zero" },
} satisfies Record<string, Field>;

const four = (x: number) => short(x, 4);
const m = (x: number) => `${x.toFixed(2)} m`;
const kn = (x: number) => `${four(x / 1000)} kN`;
const degrees = (x: number) => `${four(x)} °C`.replace("-", "−");
const minus = (x: number) => four(x).replace("-", "−");

/** A round step that divides a range in two to five. */
function step(top: number) {
  const ten = 10 ** Math.floor(Math.log10(top));
  return [0.2, 0.25, 0.5, 1, 2].map((k) => k * ten).find((k) => top / k <= 5)!;
}
const between = (low: number, high: number, by: number) => Array.from({ length: Math.floor(high / by + 1e-9) - Math.ceil(low / by - 1e-9) + 1 }, (_, k) => (Math.ceil(low / by - 1e-9) + k) * by);

const [LEFT, RIGHT, TOP, BOTTOM] = [52, 500, 40, 270];

function SpanFigure({ span, before, after, names }: { span: Span; before: Hanging; after: Hanging; names: [string, string] }) {
  const high = Math.max(0, span.rise);
  const low = Math.min(before.lowest.y, after.lowest.y, 0, span.rise);
  const x = (d: number) => LEFT + ((RIGHT - LEFT) * d) / span.length;
  const y = (h: number) => TOP + ((BOTTOM - TOP) * (high - h)) / (high - low);
  const path = (s: Hanging) => Array.from({ length: 81 }, (_, k) => (span.length * k) / 80).map((d, k) => `${k ? "L" : "M"}${x(d).toFixed(1)} ${y(s.height(d)).toFixed(1)}`).join("");
  const label = `The span from the side: sag ${m(before.sag)} at ${names[0]}, and ${m(after.sag)} at ${names[1]}`;
  return (
    <svg className="power-triangle fault-along motor-curve sag-span" viewBox="0 0 540 326" role="img" aria-label={label}>
      <title>{label}</title>
      {between(low, high, step(high - low)).map((h) => (
        <g key={h}>
          <line x1={LEFT} x2={RIGHT} y1={y(h)} y2={y(h)} className="grid" />
          <text x={LEFT - 8} y={y(h) + 5} textAnchor="end">
            {minus(h)}
          </text>
        </g>
      ))}
      {between(0, span.length, step(span.length)).map((d) => (
        <text key={d} x={x(d)} y={BOTTOM + 22} textAnchor="middle">
          {four(d)}
        </text>
      ))}
      <path d={path(before)} className="before-change" />
      <path d={path(after)} className="largest" />
      <circle cx={x(0)} cy={y(0)} r={4} />
      <circle cx={x(span.length)} cy={y(span.rise)} r={4} />
      <circle cx={x(after.lowest.x)} cy={y(after.lowest.y)} r={6} className="now" />
      <text x={4} y={18}>
        height from the left support, m
      </text>
      <text x={(LEFT + RIGHT) / 2} y={BOTTOM + 46} textAnchor="middle">
        distance, m
      </text>
    </svg>
  );
}

interface Case {
  span: Span;
  c: Conductor;
  before: Hanging;
  after: Hanging;
  warmer: number;
  ice: number;
  wind: number;
  stretch: number;
}

function Steps({ span, c, before, after, warmer, ice, wind, stretch }: Case) {
  const hand = byHand(span.length, c, before.h, before.w, after.w, warmer, stretch);
  const ea = hand.ea / 1000;
  const h = before.h / 1000;
  const [w1, w2] = [(before.w * span.length) / 1000, (after.w * span.length) / 1000];
  const pull = load(c, ice, wind);
  return (
    <ol className="fault-steps">
      <li>
        Weight: w₁ = {four(c.mass)} × {GRAVITY} = <b>{four(before.w)} N/m</b>, over the span W₁ = w₁ S = {four(w1)} kN.
        {(ice > 0 || wind > 0) && (
          <>
            {" "}
            In the new condition it is {four(pull.down)} N/m down{ice > 0 && ", with ice of 900 kg/m³"}
            {wind > 0 && `, and the wind pushes ${four(pull.side)} N/m sideways`}: w₂ = <b>{four(after.w)} N/m</b> and W₂ = {four(w2)} kN.
          </>
        )}
      </li>
      <li>
        Sag at the known tension, as a parabola: D₁ = w₁ S² / (8 H₁) = {four(before.w / 1000)} × {four(span.length)}² / (8 × {four(h)}) = <b>{m((before.w * span.length ** 2) / 8 / before.h)}</b>.
      </li>
      <li>
        Stiffness: E A = {four(c.modulus)} × {four(c.area)} = <b>{four(ea)} kN</b>.
      </li>
      <li>
        The conductor gets longer by α Δθ = {four(c.expansion)} · 10⁻⁶ × {minus(warmer)} = {minus(c.expansion * warmer)} · 10⁻⁶{stretch > 0 && `, and ${four(stretch * 1000)} · 10⁻⁶ by creep`}. Its elastic stretch and its sag have to take that up, which gives H₂² (H₂ + k) = m.
      </li>
      <li>
        k = E A (W₁² / (24 H₁²) + α Δθ{stretch > 0 && " + creep"}) − H₁ = {four(ea)} × ({four((w1 ** 2 / 24 / h ** 2) * 1e6)} {warmer < 0 ? "−" : "+"} {four(Math.abs(c.expansion * warmer))}{stretch > 0 && ` + ${four(stretch * 1000)}`}) · 10⁻⁶ − {four(h)} = <b>{minus(hand.k / 1000)} kN</b>
      </li>
      <li>
        m = E A W₂² / 24 = {four(ea)} × {four(w2)}² / 24 = <b>{four(hand.m / 1e9)} kN³</b>
      </li>
      <li>
        Try values until both sides are equal: H₂ = <b>{kn(hand.h)}</b>. Then D₂ = w₂ S² / (8 H₂) = <b>{m(hand.sag)}</b>. The results above use the catenary{span.rise !== 0 && " and the difference in height"}: {kn(after.h)} and {m(after.sag)}.
      </li>
    </ol>
  );
}

const TABLE = [-20, -10, 0, 10, 20, 30, 40, 50, 60, 70, 80];

export function SagTensionTool() {
  return (
    <Calculator name="Sag and tension" fields={FIELDS}>
      {({ length, rise, mass, diameter, area, modulus, expansion, strength, tension, from, to, ice, wind, stretch }) => {
        const span: Span = { length, rise };
        const c: Conductor = { mass, diameter, area, modulus, expansion };
        const bare = load(c);
        if (tension > strength) return <p role="alert">The tension is above the rated strength of the conductor, {four(strength)} kN.</p>;
        if (bare.down * length > 4000 * tension) return <p role="alert">With so little tension the conductor hangs almost straight down. Enter a higher tension.</p>;
        const before = hang(span, bare, tension * 1000);
        const after = changed(span, c, before, load(c, ice, wind), to - from, stretch);
        const most = Math.max(after.left, after.right);
        const share = most / strength / 10;
        const fact = (s: Hanging): [string, string][] => [
          ["Sag", m(s.sag)],
          ["Horizontal tension", kn(s.h)],
          ["Largest tension", `${kn(Math.max(s.left, s.right))}, ${four(Math.max(s.left, s.right) / strength / 10)} % of the strength`],
          ["Conductor length", m(s.long)],
          ["Lowest point", `${m(Math.max(0, -s.lowest.y))} below the left support, ${four(s.lowest.x)} m from it`],
        ];
        const now = fact(after);
        if (wind > 0) now.splice(1, 0, ["Swung by the wind", `${four((after.swing * 180) / Math.PI)}°: ${m(after.sag * Math.cos(after.swing))} down and ${m(after.sag * Math.sin(after.swing))} sideways`]);
        const state = `${degrees(to)}${ice > 0 ? `, ${four(ice)} mm of ice` : ""}${wind > 0 ? `, ${four(wind)} Pa of wind` : ""}`;
        return (
          <>
            <Announce>{`Sag ${m(after.sag)} and horizontal tension ${kn(after.h)} at ${state}`}</Announce>
            <h3>New: {state}</h3>
            <dl>
              {now.map(([name, value]) => (
                <div key={name}>
                  <dt>{name}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
            {share > 100 && <p role="alert">The conductor breaks: the tension at the support is above its rated strength.</p>}
            <h3>Known: {degrees(from)}</h3>
            <dl>
              {fact(before).map(([name, value]) => (
                <div key={name}>
                  <dt>{name}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
            <SpanFigure span={span} before={before} after={after} names={[degrees(from), state]} />
            <p className="pv-key">The thick line is the new condition, with its lowest point, and the grey one the known condition. The height is drawn larger than the distance.</p>
            <h3>By temperature, without ice and wind{stretch > 0 && ", after the creep"}</h3>
            <div className="transmission-scroll" tabIndex={0} role="region" aria-label="Sag and tension by temperature">
              <table>
                <thead>
                  <tr>
                    <th scope="col">Conductor</th>
                    <th scope="col">Sag</th>
                    <th scope="col">Horizontal tension</th>
                    <th scope="col">Of the strength</th>
                  </tr>
                </thead>
                <tbody>
                  {TABLE.map((celsius) => {
                    const s = changed(span, c, before, bare, celsius - from, stretch);
                    return (
                      <tr key={celsius}>
                        <th scope="row">{degrees(celsius)}</th>
                        <td>{m(s.sag)}</td>
                        <td>{kn(s.h)}</td>
                        <td>{((100 * Math.max(s.left, s.right)) / strength / 1000).toFixed(1)} %</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <h3>By hand{rise !== 0 && ", as if the supports were level"}</h3>
            <Steps span={span} c={c} before={before} after={after} warmer={to - from} ice={ice} wind={wind} stretch={stretch} />
          </>
        );
      }}
    </Calculator>
  );
}
