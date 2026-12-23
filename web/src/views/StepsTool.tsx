"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useState } from "react";
import { CopyCode } from "@/components/CopyCode";
import { LineOptions } from "@/components/LineOptions";
import { readNetworkFile } from "@/engine/client";
import { packNetwork, SHARED, unpackNetwork } from "@/engine/sharedNetwork";
import { toNumber } from "@/engine/table";
import { flows, gaussSeidel, injections, latex, networkOf, newton, parseBuses, problem, suspicious, textOf, type BusSpec, type GaussStep, type Newton, type Problem, type Quantity, type Status } from "@/engine/steps";
import type { NetworkDoc } from "@/engine/types";
import { parseLines, parseShunts, rectangular, type Line, type LineForm, type Shunt } from "@/engine/ybus";
import { abs, argDeg, type C } from "@/learn/physics";

interface Input {
  buses: string;
  lines: string;
  shunts: string;
  form?: LineForm;
}
/** The exercise of the 3-bus guide. */
const START: Input = { buses: "1  slack  1.04\n2  PV  0.8  1.02\n3  PQ  -1.5  -0.6", lines: "1  2  0.02  0.08\n1  3  0.02  0.10\n2  3  0.01  0.05", shunts: "" };
const EMPTY: Input = { buses: "1  slack  1\n2  PQ  -0.5  -0.2", lines: "1  2  0.02  0.1", shunts: "" };

const number = (x: number, digits = 4) => (Number(x.toFixed(digits)) === 0 ? 0 : x).toFixed(digits).replace("-", "−");
const small = (x: number) => (x === 0 ? "0" : Math.abs(x) >= 0.001 ? number(x, 5) : x.toExponential(1).replace(/-/g, "−"));

function read(text: Input): { p: Problem; lines: Line[]; shunts: Shunt[]; buses: BusSpec[] } | { error: string } {
  try {
    const [buses, lines, shunts] = [parseBuses(text.buses), parseLines(text.lines, text.form), parseShunts(text.shunts)];
    return { p: problem(lines, shunts, buses), lines, shunts, buses };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

/** δ2, V3, P2 or Q3, and with a Δ in front of it. */
function Name({ q, change = false, relative = false }: { q: Quantity; change?: boolean; relative?: boolean }) {
  const letter = { angle: "δ", size: "V", P: "P", Q: "Q" }[q.of];
  return (
    <span className="quantity">
      {change && "Δ"}
      <i>{letter}</i>
      <sub>{q.bus}</sub>
      {change && relative && q.of === "size" && (
        <>
          /<i>V</i>
          <sub>{q.bus}</sub>
        </>
      )}
    </span>
  );
}

/** The voltages after every iteration; a click on a row shows how it came about. */
function Iterations({ buses, steps, chosen, choose, word }: { buses: BusSpec[]; steps: { v: C[]; worst: number }[]; chosen: number; choose: (k: number) => void; word: string }) {
  // Hundreds of sweeps: the first ones and the last tell the story.
  const [all, setAll] = useState(false);
  const shown = steps.map((_, k) => k).filter((k) => all || steps.length <= 14 || k <= 9 || k >= steps.length - 2 || k === chosen);
  const unknown = buses.map((b, i) => ({ b, i })).filter(({ b }) => b.kind !== "slack");
  return (
    <>
      <div className="ybus-scroll" tabIndex={0} role="region" aria-label="Iterations">
        <table>
          <thead>
            <tr>
              <th scope="col">{word}</th>
              {unknown.map(({ b }) => (
                <th key={b.id} scope="col">
                  <Name q={{ of: "angle", bus: b.id }} />, °
                </th>
              ))}
              {unknown
                .filter(({ b }) => b.kind === "pq")
                .map(({ b }) => (
                  <th key={b.id} scope="col">
                    <Name q={{ of: "size", bus: b.id }} />, pu
                  </th>
                ))}
              <th scope="col">Largest mismatch, pu</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((k, row) => (
              <tr key={k} className={k === chosen ? "chosen" : row > 0 && shown[row - 1] !== k - 1 ? "gap" : undefined}>
                <th scope="row">
                  <button type="button" aria-pressed={k === chosen} aria-label={k === 0 ? "Start" : `${word} ${k}`} onClick={() => choose(k)}>
                    {k === 0 ? "start" : k}
                  </button>
                </th>
                {unknown.map(({ b, i }) => (
                  <td key={b.id}>{number(argDeg(steps[k].v[i]))}</td>
                ))}
                {unknown
                  .filter(({ b }) => b.kind === "pq")
                  .map(({ b, i }) => (
                    <td key={b.id}>{number(abs(steps[k].v[i]), 5)}</td>
                  ))}
                <td>{small(steps[k].worst)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {(all || shown.length < steps.length) && (
        <button type="button" onClick={() => setAll(!all)}>
          {all ? "Show fewer" : `Show all ${steps.length - 1}`}
        </button>
      )}
    </>
  );
}

function NewtonDetail({ result, k, buses, relative }: { result: Newton; k: number; buses: BusSpec[]; relative: boolean }) {
  const { unknowns, equations, steps } = result;
  const step = steps[k];
  const at = (id: number) => buses.findIndex((b) => b.id === id);
  const value = (q: Quantity) => (q.of === "P" ? step.s[at(q.bus)].re : step.s[at(q.bus)].im);
  const known = (q: Quantity) => (q.of === "P" ? buses[at(q.bus)].p : buses[at(q.bus)].q);
  const next = steps[k + 1];
  return (
    <>
      <h3>1. Mismatch: known minus calculated</h3>
      <div className="ybus-scroll steps-table" tabIndex={0} role="region" aria-label="Mismatch">
        <table>
          <thead>
            <tr>
              <th scope="col">Power</th>
              <th scope="col">Known</th>
              <th scope="col">Calculated</th>
              <th scope="col">Mismatch</th>
            </tr>
          </thead>
          <tbody>
            {equations.map((q, i) => (
              <tr key={`${q.of}${q.bus}`}>
                <th scope="row">
                  <Name q={q} />
                </th>
                <td>{number(known(q))}</td>
                <td>{number(value(q))}</td>
                <td>{small(step.mismatch[i])}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!step.jacobian ? (
        <p>{result.status === "converged" ? "Every mismatch is below 0.00000001 pu, so this is the answer." : "The iteration was stopped here."}</p>
      ) : (
        <>
          <h3>2. Jacobian: how every power changes with every unknown</h3>
          <div className="ybus-scroll steps-table" tabIndex={0} role="region" aria-label="Jacobian">
            <table>
              <thead>
                <tr>
                  <th scope="col">
                    <span className="sr-only">Equation</span>
                  </th>
                  {unknowns.map((u) => (
                    <th key={`${u.of}${u.bus}`} scope="col">
                      <Name q={u} change relative={relative} />
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {step.jacobian.map((row, i) => (
                  <tr key={i}>
                    <th scope="row">
                      <Name q={equations[i]} change />
                    </th>
                    {row.map((x, j) => (
                      <td key={j}>{number(x)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!step.correction ? (
            <p>This matrix has no inverse, so there is no next step.</p>
          ) : (
            <>
              <h3>3. Solve for the corrections, and add them</h3>
              <div className="ybus-scroll steps-table" tabIndex={0} role="region" aria-label="Corrections">
                <table>
                  <thead>
                    <tr>
                      <th scope="col">Unknown</th>
                      <th scope="col">Now</th>
                      <th scope="col">Correction</th>
                      <th scope="col">New</th>
                    </tr>
                  </thead>
                  <tbody>
                    {unknowns.map((u, i) => {
                      const [now, then] = [step.v[at(u.bus)], next.v[at(u.bus)]];
                      const angle = u.of === "angle";
                      return (
                        <tr key={`${u.of}${u.bus}`}>
                          <th scope="row">
                            <Name q={u} />
                          </th>
                          <td>{angle ? `${number(argDeg(now))}°` : number(abs(now), 5)}</td>
                          <td>{angle ? `${number(step.correction![i], 5)} rad = ${number((step.correction![i] * 180) / Math.PI)}°` : relative ? `${number(step.correction![i], 5)} × ${number(abs(now), 5)}` : number(step.correction![i], 5)}</td>
                          <td>{angle ? `${number(argDeg(then))}°` : number(abs(then), 5)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <CopyCode label="this iteration in LaTeX">{latex(result, k, relative)}</CopyCode>
            </>
          )}
        </>
      )}
    </>
  );
}

function GaussDetail({ step, buses, acceleration }: { step: GaussStep; buses: BusSpec[]; acceleration: number }) {
  if (!step.updates.length) return <p>The start: known voltages at the slack and PV buses, 1 pu at the others, and every angle 0. Choose a sweep to see its steps.</p>;
  const kind = (id: number) => buses.find((b) => b.id === id)!.kind;
  return (
    <div className="ybus-scroll steps-table" tabIndex={0} role="region" aria-label="Steps of this sweep">
      <table>
        <thead>
          <tr>
            <th scope="col">Bus</th>
            <th scope="col">Q used</th>
            <th scope="col">Voltage by the formula</th>
            <th scope="col">{acceleration === 1 ? "Kept" : `Kept, with α = ${acceleration}`}</th>
          </tr>
        </thead>
        <tbody>
          {step.updates.map((u) => (
            <tr key={u.bus}>
              <th scope="row">
                {u.bus} ({kind(u.bus).toUpperCase()})
              </th>
              <td>{number(u.q)}</td>
              <td>{rectangular(u.formula, 5)}</td>
              <td>
                {number(abs(u.v), 5)} ∠ {number(argDeg(u.v))}°
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Answer({ p, lines, v }: { p: Problem; lines: Line[]; v: C[] }) {
  const s = injections(p.y, v);
  const all = flows(lines, p.buses, v);
  return (
    <>
      <div className="ybus-scroll steps-table" tabIndex={0} role="region" aria-label="Buses">
        <table>
          <thead>
            <tr>
              {["Bus", "Voltage, pu", "Angle", "P in, pu", "Q in, pu"].map((h) => (
                <th key={h} scope="col">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {p.buses.map((b, i) => (
              <tr key={b.id}>
                <th scope="row">{b.id}</th>
                <td>{number(abs(v[i]), 5)}</td>
                <td>{number(argDeg(v[i]))}°</td>
                <td>{number(s[i].re)}</td>
                <td>{number(s[i].im)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="ybus-scroll steps-table" tabIndex={0} role="region" aria-label="Flows">
        <table>
          <thead>
            <tr>
              {["Line", "In at the first bus, pu", "In at the second bus, pu", "Losses, pu"].map((h) => (
                <th key={h} scope="col">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {all.map((f, k) => (
              <tr key={k}>
                <th scope="row">{f.name}</th>
                <td>{rectangular(f.from)}</td>
                <td>{rectangular(f.to)}</td>
                <td>{number(f.from.re + f.to.re)}</td>
              </tr>
            ))}
            <tr>
              <th scope="row">Together</th>
              <td />
              <td />
              <td>{number(all.reduce((sum, f) => sum + f.from.re + f.to.re, 0))}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </>
  );
}

const ENDS: Record<Status, string> = {
  converged: "",
  "not converged": "This does not converge. Either the load is more than these lines can carry, or a value is wrong: check the signs (a load is negative) and the base.",
  singular: "The Jacobian has no inverse here, so Newton-Raphson stops.",
};

export function StepsTool() {
  const id = useId();
  const router = useRouter();
  const [text, setText] = useState(START);
  const [method, setMethod] = useState<"newton" | "gauss">("newton");
  const [relative, setRelative] = useState(false);
  const [alpha, setAlpha] = useState("1");
  const [chosen, setChosen] = useState(0);
  const [note, setNote] = useState("");

  const open = (value: Input) => {
    setText(value);
    setChosen(0);
    setNote("");
  };
  // The workbench hands over its network after "#".
  useEffect(() => {
    if (!window.location.hash.startsWith(SHARED)) return;
    unpackNetwork(window.location.hash)
      .then((json) => readNetworkFile(new File([json!], "network.json")))
      .then(({ network }) => open(textOf(network)))
      .catch(() => setNote("The network in this link cannot be read."));
  }, []);
  const example = async (caseId: string) => {
    try {
      const r = await fetch(`/cases/${caseId}.json`);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      open(textOf((await r.json()) as NetworkDoc));
    } catch (e) {
      setNote(`The example could not be loaded: ${(e as Error).message}`);
    }
  };

  const input = read(text);
  const acceleration = toNumber(alpha);
  const accelerated = acceleration > 0 && acceleration < 2;
  const nr = "p" in input && method === "newton" ? newton(input.p, relative) : null;
  const gs = "p" in input && method === "gauss" ? gaussSeidel(input.p, accelerated ? acceleration : 1) : null;
  const steps = nr ? nr.steps.map((s) => ({ v: s.v, worst: Math.max(...s.mismatch.map(Math.abs)) })) : gs ? gs.steps.map((s) => ({ v: s.v, worst: s.mismatch })) : [];
  const status = nr?.status ?? gs?.status;
  const k = Math.min(chosen, steps.length - 1);

  const low = "p" in input && steps.length ? suspicious(input.buses, steps[steps.length - 1].v) : undefined;

  const solve = async () => {
    if (!("p" in input)) return;
    const packed = await packNetwork(networkOf(input.lines, input.shunts, input.buses)).catch(() => null);
    if (packed) router.push(`/engineer/grid#${packed}`);
    else setNote("This browser cannot make the link to the workbench.");
  };

  const area = (key: "buses" | "lines" | "shunts", label: string, rows: number, help: React.ReactNode, more?: React.ReactNode) => (
    <div>
      <label htmlFor={`${id}${key}`}>{label}</label>
      <p id={`${id}${key}help`}>{help}</p>
      <textarea
        id={`${id}${key}`}
        className="mono"
        rows={rows}
        spellCheck={false}
        value={text[key]}
        onChange={(e) => {
          setText({ ...text, [key]: e.target.value });
          setChosen(0);
        }}
        aria-describedby={`${id}${key}help`}
        aria-invalid={"error" in input}
      />
      {more}
    </div>
  );

  return (
    <div className="ybus steps">
      <div className="ybus-in">
        {area(
          "buses",
          "Buses, in per unit",
          6,
          <>
            One per row: <code>1 slack V</code>, <code>2 PV P V</code> or <code>3 PQ P Q</code>. P and Q are generation minus load, so a load alone is negative.
          </>,
        )}
        {area("lines", "Lines and transformers, in per unit", 6, "One per row: from bus, to bus, r, x, and if there are any b, tap ratio and phase shift.",
          <LineOptions
            form={text.form ?? {}}
            change={(form) => {
              setText({ ...text, form });
              setChosen(0);
            }}
          />,
        )}
        {area("shunts", "Shunts, in per unit", 2, "One per row, or nothing: bus, g, b. A capacitor has a positive b.")}
        <div>
          <b>Start with</b>
          <div className="ybus-actions">
            <button type="button" onClick={() => open(START)}>
              3-bus exercise
            </button>
            <button type="button" onClick={() => void example("of_3bus_xfmr")}>
              3 buses of the lesson
            </button>
            <button type="button" onClick={() => void example("pglib_case14_ieee")}>
              IEEE 14-bus system
            </button>
            <button type="button" onClick={() => open(EMPTY)}>
              2 buses
            </button>
          </div>
          {note && <p role="status">{note}</p>}
        </div>
      </div>

      {"error" in input ? (
        <p className="notice bad" role="alert">
          {input.error}
        </p>
      ) : (
        <>
          <div className="ybus-head">
            <div className="segmented" role="group" aria-label="Method">
              {(["newton", "gauss"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  aria-pressed={method === m}
                  onClick={() => {
                    setMethod(m);
                    setChosen(0);
                  }}
                >
                  {m === "newton" ? "Newton-Raphson" : "Gauss-Seidel"}
                </button>
              ))}
            </div>
            {method === "newton" ? (
              <div className="segmented" role="group" aria-label="Unknown for the voltage" title="Books differ: some solve for the change of V, others for the change relative to V">
                {[false, true].map((r) => (
                  <button key={String(r)} type="button" aria-pressed={relative === r} onClick={() => setRelative(r)}>
                    {r ? "ΔV/V" : "ΔV"}
                  </button>
                ))}
              </div>
            ) : (
              <span className="steps-alpha">
                <label htmlFor={`${id}alpha`}>Acceleration α</label>
                <input id={`${id}alpha`} inputMode="decimal" value={alpha} onChange={(e) => setAlpha(e.target.value)} aria-invalid={!accelerated} />
                {!accelerated && <span role="alert">between 0 and 2</span>}
              </span>
            )}
            <button type="button" className="primary" onClick={() => void solve()} title="The same network in the Grid workbench, on 100 MVA">
              Open in the workbench
            </button>
          </div>
          <section aria-labelledby={`${id}all`}>
            <h2 id={`${id}all`}>{status === "converged" ? `Solved in ${steps.length - 1} ${method === "newton" ? "iterations" : "sweeps"}` : "No solution found"}</h2>
            {status !== "converged" && (
              <p className="notice bad" role="alert">
                {gs && accelerated && acceleration > 1 ? `With α = ${acceleration} this does not converge. Try a smaller α: 1 first, and then up to about 1.6.` : ENDS[status!]}
              </p>
            )}
            {status === "converged" && low && (
              <p className="notice bad" role="alert">
                Bus {low.id} is below 0.5 pu. The equations have a second solution at a low voltage, and this is probably that one: no network runs like this. Check that every value is in per unit.
              </p>
            )}
            <Iterations buses={input.buses} steps={steps} chosen={k} choose={setChosen} word={method === "newton" ? "Iteration" : "Sweep"} />
          </section>
          <section aria-labelledby={`${id}one`} className="steps-detail">
            <h2 id={`${id}one`}>{nr ? `From ${k === 0 ? "the start" : `iteration ${k}`}${nr.steps[k].correction ? ` to iteration ${k + 1}` : ""}` : k === 0 ? "The start" : `Sweep ${k}`}</h2>
            {nr && <NewtonDetail result={nr} k={k} buses={input.buses} relative={relative} />}
            {gs && <GaussDetail step={gs.steps[k]} buses={input.buses} acceleration={accelerated ? acceleration : 1} />}
          </section>
          {status === "converged" && (
            <section aria-labelledby={`${id}answer`} className="steps-detail">
              <h2 id={`${id}answer`}>The answer</h2>
              <Answer p={input.p} lines={input.lines} v={steps[steps.length - 1].v} />
            </section>
          )}
        </>
      )}
    </div>
  );
}
