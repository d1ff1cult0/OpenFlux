"use client";

import { Announce } from "@/components/Announce";
import { convection, fromSun, radiated, rating, resistance, temperature, type Weather, type Wire } from "@/engine/lineRating";
import { short } from "@/engine/parameters";
import { Calculator, type Field } from "./PerUnitTools";

/** ACSR 26/7 Drake, the conductor of the example in IEEE 738. */
const FIELDS = {
  diameter: { heading: "Conductor", label: "Diameter", unit: "mm", start: 28.14 },
  r25: { label: "AC resistance at 25 °C", unit: "Ω/km", start: 0.07283 },
  r75: { label: "AC resistance at 75 °C", unit: "Ω/km", start: 0.08688 },
  emissivity: { label: "Emissivity", unit: "", start: 0.8, must: "share" },
  absorptivity: { label: "Share of the sun it takes in", unit: "", start: 0.8, must: "share" },
  limit: { label: "Highest temperature", unit: "°C", start: 80 },
  air: { heading: "Weather", label: "Air", unit: "°C", start: 30, must: "any" },
  wind: { label: "Wind speed", unit: "m/s", start: 0.6, must: "zero" },
  angle: { label: "Angle between wind and line", unit: "°", start: 90, must: "zero" },
  sun: { label: "Sun on the conductor", unit: "W/m²", start: 1000, must: "zero" },
  altitude: { label: "Height above the sea", unit: "m", start: 0, must: "zero" },
  amps: { heading: "Line", label: "Current now, per phase", unit: "A", start: 800, must: "zero" },
  bundle: { label: "Conductors per phase", unit: "", start: 1, must: "count" },
  kv: { label: "Voltage, between lines", unit: "kV", start: 220 },
} satisfies Record<string, Field>;

const four = (x: number) => short(x, 4);
const minus = (x: number) => four(x).replace("-", "−");
const amp = (x: number) => `${Math.round(x)} A`;
const degrees = (x: number) => `${x.toFixed(1).replace("-", "−")} °C`;

/** A round step that divides a range in two to five. */
function step(top: number) {
  const ten = 10 ** Math.floor(Math.log10(top));
  return [0.2, 0.25, 0.5, 1, 2].map((k) => k * ten).find((k) => top / k <= 5)!;
}
const between = (low: number, high: number, by: number) => Array.from({ length: Math.floor(high / by + 1e-9) - Math.ceil(low / by - 1e-9) + 1 }, (_, k) => (Math.ceil(low / by - 1e-9) + k) * by);

const [LEFT, RIGHT, TOP, BOTTOM] = [52, 500, 40, 270];

/** Temperature of the conductor against its current, in this weather. */
function Curve({ c, w, limit, most, now }: { c: Wire; w: Weather; limit: number; most: number; now: { amps: number; celsius: number } }) {
  const right = Math.max(most, now.amps) * 1.15;
  const list = Array.from({ length: 61 }, (_, k) => (right * k) / 60).map((a) => [a, temperature(c, w, a)!] as const);
  const [low, high] = [Math.min(w.air, 0), Math.max(limit, list[60][1])];
  const x = (a: number) => LEFT + ((RIGHT - LEFT) * a) / right;
  const y = (t: number) => BOTTOM - ((BOTTOM - TOP) * (t - low)) / (high - low);
  const label = `Temperature of the conductor against its current: ${degrees(list[0][1])} without current, ${degrees(limit)} at ${amp(most)}, and now ${degrees(now.celsius)} at ${amp(now.amps)}`;
  return (
    <svg className="power-triangle fault-along motor-curve rating-curve" viewBox="0 0 540 326" role="img" aria-label={label}>
      <title>{label}</title>
      {between(low, high, step(high - low)).map((t) => (
        <g key={t}>
          <line x1={LEFT} x2={RIGHT} y1={y(t)} y2={y(t)} className="grid" />
          <text x={LEFT - 8} y={y(t) + 5} textAnchor="end">
            {minus(t)}
          </text>
        </g>
      ))}
      {between(0, right, step(right)).map((a) => (
        <text key={a} x={x(a)} y={BOTTOM + 22} textAnchor="middle">
          {four(a)}
        </text>
      ))}
      <path d={`M${LEFT} ${y(limit).toFixed(1)}H${x(most).toFixed(1)}V${BOTTOM}`} className="limit" />
      <path d={list.map(([a, t], k) => `${k ? "L" : "M"}${x(a).toFixed(1)} ${y(t).toFixed(1)}`).join("")} className="largest" />
      <circle cx={x(most)} cy={y(limit)} r={4} />
      <circle cx={x(now.amps)} cy={y(now.celsius)} r={6} className="now" />
      <text x={4} y={18}>
        temperature, °C
      </text>
      <text x={(LEFT + RIGHT) / 2} y={BOTTOM + 46} textAnchor="middle">
        current per conductor, A
      </text>
    </svg>
  );
}

function Steps({ c, w, limit, most }: { c: Wire; w: Weather; limit: number; most: number }) {
  const v = convection(c, w, limit);
  const [r, sun] = [radiated(c, w, limit), fromSun(c, w)];
  const k = v.direction;
  const rise = limit - w.air;
  return (
    <ol className="fault-steps">
      <li>
        The air at the surface has the mean temperature: ({four(limit)} + {minus(w.air)}) / 2 = <b>{minus(v.film)} °C</b>. There its density is {four(v.density)} kg/m³, its viscosity {four(v.viscosity * 1e6)} · 10⁻⁶ kg/(m s) and its conductivity λ = {four(v.conductivity)} W/(m °C).
      </li>
      <li>
        Reynolds number: Re = D ρ v / μ = {four(c.diameter / 1000)} × {four(v.density)} × {four(w.wind)} / ({four(v.viscosity * 1e6)} · 10⁻⁶) = <b>{four(v.reynolds)}</b>. The direction of the wind gives a factor K = {four(k)}.
      </li>
      <li>
        Heat to the air, by three formulas, of which the largest counts:
        <br />
        little wind: K (1.01 + 1.35 Re<sup>0.52</sup>) λ ΔT = {four(k)} × {four(1.01 + 1.35 * v.reynolds ** 0.52)} × {four(v.conductivity)} × {four(rise)} = {four(v.low)} W/m
        <br />
        much wind: 0.754 K Re<sup>0.6</sup> λ ΔT = {four(v.high)} W/m
        <br />
        no wind: 3.645 ρ<sup>0.5</sup> D<sup>0.75</sup> ΔT<sup>1.25</sup> = {four(v.still)} W/m
        <br />
        So q<sub>c</sub> = <b>{four(v.heat)} W/m</b>.
      </li>
      <li>
        Radiated: q<sub>r</sub> = 17.8 D ε ((T/100)⁴ − (T<sub>air</sub>/100)⁴) in kelvin = 17.8 × {four(c.diameter / 1000)} × {four(c.emissivity)} × ({four(((limit + 273) / 100) ** 4)} − {four(((w.air + 273) / 100) ** 4)}) = <b>{four(r)} W/m</b>.
      </li>
      <li>
        From the sun: q<sub>s</sub> = α G D = {four(c.absorptivity)} × {four(w.sun)} × {four(c.diameter / 1000)} = <b>{four(sun)} W/m</b>.
      </li>
      <li>
        Resistance at {four(limit)} °C: {four(c.r25)} + ({four(c.r75)} − {four(c.r25)}) × ({four(limit)} − 25) / 50 = <b>{four(1000 * resistance(c, limit))} Ω/km</b>.
      </li>
      <li>
        The current may bring in what is left: I = √((q<sub>c</sub> + q<sub>r</sub> − q<sub>s</sub>) / R) = √(({four(v.heat)} + {four(r)} − {four(sun)}) / ({four(1000 * resistance(c, limit))} · 10⁻³)) = <b>{amp(most)}</b>.
      </li>
    </ol>
  );
}

const WINDS = [0, 0.6, 1, 2, 4, 8];
const AIRS = [-10, 0, 10, 20, 30, 40];

export function LineRatingTool() {
  return (
    <Calculator name="Line rating" fields={FIELDS}>
      {({ diameter, r25, r75, emissivity, absorptivity, limit, air, wind, angle, sun, altitude, amps, bundle, kv }) => {
        const c: Wire = { diameter, r25, r75, emissivity, absorptivity };
        const w: Weather = { air, wind, angle, sun, altitude };
        if (angle > 90) return <p role="alert">Enter the angle between wind and line from 0 (along it) to 90 (across it).</p>;
        if (r75 < r25) return <p role="alert">The resistance at 75 °C must be at least that at 25 °C.</p>;
        if (air < -90 || air > 60) return <p role="alert">Enter an air temperature between −90 and 60 °C.</p>;
        const most = rating(c, w, limit);
        if (most === null) return <p role="alert">{limit <= air ? "The air is as hot as the conductor may become." : "In this weather the sun alone makes the conductor hotter than that."} There is no current that keeps it at {four(limit)} °C.</p>;
        const each = amps / bundle;
        const celsius = temperature(c, w, each);
        const mva = (a: number) => `${four((Math.sqrt(3) * kv * a) / 1000)} MVA`;
        const rows: [string, string][] = [
          ["Rating per conductor", amp(most)],
          ["Rating of the line", bundle > 1 ? `${amp(most * bundle)}, ${mva(most * bundle)}` : mva(most)],
          ["Loading now", `${four((100 * each) / most)} %`],
          ["Conductor temperature now", celsius === null ? "above 600 °C" : degrees(celsius)],
          ["Losses now", celsius === null ? "no balance" : `${four(3 * bundle * each ** 2 * resistance(c, celsius))} kW per km, three phases`],
        ];
        return (
          <>
            <Announce>{`Rating ${amp(most * bundle)} per phase, ${mva(most * bundle)}`}</Announce>
            <dl>
              {rows.map(([name, value]) => (
                <div key={name}>
                  <dt>{name}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
            {each > most && <p role="alert">The line is overloaded: in this weather the conductor becomes hotter than {four(limit)} °C.</p>}
            {celsius !== null && <Curve c={c} w={w} limit={limit} most={most} now={{ amps: each, celsius }} />}
            <p className="pv-key">The conductor settles at the temperature on the line. The large dot is the current now, the dashes lead to the rating.</p>
            <h3>The same line in other weather, in A per phase</h3>
            <div className="transmission-scroll" tabIndex={0} role="region" aria-label="Rating by wind and air temperature">
              <table>
                <thead>
                  <tr>
                    <th scope="col">Air</th>
                    {WINDS.map((v) => (
                      <th scope="col" key={v}>
                        {v === 0 ? "no wind" : `${v} m/s`}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {AIRS.map((t) => (
                    <tr key={t}>
                      <th scope="row">{minus(t)} °C</th>
                      {WINDS.map((v) => {
                        const a = rating(c, { ...w, air: t, wind: v }, limit);
                        return <td key={v}>{a === null ? "0" : Math.round(a * bundle)}</td>;
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <h3>By hand</h3>
            <Steps c={c} w={w} limit={limit} most={most} />
          </>
        );
      }}
    </Calculator>
  );
}
