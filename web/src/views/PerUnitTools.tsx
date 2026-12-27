"use client";

import { Fragment, useEffect, useId, useRef, type ReactNode } from "react";
import { Announce } from "@/components/Announce";
import { CopyCode } from "@/components/CopyCode";
import { CopyValues, useLinkedValues } from "@/components/ShareValues";
import { StandardTypeSource } from "@/components/StandardType";
import { lineData, matpowerRow, short, transformerData } from "@/engine/parameters";
import { bundle, HZ, LINE_TYPES, loadLosses, shortName, TRANSFORMER_TYPES } from "@/engine/standardTypes";
import { changeBase, iBaseKA, zBase } from "@/learn/physics";

export interface Field {
  label: string;
  unit: string;
  start: number;
  /** What the value must be: above 0, 0 or more, a whole number above 0, or any number. */
  must?: "positive" | "zero" | "count" | "any" | "share";
  /** Heading above this field, for the fields from here on. */
  heading?: string;
}

type Values<F> = { [K in keyof F]: number };

/** One of a few options, as buttons, or as a list when there are more than four; the first is there at the start. */
export interface Choice {
  label: string;
  options: readonly (readonly [value: string, name: string])[];
}

const RULE = { positive: "must be a number above 0", zero: "must be 0 or more", count: "must be a whole number above 0", any: "must be a number", share: "must be above 0 and at most 1" };

function wrong({ must = "positive" }: Field, text: string): string | null {
  const x = Number(text);
  const ok = text.trim() !== "" && Number.isFinite(x) && (must === "any" || (must === "zero" ? x >= 0 : x > 0)) && (must !== "count" || Number.isInteger(x)) && (must !== "share" || x <= 1);
  return ok ? null : RULE[must];
}

/** Values to start from, in groups. */
export type Presets<F> = { label: string; options: { name: string; values: Partial<Values<F>>; note?: string }[] }[];

/** Inputs on the left and what follows from them on the right, updated as you type. A link can hold all of them. */
export function Calculator<F extends Record<string, Field>, C extends Record<string, Choice> = Record<never, Choice>>({
  name,
  fields,
  presets,
  choices,
  children,
}: {
  name: string;
  fields: F;
  presets?: Presets<F>;
  choices?: C;
  children: (values: Values<F>, chosen: { [K in keyof C]: string }) => ReactNode;
}) {
  const id = useId();
  const link = name.toLowerCase().replaceAll(" ", "-");
  const buttons = Object.entries(choices ?? {});
  const [linked, set] = useLinkedValues(link, Object.fromEntries([...Object.entries(fields).map(([k, f]) => [k, String(f.start)]), ...buttons.map(([k, c]) => [k, c.options[0][0]])]) as Record<string, string>);
  const texts = Object.fromEntries(Object.keys(fields).map((k) => [k, linked[k]]));
  // A link may hold anything.
  const picked = Object.fromEntries(buttons.map(([k, c]) => [k, c.options.some(([value]) => value === linked[k]) ? linked[k] : c.options[0][0]])) as { [K in keyof C]: string };
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // The page can have more than one calculator.
    if (window.location.hash.startsWith(`#${link}=`)) box.current?.scrollIntoView({ block: "nearest" });
  }, [link]);
  const errors = Object.entries(fields).flatMap(([k, f]) => {
    const e = wrong(f, texts[k]);
    return e ? [`${f.label} ${e}.`] : [];
  });
  // The type whose values are there, until one of them is changed.
  const options = presets?.flatMap((g) => g.options) ?? [];
  const chosen = options.findIndex((o) => Object.entries(o.values).every(([k, v]) => texts[k] === String(v)));
  return (
    <div className="calculator" ref={box}>
      <div className="calculator-in" role="group" aria-label={`${name}: values`}>
        {presets && (
          <div className="calculator-preset">
            <label htmlFor={`${id}preset`}>Standard type</label>
            <select
              id={`${id}preset`}
              value={chosen}
              onChange={(e) => {
                const type = options[Number(e.target.value)];
                if (type) set(Object.fromEntries(Object.entries(type.values).map(([k, v]) => [k, String(v)])));
              }}
            >
              <option value={-1}>Your own values</option>
              {presets.map((g) => (
                <optgroup key={g.label} label={g.label}>
                  {g.options.map((o) => (
                    <option key={o.name} value={options.indexOf(o)}>
                      {o.name}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
            {options[chosen]?.note && <p>{options[chosen].note}</p>}
            {chosen >= 0 && <StandardTypeSource />}
          </div>
        )}
        {Object.entries(fields).map(([k, f]) => (
          <Fragment key={k}>
            {f.heading && <h3>{f.heading}</h3>}
            <div>
              <label htmlFor={`${id}${k}`}>{f.label}</label>
              <input
                id={`${id}${k}`}
                type="number"
                step="any"
                value={texts[k]}
                aria-invalid={wrong(f, texts[k]) !== null}
                onChange={(e) => set({ [k]: e.target.value })}
              />
              <span>{f.unit}</span>
            </div>
          </Fragment>
        ))}
        {buttons.map(([k, c]) => (
          <ChoiceButtons key={k} {...c} value={picked[k]} onChange={(value) => set({ [k]: value })} />
        ))}
        <div className="calculator-link">
          <CopyValues name={link} values={{ ...texts, ...picked }} />
        </div>
      </div>
      <div className="calculator-out" role="group" aria-label={`${name}: results`}>
        {errors.length ? (
          <p role="alert">{errors[0]}</p>
        ) : (
          children(Object.fromEntries(Object.entries(texts).map(([k, t]) => [k, Number(t)])) as Values<F>, picked)
        )}
      </div>
    </div>
  );
}

/** A few options as buttons, among the inputs of a calculator. */
function ChoiceButtons({ label, options, value, onChange }: Choice & { value: string; onChange: (value: string) => void }) {
  const id = useId();
  // Too many for a row of buttons.
  if (options.length > 4)
    return (
      <div className="calculator-preset">
        <label htmlFor={id}>{label}</label>
        <select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
          {options.map(([option, name]) => (
            <option key={option} value={option}>
              {name}
            </option>
          ))}
        </select>
      </div>
    );
  return (
    <div className="calculator-choice">
      <span>{label}</span>
      <div className="segmented" role="group" aria-label={label}>
        {options.map(([option, name]) => (
          <button key={option} type="button" aria-pressed={value === option} onClick={() => onChange(option)}>
            {name}
          </button>
        ))}
      </div>
    </div>
  );
}

function Results({ rows }: { rows: [label: string, value: number | null, unit: string][] }) {
  const show = (value: number | null, unit: string) => (value === null ? "none" : `${short(value, 5)} ${unit}`);
  return (
    <>
      <Announce>{rows.slice(0, 3).map(([label, value, unit]) => `${label} ${show(value, unit)}`).join(", ")}</Announce>
      <dl>
        {rows.map(([label, value, unit]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{show(value, unit)}</dd>
          </div>
        ))}
      </dl>
    </>
  );
}

const LINE = {
  v: { label: "Nominal voltage", unit: "kV", start: 110 },
  km: { label: "Length", unit: "km", start: 60 },
  r: { label: "Resistance", unit: "Ω/km", start: 0.12, must: "zero" },
  x: { label: "Reactance", unit: "Ω/km", start: 0.39 },
  c: { label: "Capacitance", unit: "nF/km", start: 9, must: "zero" },
  amps: { label: "Largest current", unit: "A", start: 645 },
  circuits: { label: "Parallel circuits", unit: "", start: 1, must: "count" },
  hz: { label: "Frequency", unit: "Hz", start: 50 },
  sbase: { label: "Base power", unit: "MVA", start: 100 },
} satisfies Record<string, Field>;

const LINE_PRESETS: Presets<typeof LINE> = [...new Set(LINE_TYPES.map((t) => t.kv))].map((kv) => ({
  label: `${kv} kV`,
  options: LINE_TYPES.filter((t) => t.kv === kv).map((t) => ({
    name: `${t.kind === "cable" ? "Cable" : "Overhead line"} ${shortName(t)}`,
    values: { v: t.kv, r: t.r, x: t.x, c: t.c, amps: t.amps, hz: HZ },
    note: bundle(t) > 1 ? `The reactance is for ${bundle(t)} conductors per phase, and the resistance and current for one.` : undefined,
  })),
}));

export function LineCalculator() {
  return (
    <Calculator name="Line" fields={LINE} presets={LINE_PRESETS}>
      {(values) => {
        const line = lineData(values);
        const change = Math.max(Math.abs(line.long.x / line.x - 1), line.b > 0 ? Math.abs(line.long.b / line.b - 1) : 0);
        return (
          <>
            <Results
              rows={[
                ["Resistance r", line.r, "pu"],
                ["Reactance x", line.x, "pu"],
                ["Charging b, whole line", line.b, "pu"],
                ["Rating", line.rate, "MVA"],
                ["Impedance", line.rOhm, `+ j${short(line.xOhm, 5)} Ω`],
                ["Reactive power it produces", line.charging, "Mvar"],
                ["Natural load", line.naturalLoad, "MW"],
                ["Losses at the largest current", line.fullLoadLoss, "MW"],
              ]}
            />
            {change > 0.005 && (
              <p>
                Over this length the simple π-model is up to {short(change * 100, 2)} % off. Exact at the ends of the line: r = {short(line.long.r, 5)}, x = {short(line.long.x, 5)}, b ={" "}
                {short(line.long.b, 5)} pu.
              </p>
            )}
            <CopyCode label="the line for MATPOWER">{matpowerRow(line)}</CopyCode>
          </>
        );
      }}
    </Calculator>
  );
}

const TRANSFORMER = {
  sn: { label: "Rated power", unit: "MVA", start: 40 },
  vn1: { label: "Rated voltage, high side", unit: "kV", start: 115 },
  vn2: { label: "Rated voltage, low side", unit: "kV", start: 21 },
  uk: { label: "Short-circuit voltage", unit: "%", start: 16.2 },
  pk: { label: "Load losses", unit: "kW", start: 136, must: "zero" },
  p0: { label: "No-load losses", unit: "kW", start: 18, must: "zero" },
  i0: { label: "No-load current", unit: "%", start: 0.05, must: "zero" },
  tapPos: { label: "Tap steps from neutral", unit: "", start: 0, must: "any" },
  tapStep: { label: "Voltage per tap step", unit: "%", start: 1.25, must: "zero" },
  vb1: { label: "Base voltage, high side", unit: "kV", start: 110 },
  vb2: { label: "Base voltage, low side", unit: "kV", start: 20 },
  sbase: { label: "Base power", unit: "MVA", start: 100 },
} satisfies Record<string, Field>;

const TRANSFORMER_PRESETS: Presets<typeof TRANSFORMER> = [
  {
    label: "Two windings",
    options: TRANSFORMER_TYPES.map((t) => ({
      name: t.name,
      values: { sn: t.sn, vn1: t.hv, vn2: t.lv, uk: t.uk, pk: loadLosses(t), p0: t.p0, i0: t.i0, tapPos: 0, tapStep: t.step, vb1: t.hv, vb2: t.lv },
    })),
  },
];

export function TransformerCalculator() {
  return (
    <Calculator name="Transformer" fields={TRANSFORMER} presets={TRANSFORMER_PRESETS}>
      {(values) => {
        if (values.pk / 1000 / values.sn > values.uk / 100)
          return <p role="alert">These load losses need a short-circuit voltage of at least {short(values.pk / 10 / values.sn, 3)} %.</p>;
        const t = transformerData(values);
        if (!(t.tap > 0)) return <p role="alert">This tap position leaves no voltage.</p>;
        return (
          <>
            <Results
              rows={[
                ["Resistance r", t.r, "pu"],
                ["Reactance x", t.x, "pu"],
                ["Tap ratio, high side", t.tap, ""],
                ["Rating", t.rate, "MVA"],
                ["Core as a shunt, Gs", t.gs, "MW"],
                ["Core as a shunt, Bs", t.bs, "Mvar"],
                ["Impedance, high side", t.z1Ohm, "Ω"],
                ["Impedance, low side", t.z2Ohm, "Ω"],
              ]}
            />
            <CopyCode label="the transformer for MATPOWER">{matpowerRow(t)}</CopyCode>
          </>
        );
      }}
    </Calculator>
  );
}

const BASE = {
  z: { label: "Impedance", unit: "pu", start: 0.1, must: "any" },
  s1: { label: "On base power", unit: "MVA", start: 50 },
  v1: { label: "and base voltage", unit: "kV", start: 150 },
  s2: { label: "To base power", unit: "MVA", start: 100 },
  v2: { label: "and base voltage", unit: "kV", start: 150 },
} satisfies Record<string, Field>;

export function BaseCalculator() {
  return (
    <Calculator name="Change of base" fields={BASE}>
      {({ z, s1, v1, s2, v2 }) => (
        <Results
          rows={[
            ["On the new base", changeBase(z, s1, v1, s2, v2), "pu"],
            ["In ohm", z * zBase(v1, s1), "Ω"],
            ["Old base impedance", zBase(v1, s1), "Ω"],
            ["New base impedance", zBase(v2, s2), "Ω"],
            ["Old base current", iBaseKA(v1, s1) * 1000, "A"],
            ["New base current", iBaseKA(v2, s2) * 1000, "A"],
          ]}
        />
      )}
    </Calculator>
  );
}
