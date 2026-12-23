"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useState } from "react";
import { CopyCode } from "@/components/CopyCode";
import { LineOptions } from "@/components/LineOptions";
import { readNetworkFile } from "@/engine/client";
import { packNetwork, SHARED, unpackNetwork } from "@/engine/sharedNetwork";
import type { NetworkDoc } from "@/engine/types";
import { code, linesOf, parseLines, parseShunts, polar, rectangular, ybus, type Language, type Line, type LineForm, type Shunt, type Ybus } from "@/engine/ybus";

const START: { lines: string; shunts: string; form?: LineForm } = { lines: "1  2  0.02  0.08\n1  3  0.02  0.10\n2  3  0.01  0.05", shunts: "" };

/** A network with these lines for the workbench: bus 1 is the slack, and there are no loads yet. */
function networkOf(lines: Line[], shunts: Shunt[], buses: number[]): NetworkDoc {
  return {
    format: "openflux.network",
    version: 0,
    name: "My network",
    base_mva: 100,
    buses: buses.map((id, i) => ({ id, kind: i ? "pq" : "slack", base_kv: 110 })),
    branches: lines.map((l) => ({ from: l.from, to: l.to, kind: l.tap !== 1 || l.shift ? "transformer" : "line", r_pu: l.r, x_pu: l.x, b_pu: l.b, tap_ratio: l.tap, phase_shift_deg: l.shift })),
    generators: [{ bus: buses[0], p_mw: 0, vm_setpoint_pu: 1 }],
    loads: [],
    shunts: shunts.map((s) => ({ bus: s.bus, g_mw: s.g * 100, b_mvar: s.b * 100 })),
  };
}

function read({ lines, shunts, form }: typeof START): { y: Ybus; network: NetworkDoc } | { error: string } {
  try {
    const [l, s] = [parseLines(lines, form), parseShunts(shunts)];
    const y = ybus(l, s);
    return { y, network: networkOf(l, s, y.buses) };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

export function YbusTool() {
  const id = useId();
  const router = useRouter();
  const [text, setText] = useState(START);
  const [form, setForm] = useState<"rectangular" | "polar">("rectangular");
  const [language, setLanguage] = useState<Language>("python");
  const [chosen, setChosen] = useState<[row: number, column: number]>([0, 0]);
  const [note, setNote] = useState("");

  // The workbench hands over its network after "#".
  useEffect(() => {
    if (!window.location.hash.startsWith(SHARED)) return;
    unpackNetwork(window.location.hash)
      .then((json) => readNetworkFile(new File([json!], "network.json")))
      .then(({ network }) => setText(linesOf(network)))
      .catch(() => setNote("The network in this link cannot be read."));
  }, []);

  const example = async (caseId: string) => {
    try {
      const r = await fetch(`/cases/${caseId}.json`);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      setText(linesOf((await r.json()) as NetworkDoc));
      setNote("");
    } catch (e) {
      setNote(`The example could not be loaded: ${(e as Error).message}`);
    }
  };

  const result = read(text);
  const y = "y" in result ? result.y : null;
  const show = form === "polar" ? polar : rectangular;
  // Other lines can have fewer buses than what was chosen before.
  const [row, column] = y && chosen[0] < y.buses.length && chosen[1] < y.buses.length ? chosen : [0, 0];
  const terms = y?.terms[row][column] ?? [];

  const solve = async () => {
    if (!("network" in result)) return;
    const packed = await packNetwork(result.network).catch(() => null);
    if (packed) router.push(`/engineer/grid#${packed}`);
    else setNote("This network is too large to hand over.");
  };

  return (
    <div className="ybus">
      <div className="ybus-in">
        <div>
          <label htmlFor={`${id}lines`}>Lines and transformers</label>
          <p id={`${id}lineshelp`}>One per row: from bus, to bus, r, x, and if there are any b, tap ratio and phase shift. Rows of a spreadsheet or of mpc.branch can be pasted.</p>
          <textarea id={`${id}lines`} className="mono" rows={9} spellCheck={false} value={text.lines} onChange={(e) => setText({ ...text, lines: e.target.value })} aria-describedby={`${id}lineshelp`} aria-invalid={"error" in result} />
          <LineOptions form={text.form ?? {}} change={(form) => setText({ ...text, form })} />
        </div>
        <div>
          <label htmlFor={`${id}shunts`}>Shunts</label>
          <p id={`${id}shuntshelp`}>One per row, or nothing: bus, g, b. A capacitor has a positive b.</p>
          <textarea id={`${id}shunts`} className="mono" rows={3} spellCheck={false} value={text.shunts} onChange={(e) => setText({ ...text, shunts: e.target.value })} aria-describedby={`${id}shuntshelp`} />
          <div className="ybus-actions">
            <button type="button" onClick={() => (setText(START), setNote(""))}>
              3-bus example
            </button>
            <button type="button" onClick={() => void example("pglib_case14_ieee")}>
              IEEE 14-bus system
            </button>
            <button type="button" onClick={() => setText({ lines: "", shunts: "" })}>
              Empty
            </button>
          </div>
          {note && <p role="status">{note}</p>}
        </div>
      </div>

      {"error" in result ? (
        <p className="notice bad" role="alert">
          {result.error}
        </p>
      ) : (
        y && (
          <>
            <div className="ybus-head">
              <h2>
                Y<sub>bus</sub>
              </h2>
              <div className="segmented" role="group" aria-label="Form of the numbers">
                {(["rectangular", "polar"] as const).map((f) => (
                  <button key={f} type="button" aria-pressed={form === f} onClick={() => setForm(f)}>
                    {f === "polar" ? "Polar" : "G + jB"}
                  </button>
                ))}
              </div>
              <button type="button" className="primary" onClick={() => void solve()} title="Opens the Grid workbench with these values in per unit on 100 MVA; you add the generators and loads there">
                Use these lines in a load flow
              </button>
            </div>
            <div className="ybus-scroll" tabIndex={0} role="region" aria-label="Bus admittance matrix">
              <table>
                <thead>
                  <tr>
                    <th scope="col">Bus</th>
                    {y.buses.map((b) => (
                      <th key={b} scope="col">
                        {b}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {y.matrix.map((cells, i) => (
                    <tr key={y.buses[i]}>
                      <th scope="row">{y.buses[i]}</th>
                      {cells.map((c, k) => (
                        <td key={y.buses[k]}>
                          <button type="button" aria-pressed={i === row && k === column} className={y.terms[i][k].length ? undefined : "zero"} onClick={() => setChosen([i, k])}>
                            {y.terms[i][k].length ? show(c) : "0"}
                          </button>
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="ybus-element" aria-live="polite">
              <h3>
                Row {y.buses[row]}, column {y.buses[column]}
              </h3>
              {terms.length === 0 ? (
                <p>
                  No line connects bus {y.buses[row]} and bus {y.buses[column]}, so this element is 0.
                </p>
              ) : (
                <dl>
                  {terms.map((t, i) => (
                    <div key={i}>
                      <dt>{t.label}</dt>
                      <dd>{show(t.value)}</dd>
                    </div>
                  ))}
                  {terms.length > 1 && (
                    <div className="sum">
                      <dt>together</dt>
                      <dd>{show(y.matrix[row][column])}</dd>
                    </div>
                  )}
                </dl>
              )}
            </div>
            <div className="ybus-code">
              <label htmlFor={`${id}language`}>Copy the matrix for</label>
              <select id={`${id}language`} value={language} onChange={(e) => setLanguage(e.target.value as Language)}>
                <option value="python">Python (NumPy)</option>
                <option value="matlab">MATLAB or Octave</option>
                <option value="latex">LaTeX</option>
                <option value="csv">a spreadsheet (CSV)</option>
              </select>
              <CopyCode label="the matrix">{code(y, language)}</CopyCode>
            </div>
          </>
        )
      )}
    </div>
  );
}
