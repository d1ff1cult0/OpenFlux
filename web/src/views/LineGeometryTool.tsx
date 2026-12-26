"use client";

import { useId } from "react";
import { Announce } from "@/components/Announce";
import { CopyCode } from "@/components/CopyCode";
import { CopyValues, useLinkedValues } from "@/components/ShareValues";
import { IEEE_13_NODE, lineParameters, misplaced, surgeImpedance, type LineGeometry, type Position } from "@/engine/lineGeometry";
import { short } from "@/engine/parameters";

const NAMES = ["Phase a", "Phase b", "Phase c", "Earth wire 1", "Earth wire 2"];
const WIRE_VALUES = { x: 0, h: 20 };

/** Typed values, as text: positions per conductor and the rest by name. */
interface Form {
  at: { x: string; h: string }[];
  values: Record<ValueName, string>;
}
type ValueName = "diameter" | "gmr" | "r" | "bundle" | "spacing" | "wireDiameter" | "wireGmr" | "wireR" | "hz" | "soil" | "kv" | "amps";

const GROUPS: [string, [ValueName, string, string][]][] = [
  [
    "Phase conductor",
    [
      ["diameter", "Diameter", "mm"],
      ["gmr", "GMR", "mm"],
      ["r", "AC resistance", "Ω/km"],
      ["amps", "Largest current", "A"],
      ["bundle", "Conductors per phase", ""],
      ["spacing", "Distance in the bundle", "mm"],
    ],
  ],
  [
    "Earth wire",
    [
      ["wireDiameter", "Diameter", "mm"],
      ["wireGmr", "GMR", "mm"],
      ["wireR", "AC resistance", "Ω/km"],
    ],
  ],
  [
    "Line",
    [
      ["kv", "Nominal voltage", "kV"],
      ["hz", "Frequency", "Hz"],
      ["soil", "Resistivity of the ground", "Ωm"],
    ],
  ],
];

const rounded = (x: number) => String(Number(x.toPrecision(5)));

function formOf(line: LineGeometry, kv: number, amps: number): Form {
  return {
    at: [...line.phases, ...line.earthWires].map(({ x, h }) => ({ x: rounded(x), h: rounded(h) })),
    values: {
      diameter: rounded(line.conductor.diameter),
      gmr: rounded(line.conductor.gmr),
      r: rounded(line.conductor.r),
      amps: String(amps),
      bundle: String(line.bundle),
      spacing: String(line.spacing),
      wireDiameter: rounded(line.earthConductor.diameter),
      wireGmr: rounded(line.earthConductor.gmr),
      wireR: rounded(line.earthConductor.r),
      kv: String(kv),
      hz: String(line.hz),
      soil: String(line.soil),
    },
  };
}

const COMMON = { bundle: 1, spacing: 400, earthConductor: { diameter: 16, gmr: 6.2, r: 0.24 }, hz: 50, soil: 100 };
const EXAMPLES: [string, Form][] = [
  [
    "110 kV, triangle",
    formOf({ ...COMMON, phases: [{ x: -3, h: 15 }, { x: 3.4, h: 15 }, { x: -2.6, h: 19 }], earthWires: [{ x: 0, h: 24 }], conductor: { diameter: 21.8, gmr: 8.8, r: 0.12 } }, 110, 645),
  ],
  [
    "380 kV, horizontal, bundles of three",
    formOf(
      { ...COMMON, bundle: 3, phases: [{ x: -10, h: 18 }, { x: 0, h: 18 }, { x: 10, h: 18 }], earthWires: [{ x: -7, h: 27 }, { x: 7, h: 27 }], conductor: { diameter: 26.4, gmr: 10.7, r: 0.078 } },
      380,
      2400,
    ),
  ],
  ["IEEE 13-node feeder, line 601", formOf(IEEE_13_NODE, 4.16, 730)],
];

/** The form as a link holds it: the positions as "x,h;x,h;…". */
const packed = ({ at, values }: Form): Record<string, string> => ({ at: at.map(({ x, h }) => `${x},${h}`).join(";"), ...values });

function unpacked({ at, ...values }: Record<string, string>): Form {
  const places = at.split(";").map((place) => {
    const [x, h = ""] = place.split(",");
    return { x, h };
  });
  // A link may hold anything; there are three phases and at most two earth wires.
  return { at: places.length >= 3 && places.length <= NAMES.length ? places : EXAMPLES[0][1].at, values: values as Form["values"] };
}

type Read = { line: LineGeometry; kv: number; amps: number } | { error: string };

function read({ at, values }: Form): Read {
  const v = {} as Record<ValueName, number>;
  for (const [group, fields] of GROUPS) {
    if (group === "Earth wire" && at.length === 3) {
      for (const [name] of fields) v[name] = 1;
      continue;
    }
    for (const [name, label] of fields) {
      v[name] = Number(values[name]);
      const free = name === "r" || name === "wireR";
      if (values[name].trim() === "" || !Number.isFinite(v[name]) || v[name] < 0 || (v[name] === 0 && !free)) return { error: `${group}: ${label} must be ${free ? "0 or more" : "a number above 0"}.` };
    }
  }
  if (!Number.isInteger(v.bundle) || v.bundle > 8) return { error: "Phase conductor: Conductors per phase must be a whole number from 1 to 8." };
  const places = at.map(({ x, h }) => ({ x: x.trim() === "" ? NaN : Number(x), h: h.trim() === "" ? NaN : Number(h) }));
  const missing = places.findIndex((p) => !Number.isFinite(p.x) || !Number.isFinite(p.h));
  if (missing >= 0) return { error: `${NAMES[missing]} needs a position and a height.` };
  const line: LineGeometry = {
    phases: places.slice(0, 3) as LineGeometry["phases"],
    earthWires: places.slice(3),
    conductor: { diameter: v.diameter, gmr: v.gmr, r: v.r },
    bundle: v.bundle,
    spacing: v.spacing,
    earthConductor: { diameter: v.wireDiameter, gmr: at.length === 3 ? 0.4 : v.wireGmr, r: v.wireR },
    hz: v.hz,
    soil: v.soil,
  };
  const error = misplaced(line);
  return error ? { error } : { line, kv: v.kv, amps: v.amps };
}

/** The conductors to scale above the ground, seen along the line. */
function Tower({ line }: { line: LineGeometry }) {
  const all: Position[] = [...line.phases, ...line.earthWires];
  const top = Math.max(...all.map((p) => p.h));
  const [left, right] = [Math.min(...all.map((p) => p.x)), Math.max(...all.map((p) => p.x))];
  const k = Math.min(210 / top, 300 / Math.max(right - left, 1));
  const at = (p: Position) => [200 + (p.x - (left + right) / 2) * k, 250 - p.h * k] as const;
  const [middle, highest] = at({ x: (left + right) / 2, h: top });
  return (
    <svg className="tower" viewBox="0 0 400 280" role="img" aria-label={`Position of ${all.length} conductors above the ground, to scale; the highest at ${short(top, 3)} m`}>
      <line x1="10" x2="390" y1="250" y2="250" />
      <text x="390" y="270" textAnchor="end">
        ground
      </text>
      {/* Only a hint of a mast: its form is not known. */}
      <g className="mast">
        <line x1={middle} x2={middle} y1="250" y2={highest} />
        {all.map((p, i) => {
          const [x, y] = at(p);
          return <line key={i} x1={middle} x2={x} y1={y} y2={y} />;
        })}
      </g>
      {all.map((p, i) => {
        const [x, y] = at(p);
        return (
          <g key={i} className={i < 3 ? "phase" : "wire"}>
            <circle cx={x} cy={y} r={i < 3 ? 6 : 4} />
            <text x={x + 9} y={y - 7}>
              {i < 3 ? "abc"[i] : "earth wire"}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

const python = (rows: [string, number][]) =>
  `pp.create_std_type(net, {\n${rows.map(([name, value]) => `    "${name}": ${short(value, 5)},`).join("\n")}\n    "type": "ol",\n}, name="my line", element="line")`;

function Matrix({ title, cells }: { title: string; cells: string[][] }) {
  return (
    <div className="transmission-scroll" tabIndex={0} role="region" aria-label={title}>
      <table>
        <caption>{title}</caption>
        <thead>
          <tr>
            <th scope="col">Phase</th>
            {["a", "b", "c"].map((p) => (
              <th key={p} scope="col">
                {p}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {cells.map((row, i) => (
            <tr key={i}>
              <th scope="row">{"abc"[i]}</th>
              {row.map((cell, j) => (
                <td key={j}>{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Results({ line, kv, amps }: Exclude<Read, { error: string }>) {
  const p = lineParameters(line);
  const surge = surgeImpedance(p.z1.im, p.c1, line.hz);
  const rows: [string, string, string][] = [
    ["Resistance, Ω/km", p.z1.re.toFixed(4), p.z0.re.toFixed(4)],
    ["Reactance, Ω/km", p.z1.im.toFixed(4), p.z0.im.toFixed(4)],
    ["Inductance, mH/km", ((p.z1.im / (2 * Math.PI * line.hz)) * 1000).toFixed(4), ((p.z0.im / (2 * Math.PI * line.hz)) * 1000).toFixed(4)],
    ["Capacitance, nF/km", p.c1.toFixed(3), p.c0.toFixed(3)],
    ["Susceptance, µS/km", (2 * Math.PI * line.hz * p.c1 * 1e-3).toFixed(4), (2 * Math.PI * line.hz * p.c0 * 1e-3).toFixed(4)],
  ];
  return (
    <>
      <Announce>{rows.slice(0, 3).map(([label, one]) => `${label}: ${one}`).join("; ")}</Announce>
      <Tower line={line} />
      <div className="transmission-scroll" tabIndex={0} role="region" aria-label="Values per kilometre">
        <table className="sequences">
          <thead>
            <tr>
              <th scope="col">Transposed line</th>
              <th scope="col">Positive sequence</th>
              <th scope="col">Zero sequence</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(([label, one, zero]) => (
              <tr key={label}>
                <th scope="row">{label}</th>
                <td>{one}</td>
                <td>{zero}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p>
        Surge impedance {short(surge, 4)} Ω, natural load {short(kv ** 2 / surge, 4)} MW at {short(kv, 4)} kV.
      </p>
      <p>
        By hand: GMD {short(p.gmd, 4)} m, GMR of a phase {short(p.gmrBundle * 1000, 4)} mm and radius {short(p.radiusBundle * 1000, 4)} mm. The short formulas below give {p.x1Short.toFixed(4)} Ω/km and{" "}
        {p.c1Short.toFixed(3)} nF/km.
      </p>
      <CopyCode label="the line type for pandapower">
        {python([
          ["r_ohm_per_km", p.z1.re],
          ["x_ohm_per_km", p.z1.im],
          ["c_nf_per_km", p.c1],
          ["r0_ohm_per_km", p.z0.re],
          ["x0_ohm_per_km", p.z0.im],
          ["c0_nf_per_km", p.c0],
          ["max_i_ka", amps / 1000],
        ])}
      </CopyCode>
      <details>
        <summary>Between the phases, without transposition</summary>
        <Matrix title="Series impedance, Ω/km" cells={p.z.map((row) => row.map((z) => `${z.re.toFixed(4)} + j${z.im.toFixed(4)}`))} />
        <Matrix title="Capacitance matrix, nF/km" cells={p.capacitance.map((row) => row.map((c) => c.toFixed(3).replace("-", "−")))} />
      </details>
    </>
  );
}

export function LineGeometryTool() {
  const id = useId();
  const [linked, set] = useLinkedValues("line", packed(EXAMPLES[0][1]));
  const form = unpacked(linked);
  const setForm = (next: Form) => set(packed(next));
  const result = read(form);
  const move = (i: number, key: "x" | "h", text: string) => setForm({ ...form, at: form.at.map((p, k) => (k === i ? { ...p, [key]: text } : p)) });
  const wires = form.at.length - 3;
  const setWires = (count: number) => {
    const extra = Array.from({ length: count }, (_, k) => form.at[3 + k] ?? { x: String(WIRE_VALUES.x + 2 * k), h: String(Math.max(...form.at.map((p) => Number(p.h) || 0), WIRE_VALUES.h) + 4) });
    setForm({ ...form, at: [...form.at.slice(0, 3), ...extra] });
  };
  return (
    <>
      <div className="ybus-actions line-examples">
        <span id={`${id}examples`}>Start from</span>
        {EXAMPLES.map(([name, example]) => (
          <button key={name} type="button" aria-describedby={`${id}examples`} onClick={() => setForm(example)}>
            {name}
          </button>
        ))}
      </div>
      <div className="calculator">
        <div className="calculator-in" role="group" aria-label="Line: values">
          <table className="positions">
            <thead>
              <tr>
                <th scope="col">Conductor</th>
                <th scope="col">Sideways, m</th>
                <th scope="col">Mean height, m</th>
              </tr>
            </thead>
            <tbody>
              {form.at.map((p, i) => (
                <tr key={i}>
                  <th scope="row">{NAMES[i]}</th>
                  <td>
                    <input type="number" step="any" value={p.x} aria-label={`${NAMES[i]}, sideways, m`} onChange={(e) => move(i, "x", e.target.value)} />
                  </td>
                  <td>
                    <input type="number" step="any" value={p.h} aria-label={`${NAMES[i]}, mean height, m`} onChange={(e) => move(i, "h", e.target.value)} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="calculator-choice">
            <span>Earth wires</span>
            <div className="segmented" role="group" aria-label="Earth wires">
              {[0, 1, 2].map((n) => (
                <button key={n} type="button" aria-pressed={wires === n} onClick={() => setWires(n)}>
                  {n || "None"}
                </button>
              ))}
            </div>
          </div>
          {GROUPS.map(([group, fields]) =>
            group === "Earth wire" && wires === 0 ? null : (
              <fieldset key={group}>
                <legend>{group}</legend>
                {fields.map(([name, label, unit]) =>
                  name === "spacing" && form.values.bundle === "1" ? null : (
                    <div key={name}>
                      <label htmlFor={`${id}${name}`}>{label}</label>
                      <input id={`${id}${name}`} type="number" step="any" value={form.values[name]} onChange={(e) => setForm({ ...form, values: { ...form.values, [name]: e.target.value } })} />
                      <span>{unit}</span>
                    </div>
                  ),
                )}
              </fieldset>
            ),
          )}
          <div className="calculator-link">
            <CopyValues name="line" values={linked} />
          </div>
        </div>
        <div className="calculator-out" role="group" aria-label="Line: results">
          {"error" in result ? <p role="alert">{result.error}</p> : <Results {...result} />}
        </div>
      </div>
    </>
  );
}
