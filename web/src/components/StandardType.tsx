"use client";

import { useId, useState } from "react";
import { isExample } from "@/engine/build";
import { short } from "@/engine/parameters";
import {
  branchFields,
  bundle,
  endsOf,
  fillBranch,
  hasFields,
  HZ,
  LICENCE_URL,
  LINE_VOLTAGES,
  lineOf,
  loadLosses,
  conductor,
  shortName,
  TRANSFORMER_VOLTAGES,
  transformerOf,
  typesFor,
  type Ends,
  type LineType,
  type TransformerType,
} from "@/engine/standardTypes";
import type { BranchDoc, NetworkDoc } from "@/engine/types";

const KINDS = [
  ["overhead", "Overhead lines"],
  ["cable", "Cables"],
] as const;

/** The first length to try: hundreds of metres in a street, and tens of kilometres between substations. */
const usualLength = (kv: number) => (kv < 1 ? 0.2 : kv < 50 ? 5 : 50);

export function StandardTypeSource() {
  return (
    <p className="standard-source">
      Source: standard types of <a href="https://www.pandapower.org">pandapower</a> (<a href={LICENCE_URL}>BSD 3-Clause</a>), for {HZ} Hz.
    </p>
  );
}

/** Fills in a branch from a standard line, cable or transformer. */
export function StandardType({ net, branch, edit }: { net: NetworkDoc; branch: BranchDoc; edit: (f: (b: BranchDoc) => void) => void }) {
  // It stays open after it has filled in the values.
  const [open] = useState(() => isExample(branch));
  const ends = endsOf(net, branch);
  const types = typesFor(ends);
  const kind = "lines" in types ? "line or cable" : "transformer";
  const none = "lines" in types ? !types.lines.length : !types.transformers.length;
  return (
    <details className="standard-type" open={open}>
      <summary>Fill in from a standard {kind}</summary>
      {none ? (
        <p>
          {"lines" in types
            ? `The list has lines for ${LINE_VOLTAGES} kV, and this one is at ${short(ends.from)} kV.`
            : `The list has transformers for ${TRANSFORMER_VOLTAGES} kV, and this one is between ${short(ends.from)} and ${short(ends.to)} kV.`}{" "}
          The voltage is the base voltage of the bus.
        </p>
      ) : (
        <Choice types={types} ends={ends} branch={branch} edit={edit} />
      )}
      <StandardTypeSource />
    </details>
  );
}

function Choice({ types, ends, branch, edit }: { types: ReturnType<typeof typesFor>; ends: Ends; branch: BranchDoc; edit: (f: (b: BranchDoc) => void) => void }) {
  const id = useId();
  const [name, setName] = useState("");
  const [length, setLength] = useState(String(usualLength(ends.from)));
  const [count, setCount] = useState("1");
  const isLine = "lines" in types;
  const km = Number(length);
  const n = Number(count);
  const wrong = isLine && !(length.trim() && Number.isFinite(km) && km > 0) ? "The length must be a number above 0." : !(Number.isInteger(n) && n > 0) ? "The number in parallel must be a whole number above 0." : null;
  const line = isLine ? types.lines.find((t) => t.name === name) : undefined;
  const transformer = isLine ? undefined : types.transformers.find((t) => t.name === name);
  const data = wrong ? null : line ? branchFields(lineOf(line, ends, km, n)) : transformer ? branchFields(transformerOf(transformer, ends, n)) : null;
  const done = !!data && hasFields(branch, data);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (data && !done) edit((b) => fillBranch(b, data));
      }}
    >
      <label htmlFor={`${id}type`}>Type</label>
      <select id={`${id}type`} value={name} onChange={(e) => setName(e.target.value)}>
        <option value="">Choose a type</option>
        {isLine
          ? KINDS.map(([kind, label]) => {
              const those = types.lines.filter((t) => t.kind === kind);
              return those.length ? (
                <optgroup key={kind} label={`${label}, ${those[0].kv} kV`}>
                  {those.map((t) => (
                    <option key={t.name} value={t.name}>
                      {shortName(t)}, {t.amps} A
                    </option>
                  ))}
                </optgroup>
              ) : null;
            })
          : types.transformers.map((t) => <option key={t.name}>{t.name}</option>)}
      </select>
      {isLine && (
        <>
          <label htmlFor={`${id}km`}>Length, km</label>
          <input id={`${id}km`} type="number" step="any" min={0} value={length} onChange={(e) => setLength(e.target.value)} />
        </>
      )}
      <label htmlFor={`${id}count`}>{isLine ? "Parallel circuits" : "In parallel"}</label>
      <input id={`${id}count`} type="number" min={1} value={count} onChange={(e) => setCount(e.target.value)} />
      <button disabled={!data}>Fill in</button>
      {wrong && <p role="alert">{wrong}</p>}
      <p role="status">{done && "Filled in. Undo takes it back."}</p>
      {data && (
        <div className="standard-working">
          {line && <LineWorking t={line} ends={ends} km={km} n={n} />}
          {transformer && <TransformerWorking t={transformer} ends={ends} n={n} />}
        </div>
      )}
    </form>
  );
}

const Pu = ({ children }: { children: string }) => <span className="mono">{children}</span>;

function LineWorking({ t, ends, km, n }: { t: LineType; ends: Ends; km: number; n: number }) {
  const line = lineOf(t, ends, km, n);
  const off = Math.max(Math.abs(line.long.x / line.x - 1), Math.abs(line.long.b / line.b - 1)) * 100;
  return (
    <>
      <p>
        {conductor(t)} <Pu>{`${short(t.r, 5)} + j${short(t.x, 5)} Ω/km`}</Pu> over {short(km)} km{n > 1 && `, divided by ${n} circuits,`} is <Pu>{`${short(line.rOhm, 4)} + j${short(line.xOhm, 4)} Ω`}</Pu>. Divided by the base impedance,{" "}
        <Pu>{`${short(ends.from)}² / ${short(ends.sbase)} = ${short(ends.from ** 2 / ends.sbase, 4)} Ω`}</Pu>, that is <Pu>{`r = ${short(line.r, 4)}`}</Pu> and <Pu>{`x = ${short(line.x, 4)}`}</Pu>.
      </p>
      <p>
        {short(t.c, 4)} nF/km gives <Pu>{`b = ${short(line.b, 4)}`}</Pu>, and {t.amps} A{n > 1 && " per circuit"} a rating of {short(line.rate, 4)} MVA.
      </p>
      {ends.from !== t.kv && <p>This type is for {t.kv} kV. The values are calculated with the {short(ends.from)} kV of the bus.</p>}
      {bundle(t) > 1 && (
        <p>
          pandapower takes the reactance for {bundle(t)} conductors per phase, and the resistance and current for one. A real line with {bundle(t)} has about 1/{bundle(t)} of this resistance and {bundle(t)} times the rating.
        </p>
      )}
      {off > 0.5 && <p>Over this length the simple π-model is up to {short(off, 2)} % off.</p>}
    </>
  );
}

function TransformerWorking({ t, ends, n }: { t: TransformerType; ends: Ends; n: number }) {
  const data = transformerOf(t, ends, n);
  const shift = Number(/\d+$/.exec(t.group)![0]) * 30;
  const rated = ends.from > ends.to ? ([t.hv, t.lv] as const) : ([t.lv, t.hv] as const);
  return (
    <>
      <p>
        A short-circuit voltage of {t.uk} % and load losses of {short(loadLosses(t), 4)} kW, moved from {short(t.sn)} to {short(ends.sbase)} MVA{n > 1 && ` and divided by ${n}`}, give <Pu>{`r = ${short(data.r, 4)}`}</Pu> and{" "}
        <Pu>{`x = ${short(data.x, 4)}`}</Pu>. The rating is {short(data.rate, 4)} MVA.
      </p>
      <p>
        The tap ratio is <Pu>{short(data.tap, 5)}</Pu>, with the tap changer in the middle{(rated[0] !== ends.from || rated[1] !== ends.to) && `: the rated voltages are ${rated[0]} and ${rated[1]} kV, and those of the buses ${short(ends.from)} and ${short(ends.to)} kV`}.
      </p>
      <p>
        Left out: the no-load losses of {short(t.p0 * n)} kW{shift > 0 && `, and the phase shift of ${shift}° (${t.group}), which only matters in a loop with another vector group`}.
      </p>
    </>
  );
}
