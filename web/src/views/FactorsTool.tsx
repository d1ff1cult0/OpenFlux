"use client";

import { useId, useState } from "react";
import { CopyCode } from "@/components/CopyCode";
import { CopyLink, useSharedNetwork } from "@/components/ShareNetwork";
import { factor, factors, tableCode, transferFlows, type Factors, type Language } from "@/engine/factors";
import { networkOf } from "@/engine/steps";
import { toNumber } from "@/engine/table";
import type { NetworkDoc } from "@/engine/types";
import { linesOf, parseLines, type Line } from "@/engine/ybus";

/** The 5-bus system of PJM: lines and slack bus of pglib_case5_pjm. */
const PJM = {
  text: "1  2  0.00281  0.0281\n1  4  0.00304  0.0304\n1  5  0.00064  0.0064\n2  3  0.00108  0.0108\n3  4  0.00297  0.0297\n4  5  0.00297  0.0297",
  slack: "4",
  transfer: { from: 5, to: 3, mw: "100", out: "" },
};
const LESSON = { text: "1  2  0.02  0.06\n1  3  0.005  0.08\n2  3  0.03  0.12", slack: "1" };

function read(text: string, slack: string): { lines: Line[]; table: Factors; slack: string } | { error: string } {
  try {
    const lines = parseLines(text);
    const has = lines.some((l) => String(l.from) === slack || String(l.to) === slack);
    // After a change of the lines the chosen bus can be gone.
    const at = slack === "all" || has ? slack : String(Math.min(...lines.flatMap((l) => [l.from, l.to])));
    return { lines, table: factors(lines, at === "all" ? null : Number(at)), slack: at };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

const minus = (text: string) => text.replace("-", "−");

function Transfer({ table, value, change }: { table: Factors; value: typeof PJM.transfer; change: (value: typeof PJM.transfer) => void }) {
  const id = useId();
  const { buses, names } = table;
  const from = buses.includes(value.from) ? value.from : buses[0];
  const to = buses.includes(value.to) ? value.to : buses[buses.length - 1];
  // By name: after a change of the lines another one can be at its place.
  const out = names.includes(value.out) ? names.indexOf(value.out) : null;
  const mw = toNumber(value.mw);
  const before = transferFlows(table, { from, to, mw, out: null });
  const after = transferFlows(table, { from, to, mw, out });
  const split = out !== null && after.includes(null);
  const show = (v: number | null) => (v === null ? "–" : minus(factor(v, 1)));
  return (
    <>
      <div className="factors-transfer">
        <div>
          <label htmlFor={`${id}mw`}>Send, MW</label>
          <input id={`${id}mw`} inputMode="decimal" value={value.mw} onChange={(e) => change({ ...value, mw: e.target.value })} aria-invalid={!Number.isFinite(mw)} />
        </div>
        <div>
          <label htmlFor={`${id}from`}>from bus</label>
          <select id={`${id}from`} value={from} onChange={(e) => change({ ...value, from: Number(e.target.value) })}>
            {buses.map((b) => (
              <option key={b}>{b}</option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor={`${id}to`}>to bus</label>
          <select id={`${id}to`} value={to} onChange={(e) => change({ ...value, to: Number(e.target.value) })}>
            {buses.map((b) => (
              <option key={b}>{b}</option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor={`${id}out`}>and then lose line</label>
          <select id={`${id}out`} value={out === null ? "" : value.out} onChange={(e) => change({ ...value, out: e.target.value })}>
            <option value="">none</option>
            {names.map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
        </div>
      </div>
      {!Number.isFinite(mw) ? (
        <p role="alert">The power must be a number.</p>
      ) : (
        <>
          {split && <p role="status">The outage of {names[out]} cuts the network in two, so there are no factors for it.</p>}
          <div className="ybus-scroll factors-flows" tabIndex={0} role="region" aria-label="Flows of the transfer">
            <table>
              <thead>
                <tr>
                  <th scope="col">Line</th>
                  <th scope="col">Share</th>
                  <th scope="col">Flow, MW</th>
                  {out !== null && <th scope="col">After the outage, MW</th>}
                </tr>
              </thead>
              <tbody>
                {names.map((n, k) => (
                  <tr key={n}>
                    <th scope="row">{n}</th>
                    <td>{minus(factor(100 * (table.ptdf[k][buses.indexOf(from)] - table.ptdf[k][buses.indexOf(to)]), 1))} %</td>
                    <td>{show(before[k])}</td>
                    {out !== null && <td>{k === out ? "out" : show(after[k])}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </>
  );
}

export function FactorsTool() {
  const id = useId();
  const [text, setText] = useState(PJM.text);
  const [slack, setSlack] = useState(PJM.slack);
  const [kind, setKind] = useState<"PTDF" | "LODF">("PTDF");
  const [language, setLanguage] = useState<Language>("python");
  const [chosen, setChosen] = useState<[row: number, column: number]>([0, 0]);
  const [transfer, setTransfer] = useState(PJM.transfer);
  const [note, setNote] = useState("");

  const open = (net: NetworkDoc) => {
    setText(linesOf(net).lines);
    setSlack(String(net.buses.find((b) => b.kind === "slack")?.id ?? ""));
    setNote("");
  };
  useSharedNetwork((network, settings) => {
    if (!network) return setNote("The network in this link cannot be read.");
    open(network);
    if (settings.get("slack") === "all") setSlack("all");
  });
  const example = async (caseId: string) => {
    try {
      const r = await fetch(`/cases/${caseId}.json`);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      open((await r.json()) as NetworkDoc);
    } catch (e) {
      setNote(`The example could not be loaded: ${(e as Error).message}`);
    }
  };
  const start = (it: { text: string; slack: string }) => {
    setText(it.text);
    setSlack(it.slack);
    setNote("");
  };

  const result = read(text, slack);
  const table = "table" in result ? result.table : null;
  const rows = table ? (kind === "PTDF" ? table.ptdf : table.lodf) : [];
  const columns: (string | number)[] = table ? (kind === "PTDF" ? table.buses : table.names) : [];
  const [row, column] = chosen[0] < rows.length && chosen[1] < columns.length ? chosen : [0, 0];

  const explain = () => {
    if (!table || !("slack" in result)) return null;
    const line = table.names[row];
    const value = rows[row][column];
    const from = line.split("–")[0];
    if (kind === "PTDF") {
      const leaves = result.slack === "all" ? "leaves at all buses equally" : `leaves at bus ${result.slack}`;
      if (String(columns[column]) === result.slack) return `Power that enters and leaves at bus ${result.slack} does not use the network, so this column is 0.`;
      return `For every MW that enters at bus ${columns[column]} and ${leaves}, the flow on line ${line}, counted from bus ${from}, changes by ${minus(factor(value!))} MW.`;
    }
    if (value === null) return `The outage of line ${columns[column]} cuts the network in two. Its flow has no other path, so there is no factor.`;
    if (row === column) return `Line ${line} loses all of its own flow, so this factor is −1.`;
    return `When line ${columns[column]} trips, line ${line} takes over ${minus(factor(100 * value, 1))} % of the flow it had${value < 0 ? "; the minus sign means in the opposite direction" : ""}.`;
  };

  return (
    <div className="ybus">
      <div className="ybus-in">
        <div>
          <label htmlFor={`${id}lines`}>Lines and transformers</label>
          <p id={`${id}lineshelp`}>One per row: from bus, to bus, r, x. Rows of a spreadsheet or of mpc.branch can be pasted. Only x and the tap ratio count here.</p>
          <textarea id={`${id}lines`} className="mono" rows={8} spellCheck={false} value={text} onChange={(e) => setText(e.target.value)} aria-describedby={`${id}lineshelp`} aria-invalid={"error" in result} />
        </div>
        <div>
          <label htmlFor={`${id}slack`}>Slack bus</label>
          <p id={`${id}slackhelp`}>Where the power leaves. It changes the PTDF table, but not a transfer between two buses, and not the LODF table.</p>
          <select id={`${id}slack`} value={"slack" in result ? result.slack : slack} onChange={(e) => setSlack(e.target.value)} aria-describedby={`${id}slackhelp`} disabled={!table}>
            {table ? table.buses.map((b) => <option key={b}>{b}</option>) : <option>{slack}</option>}
            <option value="all">all buses equally</option>
          </select>
          <div className="ybus-actions">
            <button type="button" onClick={() => start(PJM)}>
              5-bus PJM system
            </button>
            <button type="button" onClick={() => start(LESSON)}>
              3 buses of the lesson
            </button>
            <button type="button" onClick={() => void example("pglib_case14_ieee")}>
              IEEE 14-bus system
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
        table && (
          <>
            <div className="ybus-head">
              <h2>{kind}</h2>
              <div className="segmented" role="group" aria-label="Table">
                {(["PTDF", "LODF"] as const).map((k) => (
                  <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)}>
                    {k === "PTDF" ? "PTDF: transfers" : "LODF: outages"}
                  </button>
                ))}
              </div>
              <CopyLink
                network={() => networkOf(result.lines, [], table.buses.map((id, i) => ({ id, kind: (result.slack === "all" ? i === 0 : String(id) === result.slack) ? "slack" : "pq", p: 0, q: 0, v: 1 })))}
                settings={result.slack === "all" ? { slack: "all" } : {}}
              />
            </div>
            <div className="ybus-scroll" tabIndex={0} role="region" aria-label={`${kind} table`}>
              <table>
                <thead>
                  <tr>
                    <th scope="col">{kind === "PTDF" ? "Line \\ bus" : "Line \\ outage"}</th>
                    {columns.map((c) => (
                      <th key={c} scope="col">
                        {c}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((cells, k) => (
                    <tr key={table.names[k]}>
                      <th scope="row">{table.names[k]}</th>
                      {cells.map((v, c) => (
                        <td key={columns[c]} style={{ background: `color-mix(in srgb, var(--accent) ${Math.round(28 * Math.min(1, Math.abs(v ?? 0)))}%, transparent)` }}>
                          <button type="button" aria-pressed={k === row && c === column} className={v ? undefined : "zero"} onClick={() => setChosen([k, c])}>
                            {v === null ? "–" : minus(factor(v))}
                          </button>
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="factors-explain" aria-live="polite">
              {explain()}
            </p>
            <section aria-labelledby={`${id}transfer`}>
              <h2 id={`${id}transfer`}>A transfer, and an outage</h2>
              <Transfer table={table} value={transfer} change={setTransfer} />
            </section>
            <div className="ybus-code">
              <label htmlFor={`${id}language`}>Copy the {kind} table for</label>
              <select id={`${id}language`} value={language} onChange={(e) => setLanguage(e.target.value as Language)}>
                <option value="python">Python (NumPy)</option>
                <option value="matlab">MATLAB or Octave</option>
                <option value="latex">LaTeX</option>
                <option value="csv">a spreadsheet (CSV)</option>
              </select>
              <CopyCode label="the table">{tableCode(kind, table.names, columns, rows, language)}</CopyCode>
            </div>
          </>
        )
      )}
    </div>
  );
}
