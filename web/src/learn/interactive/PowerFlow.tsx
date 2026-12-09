"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { solve } from "@/engine/client";
import { HANDOFF_KEY } from "@/engine/handoff";
import type { NetworkDoc, PowerFlowResult } from "@/engine/types";
import { ybus } from "../physics";
import { fmt } from "./PerUnit";
import type { InteractiveProps } from "./index";

/**
 * A small network solved by the OpenFlux engine (WebAssembly) inside a
 * lesson. Every value shown is the engine's result for the current inputs.
 *
 * Props: case (case library id, default of_3bus_xfmr); show: comma list of
 * "results", "convergence", "ybus" (default "results,convergence");
 * flat: start from a flat profile instead of the case data.
 */

const KIND: Record<string, string> = { slack: "Slack", pv: "PV", pq: "PQ", isolated: "Isolated" };

function NumIn({ label, value, step, onChange, unit }: { label: string; value: number; step: number; unit: string; onChange: (v: number) => void }) {
  const id = useId();
  return (
    <div className="num-field">
      <label htmlFor={id}>{label}</label>
      <span>
        <input id={id} type="number" inputMode="decimal" step={step} value={Number.isFinite(value) ? value : ""} onChange={(e) => onChange(Number(e.target.value))} />
        <span className="unit">{unit}</span>
      </span>
    </div>
  );
}

function ConvergencePlot({ history, tol }: { history: number[]; tol: number }) {
  const W = 320;
  const H = 150;
  const lo = -12;
  const hi = Math.max(1, Math.ceil(Math.log10(Math.max(...history, 1))));
  const y = (v: number) => {
    const l = Math.log10(Math.max(v, 10 ** lo));
    return 10 + ((hi - l) / (hi - lo)) * (H - 30);
  };
  const bw = Math.min(36, (W - 50) / history.length - 6);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="pf-conv" role="img" aria-label={`Largest power mismatch per iteration: ${history.map((h) => h.toExponential(1)).join(", ")} pu; tolerance ${tol.toExponential(0)} pu`}>
      {[hi, -4, -8, lo].map((e) => (
        <g key={e}>
          <line x1={40} x2={W} y1={y(10 ** e)} y2={y(10 ** e)} stroke="var(--rule)" />
          <text x={36} y={y(10 ** e) + 4} textAnchor="end" className="pf-axis">
            1e{e}
          </text>
        </g>
      ))}
      <line x1={40} x2={W} y1={y(tol)} y2={y(tol)} stroke="var(--accent)" strokeDasharray="5 3" />
      <text x={W - 2} y={y(tol) - 4} textAnchor="end" className="pf-axis" fill="var(--accent)">
        tolerance
      </text>
      {history.map((h, i) => (
        <g key={i}>
          <rect x={46 + i * (bw + 6)} y={y(h)} width={bw} height={H - 20 - y(h)} fill={h < tol ? "var(--accent)" : "var(--ink)"} />
          <text x={46 + i * (bw + 6) + bw / 2} y={H - 6} textAnchor="middle" className="pf-axis">
            {i}
          </text>
        </g>
      ))}
    </svg>
  );
}

export function PowerFlow(props: InteractiveProps) {
  const caseId = String(props.case ?? "of_3bus_xfmr");
  const showList = String(props.show ?? "results,convergence");
  const show = useMemo(() => new Set(showList.split(",")), [showList]);
  const router = useRouter();
  const [base, setBase] = useState<NetworkDoc | null>(null);
  const [net, setNet] = useState<NetworkDoc | null>(null);
  const [flat, setFlat] = useState(Boolean(props.flat));
  const [res, setRes] = useState<PowerFlowResult | null>(null);
  const [ms, setMs] = useState<number | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const seq = useRef(0);

  useEffect(() => {
    fetch(`/cases/${encodeURIComponent(caseId)}.json`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((n: NetworkDoc) => {
        setBase(n);
        setNet(n);
      })
      .catch((e: Error) => setErr(`Could not load the network ${caseId}: ${e.message}`));
  }, [caseId]);

  useEffect(() => {
    if (!net) return;
    const id = ++seq.current;
    solve({ network: net, method: "ac", options: { flat_start: flat } })
      .then((r) => {
        if (id !== seq.current) return;
        setRes(r.result);
        setMs(r.ms);
        setErr(null);
      })
      .catch((e: Error) => id === seq.current && setErr(`Engine unavailable: ${e.message}`));
  }, [net, flat]);

  const Y = useMemo(() => (net && show.has("ybus") ? ybus(net) : null), [net, show]);

  if (err && !net) return <p className="pf-error">{err}</p>;
  if (!net || !base) return <div className="interactive-loading">Loading the network…</div>;

  const edit = (f: (n: NetworkDoc) => void) => {
    const n = structuredClone(net);
    f(n);
    setNet(n);
  };
  const ok = res?.status === "converged";
  const kindOf = (id: number) => net.buses.find((b) => b.id === id)?.kind ?? "pq";

  return (
    <div className="pf">
      <div className="pf-inputs">
        {net.generators.map((g, i) => {
          const kind = kindOf(g.bus);
          return (
            <fieldset key={`g${i}`}>
              <legend>
                Generator at bus {g.bus} ({KIND[kind] ?? kind})
              </legend>
              {kind !== "slack" && <NumIn label="P set point" unit="MW" step={5} value={g.p_mw ?? 0} onChange={(v) => edit((n) => void (n.generators[i].p_mw = v))} />}
              <NumIn label="Voltage set point" unit="pu" step={0.005} value={g.vm_setpoint_pu ?? 1} onChange={(v) => edit((n) => void (n.generators[i].vm_setpoint_pu = v))} />
            </fieldset>
          );
        })}
        {net.loads.map((l, i) => (
          <fieldset key={`l${i}`}>
            <legend>
              Load at bus {l.bus} ({KIND[kindOf(l.bus)] ?? kindOf(l.bus)})
            </legend>
            <NumIn label="P" unit="MW" step={5} value={l.p_mw} onChange={(v) => edit((n) => void (n.loads[i].p_mw = v))} />
            <NumIn label="Q" unit="Mvar" step={5} value={l.q_mvar ?? 0} onChange={(v) => edit((n) => void (n.loads[i].q_mvar = v))} />
          </fieldset>
        ))}
        <fieldset>
          <legend>Branches in service</legend>
          {net.branches.map((b, i) => (
            <label key={i} className="pf-check">
              <input type="checkbox" checked={b.in_service !== false} onChange={(e) => edit((n) => void (n.branches[i].in_service = e.target.checked))} />
              {b.kind === "transformer" ? "Transformer" : "Line"} {b.from}–{b.to}
            </label>
          ))}
        </fieldset>
        <fieldset>
          <legend>Starting point</legend>
          <label className="pf-check">
            <input type="radio" name={`${caseId}-start`} checked={!flat} onChange={() => setFlat(false)} />
            Voltages from the case data
          </label>
          <label className="pf-check">
            <input type="radio" name={`${caseId}-start`} checked={flat} onChange={() => setFlat(true)} />
            Flat start (1 pu, 0°)
          </label>
        </fieldset>
      </div>

      <div className="pf-status" aria-live="polite">
        {!res ? (
          "Solving…"
        ) : ok ? (
          <>
            Converged in {res.convergence?.iterations} Newton-Raphson iterations ({ms?.toFixed(1)} ms in your browser). Losses {fmt(res.summary?.branch_losses_mw ?? NaN, 3)} MW.
          </>
        ) : (
          <span className="pf-error">
            No solution: {res.status.replace("_", " ")}
            {res.error?.message ? `: ${String(res.error.message)}` : ""}.
          </span>
        )}
        <button
          type="button"
          className="pf-open"
          onClick={() => {
            sessionStorage.setItem(HANDOFF_KEY, JSON.stringify({ ...net, name: `${net.name ?? caseId} (from a lesson)` }));
            // Link back to the lesson this figure sits in (the workbench resolves and checks it).
            const m = window.location.pathname.match(/^\/learn\/([a-z0-9-]+)\/([a-z0-9-]+)/);
            router.push(`/engineer/grid?from=lesson${m ? `&lesson=${m[1]}/${m[2]}` : ""}`);
          }}
        >
          Open this network in the grid workbench
        </button>
      </div>

      {show.has("results") && ok && res.buses && res.branches && (
        <div className="pf-tables">
          <div className="lesson-table">
            <table>
              <caption>Buses</caption>
              <thead>
                <tr>
                  <th>Bus</th>
                  <th>Type</th>
                  <th style={{ textAlign: "right" }}>|V| (pu)</th>
                  <th style={{ textAlign: "right" }}>θ (°)</th>
                  <th style={{ textAlign: "right" }}>P (MW)</th>
                  <th style={{ textAlign: "right" }}>Q (Mvar)</th>
                </tr>
              </thead>
              <tbody>
                {res.buses.map((b) => (
                  <tr key={b.id}>
                    <td>{b.id}</td>
                    <td>{KIND[b.kind] ?? b.kind}</td>
                    <td style={{ textAlign: "right" }}>{b.vm_pu.toFixed(4)}</td>
                    <td style={{ textAlign: "right" }}>{b.va_deg.toFixed(3)}</td>
                    <td style={{ textAlign: "right" }}>{b.p_injection_mw.toFixed(2)}</td>
                    <td style={{ textAlign: "right" }}>{b.q_injection_mvar.toFixed(2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="lesson-table">
            <table>
              <caption>Branches</caption>
              <thead>
                <tr>
                  <th>From–to</th>
                  <th style={{ textAlign: "right" }}>P (MW)</th>
                  <th style={{ textAlign: "right" }}>Q (Mvar)</th>
                  <th style={{ textAlign: "right" }}>Loss (MW)</th>
                  <th style={{ textAlign: "right" }}>Loading</th>
                </tr>
              </thead>
              <tbody>
                {res.branches.map((b) => (
                  <tr key={b.index}>
                    <td>
                      {b.from}–{b.to}
                    </td>
                    <td style={{ textAlign: "right" }}>{b.in_service ? b.p_from_mw.toFixed(2) : "out"}</td>
                    <td style={{ textAlign: "right" }}>{b.in_service ? b.q_from_mvar.toFixed(2) : ""}</td>
                    <td style={{ textAlign: "right" }}>{b.in_service ? b.p_loss_mw.toFixed(3) : ""}</td>
                    <td style={{ textAlign: "right" }}>{b.loading_percent == null ? "" : `${b.loading_percent.toFixed(0)} %`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {show.has("convergence") && res?.convergence && (
        <div className="pf-conv-wrap">
          <p className="pf-sub">
            Largest power mismatch ‖F‖∞ after each iteration (iteration 0 is the starting point), on a logarithmic scale. The solver stops below the tolerance of{" "}
            {res.convergence.tolerance_pu.toExponential(0)} pu.
          </p>
          <ConvergencePlot history={res.convergence.mismatch_history_pu} tol={res.convergence.tolerance_pu} />
        </div>
      )}

      {Y && (
        <div className="lesson-table">
          <table className="pf-y">
            <caption>Bus admittance matrix Y (pu, G + jB) of the network as edited above</caption>
            <thead>
              <tr>
                <th />
                {Y.ids.map((id) => (
                  <th key={id} style={{ textAlign: "right" }}>
                    bus {id}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {Y.y.map((row, i) => (
                <tr key={i}>
                  <th scope="row">bus {Y.ids[i]}</th>
                  {row.map((y, k) => (
                    <td key={k} style={{ textAlign: "right" }}>
                      {y.re === 0 && y.im === 0 ? "0" : `${y.re.toFixed(2)} ${y.im < 0 ? "−" : "+"} j${Math.abs(y.im).toFixed(2)}`}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
