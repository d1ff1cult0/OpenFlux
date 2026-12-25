"use client";

import { useEffect, useEffectEvent, useId, useState, type ReactNode } from "react";
import { fault, faultNetwork, FAULTS, parseFaultLines, parseMachines, parseTransformers, sequenceNetworks, type FaultKind, type FaultNetwork, type FaultResult, type Matrices, type Phases } from "@/engine/faults";
import { toNumber } from "@/engine/table";
import { polar, rectangular as full } from "@/engine/ybus";
import { abs, c, iBaseKA, type C } from "@/learn/physics";

const FIELDS = ["machines", "transformers", "lines", "bus", "kind", "rf", "xf", "before", "mva", "kv"] as const;
type Input = Record<(typeof FIELDS)[number], string>;

const START: Input = {
  machines: "1  0.15  0.15  0.05\n5  0.20  0.20  0.08  0.02",
  transformers: "1  2  0.10  Dyn11\n5  4  0.12  Dyn11",
  lines: "2  3  0.10  0.30\n3  4  0.12  0.36\n2  4  0.20  0.60",
  bus: "3",
  kind: "slg",
  rf: "0",
  xf: "0",
  before: "1",
  mva: "100",
  kv: "110",
};
/** A grid with a transformer and a feeder: the substation of a distribution network. */
const FEEDER: Input = { ...START, machines: "1  0.05  0.05  0.08", transformers: "1  2  0.40  YNd1\n2  3  2.5  Dyn11", lines: "", bus: "3", kv: "0.4" };

const HASH = "#fault=";
const small = (x: C) => abs(x) < 1e-9;
const show = (x: C) => (small(x) ? "0" : polar(x));
const size = (x: C, digits = 4) => (small(x) ? "0" : abs(x).toFixed(digits));
/** Without a real part of 0, which most exercises have. */
const rectangular = (x: C) => (small(x) ? "0" : Math.abs(x.re) < 1e-9 ? full(x).replace(/^0\.0000 (\+ )?/, "").replace("− j", "−j") : full(x));
const NAMES = ["a", "b", "c"];

interface Solved {
  net: FaultNetwork;
  bus: number;
  kind: FaultKind;
  results: Record<FaultKind, FaultResult>;
  matrices: Matrices;
  zf: C;
  before: number;
  /** Current in kA for 1 pu at the faulted bus. */
  kA: number;
  mva: number;
}

function positive(text: string, what: string, zero = false): number {
  const x = toNumber(text);
  if (Number.isNaN(x) || x < 0 || (!zero && x === 0)) throw new Error(`${what} must be a number ${zero ? "that is not negative" : "above 0"}.`);
  return x;
}

function solve(t: Input): Solved | { error: string } {
  try {
    const net = faultNetwork(parseMachines(t.machines), [...parseTransformers(t.transformers), ...parseFaultLines(t.lines)]);
    // Another network may not have the bus that was chosen.
    const bus = net.buses.includes(Number(t.bus)) ? Number(t.bus) : net.buses[0];
    const zf = c(positive(t.rf, "The fault resistance", true), positive(t.xf, "The fault reactance", true));
    const [before, mva, kv] = [positive(t.before, "The voltage before the fault"), positive(t.mva, "The base power"), positive(t.kv, "The base voltage")];
    const results = Object.fromEntries(FAULTS.map(({ kind }) => [kind, fault(net, bus, kind, zf, before)])) as Record<FaultKind, FaultResult>;
    const kind = FAULTS.find((f) => f.kind === t.kind)?.kind ?? "slg";
    return { net, bus, kind, results, matrices: sequenceNetworks(net), zf, before, kA: iBaseKA(kv, mva), mva };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

function I({ n, of = "I" }: { n: string; of?: string }) {
  return (
    <span className="quantity">
      <i>{of}</i>
      <sub>{n}</sub>
    </span>
  );
}

function Table({ label, head, children }: { label: string; head: ReactNode[]; children: ReactNode }) {
  return (
    <div className="ybus-scroll" tabIndex={0} role="region" aria-label={label}>
      <table>
        <thead>
          <tr>
            {head.map((h, i) => (
              <th key={i} scope="col">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

const Cells = ({ of }: { of: Phases }) => of.map((x, i) => <td key={i}>{show(x)}</td>);

/** The formula of a fault, with its numbers. */
function Steps({ kind, r, zf, before }: { kind: FaultKind; r: FaultResult; zf: C; before: number }) {
  const has = !small(zf);
  const z = (x: C) => `(${rectangular(x)})`;
  const f = has ? ` + ${kind === "slg" || kind === "dlg" ? "3" : ""}${z(zf)}` : "";
  const Zf = has ? (
    <>
      {" "}
      + {kind === "slg" || kind === "dlg" ? "3" : ""}
      <I of="Z" n="f" />
    </>
  ) : null;
  const { pos, neg, zero } = r.sequence;
  const open = !r.z0 && (kind === "slg" || kind === "dlg");
  return (
    <ol className="fault-steps">
      <li>
        The impedances of the sequence networks, seen from the faulted bus: <I of="Z" n="1" /> = {rectangular(r.z1)}, <I of="Z" n="2" /> = {rectangular(r.z2)} and <I of="Z" n="0" /> ={" "}
        {r.z0 ? rectangular(r.z0) : "infinite, because no neutral on this side of the transformers is grounded"}.
      </li>
      <li>
        {kind === "3ph" && (
          <>
            A balanced fault has a positive sequence only: <I n="1" /> = <I of="V" n="f" /> / (<I of="Z" n="1" />
            {Zf}) = {before} / ({rectangular(r.z1)}
            {f}) = {show(pos)}
          </>
        )}
        {kind === "slg" &&
          (open ? (
            <>The three networks are in series. The zero sequence has no path, so there is no fault current. The other phases rise to the line voltage.</>
          ) : (
            <>
              The three networks are in series: <I n="1" /> = <I n="2" /> = <I n="0" /> = <I of="V" n="f" /> / (<I of="Z" n="1" /> + <I of="Z" n="2" /> + <I of="Z" n="0" />
              {Zf}) = {before} / [{z(r.z1)} + {z(r.z2)} + {z(r.z0!)}
              {f}] = {show(pos)}
            </>
          ))}
        {kind === "ll" && (
          <>
            The positive and negative networks are in parallel, without the zero sequence: <I n="1" /> = −<I n="2" /> = <I of="V" n="f" /> / (<I of="Z" n="1" /> + <I of="Z" n="2" />
            {Zf}) = {before} / [{z(r.z1)} + {z(r.z2)}
            {f}] = {show(pos)}
          </>
        )}
        {kind === "dlg" &&
          (open ? (
            <>
              The zero sequence has no path, so this is the same as a fault between two phases: <I n="1" /> = −<I n="2" /> = {show(pos)}
            </>
          ) : (
            <>
              The three networks are in parallel: <I n="1" /> = <I of="V" n="f" /> / (<I of="Z" n="1" /> + <I of="Z" n="2" /> ∥ (<I of="Z" n="0" />
              {Zf})) = {show(pos)}. It returns through the other two: <I n="2" /> = {show(neg)} and <I n="0" /> = {show(zero)}
            </>
          ))}
        .
      </li>
      <li>
        Back to phases, with <i>a</i> = 1 ∠ 120°: <I n="a" /> = <I n="0" /> + <I n="1" /> + <I n="2" /> = {show(r.current[0])}, <I n="b" /> = <I n="0" /> + <i>a</i>² <I n="1" /> + <i>a</i>{" "}
        <I n="2" /> = {show(r.current[1])} and <I n="c" /> = <I n="0" /> + <i>a</i> <I n="1" /> + <i>a</i>² <I n="2" /> = {show(r.current[2])}.
      </li>
    </ol>
  );
}

export function FaultTool() {
  const id = useId();
  const [text, setText] = useState(START);
  const [note, setNote] = useState("");
  const set = (part: Partial<Input>) => (setText({ ...text, ...part }), setNote(""));

  const read = useEffectEvent(() => {
    if (!window.location.hash.startsWith(HASH)) return;
    const values = new URLSearchParams(window.location.hash.slice(HASH.length));
    setText(Object.fromEntries(FIELDS.map((f) => [f, values.get(f) ?? START[f]])) as Input);
  });
  useEffect(() => {
    const changed = () => read();
    // After the first paint, which the server made without the address.
    const first = setTimeout(changed);
    window.addEventListener("hashchange", changed);
    return () => {
      clearTimeout(first);
      window.removeEventListener("hashchange", changed);
    };
  }, []);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}${window.location.pathname}${HASH}${new URLSearchParams(text)}`);
      setNote("Link copied");
    } catch {
      setNote("Your browser blocks copying");
    }
  };

  const s = solve(text);
  const area = (field: "machines" | "transformers" | "lines", label: string, rows: number, help: ReactNode) => (
    <div>
      <label htmlFor={`${id}${field}`}>{label}</label>
      <p id={`${id}${field}help`}>{help}</p>
      <textarea id={`${id}${field}`} className="mono" rows={rows} spellCheck={false} value={text[field]} onChange={(e) => set({ [field]: e.target.value })} aria-describedby={`${id}${field}help`} />
    </div>
  );
  const number = (field: "rf" | "xf" | "before" | "mva" | "kv", label: ReactNode, unit: string) => (
    <label>
      {label}
      <span>
        <input type="text" inputMode="decimal" value={text[field]} onChange={(e) => set({ [field]: e.target.value })} /> {unit}
      </span>
    </label>
  );

  const r = "error" in s ? null : s.results[s.kind];
  return (
    <div className="ybus steps faults">
      <div className="ybus-in">
        {area("machines", "Generators and grids", 4, "Bus, X1, X2 and X0, then the reactance Xn from neutral to ground if there is one. Write - for X0 if the neutral is not grounded.")}
        {area("transformers", "Transformers", 4, "From bus, to bus, X and the vector group, such as Dyn11, YNd1 or YNyn0. N is a grounded star.")}
        {area("lines", "Lines", 4, "From bus, to bus, X1 and X0. With resistances: from, to, R1, X1, R0, X0.")}
        <div>
          <div className="fault-numbers">
            {number("rf", "Fault resistance", "pu")}
            {number("xf", "Fault reactance", "pu")}
            {number("before", "Voltage before the fault", "pu")}
            {number("mva", "Base power", "MVA")}
            {number("kv", "Base voltage of the faulted bus", "kV")}
          </div>
          <div className="ybus-actions">
            <button type="button" onClick={() => set(START)}>
              5-bus example
            </button>
            <button type="button" onClick={() => set(FEEDER)}>
              Grid to 0.4 kV
            </button>
          </div>
        </div>
      </div>

      {"error" in s || !r ? (
        <p className="notice bad" role="alert">
          {"error" in s && s.error}
        </p>
      ) : (
        <>
          <div className="ybus-head">
            <h2>Fault at bus</h2>
            <select aria-label="Faulted bus" value={s.bus} onChange={(e) => set({ bus: e.target.value })}>
              {s.net.buses.map((b) => (
                <option key={b}>{b}</option>
              ))}
            </select>
            <div className="segmented" role="group" aria-label="Kind of fault">
              {FAULTS.map((f) => (
                <button key={f.kind} type="button" aria-pressed={f.kind === s.kind} onClick={() => set({ kind: f.kind })}>
                  {f.label}
                </button>
              ))}
            </div>
            <span className="copy-link">
              <button type="button" onClick={() => void copy()} title="A link to this page with these values in it. They are not sent to this website; whoever has the link can open it.">
                Copy link
              </button>
              <span role="status">{note}</span>
            </span>
          </div>

          <section>
            <h3>Fault current</h3>
            <Table label="Fault currents" head={["Fault", ...NAMES.map((n) => <span key={n}>Phase {n}, pu</span>), "Ground, pu", "Largest, kA"]}>
              {FAULTS.map((f) => {
                const x = s.results[f.kind];
                return (
                  <tr key={f.kind} className={f.kind === s.kind ? "chosen" : undefined}>
                    <th scope="row">{f.label}</th>
                    {x.current.map((i, k) => (
                      <td key={k}>{size(i)}</td>
                    ))}
                    <td>{size(x.ground)}</td>
                    <td>{(Math.max(...x.current.map(abs)) * s.kA).toFixed(3)}</td>
                  </tr>
                );
              })}
            </Table>
            <p className="fault-power">
              Short-circuit power of bus {s.bus}, three phases at nominal voltage: {(abs(s.results["3ph"].current[0]) * s.mva).toFixed(1)} MVA. Phase a is the one to ground in a fault of one phase; b and c in a fault of two.
            </p>
          </section>

          <section className="steps-detail">
            <h3>How this comes about</h3>
            <Steps kind={s.kind} r={r} zf={s.zf} before={s.before} />
          </section>

          <section>
            <h3>Voltages during the fault</h3>
            <Table label="Voltages during the fault" head={["Bus", "Phase a, pu", "Phase b, pu", "Phase c, pu"]}>
              {r.voltages.map(({ bus, v }) => (
                <tr key={bus} className={bus === s.bus ? "chosen" : undefined}>
                  <th scope="row">{bus}</th>
                  <Cells of={v} />
                </tr>
              ))}
            </Table>
          </section>

          <section>
            <h3>Where the current comes from</h3>
            <Table label="Currents during the fault" head={["From and to", "Phase a, pu", "Phase b, pu", "Phase c, pu"]}>
              {r.machines.map((m, i) => (
                <tr key={`m${i}`}>
                  <th scope="row">source at {m.bus}</th>
                  <Cells of={m.i} />
                </tr>
              ))}
              {r.branches.flatMap((b, i) =>
                (b.group ? [0, 1] : [0]).map((side) => (
                  <tr key={`${i}${side}`}>
                    <th scope="row">
                      {b.from}–{b.to}
                      {b.group && `, at ${side ? b.to : b.from}`}
                    </th>
                    <Cells of={b.at[side]} />
                  </tr>
                )),
              )}
            </Table>
          </section>

          <details>
            <summary>Impedance matrices of the sequence networks</summary>
            {(["z1", "z2", "z0"] as const).map((k) => (
              <section key={k}>
                <h3>
                  <I of="Z" n={k[1]} />, {{ z1: "positive", z2: "negative", z0: "zero" }[k]} sequence
                </h3>
                <Table label={`Impedance matrix, ${{ z1: "positive", z2: "negative", z0: "zero" }[k]} sequence`} head={["Bus", ...s.net.buses]}>
                  {s.matrices[k].map((row, i) => (
                    <tr key={i}>
                      <th scope="row">{s.net.buses[i]}</th>
                      {row.map((v, j) => (
                        <td key={j}>{v ? rectangular(v) : i === j ? "∞" : "none"}</td>
                      ))}
                    </tr>
                  ))}
                </Table>
              </section>
            ))}
          </details>
        </>
      )}
    </div>
  );
}
