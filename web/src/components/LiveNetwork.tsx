"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { solve } from "@/engine/client";
import { IEEE_14 } from "@/engine/conventional";
import type { NetworkDoc, PowerFlowResult } from "@/engine/types";

/**
 * Live one-line diagram of the IEEE 14-bus system, solved by the OpenFlux
 * engine (Rust compiled to WebAssembly) every time the load changes. It starts
 * from a stored solution, which the same engine wrote (conventional.test.ts checks it), so that
 * the engine (over half a megabyte) comes only for those who touch the slider. Only the
 * drawing positions are hand-placed (a conventional one-line layout);
 * every number shown comes from the engine's result.
 */

const W = 600;
const H = 400;
const PAD = 26;
const px = (b: number): [number, number] => {
  const [x, y] = IEEE_14[b];
  return [PAD + (x / 100) * (W - 2 * PAD), PAD + (y / 100) * (H - 2 * PAD)];
};

function loadingColour(pct: number | null): string {
  if (pct === null) return "var(--ink-3)";
  if (pct > 100) return "var(--bad)";
  if (pct > 90) return "#c2410c";
  if (pct > 70) return "var(--warn)";
  return "var(--ink)";
}

type Shown = Pick<PowerFlowResult, "status" | "summary" | "buses" | "branches" | "convergence">;

/** Movement that starts by itself and lasts longer than five seconds would need a button to stop it (WCAG 2.2.2). */
const MOVES = 4.8;

export function LiveNetwork({ network, solution }: { network: NetworkDoc; solution: Shown | null }) {
  const [scale, setScale] = useState(1);
  const [result, setResult] = useState<Shown | null>(solution);
  const [ms, setMs] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** The engine runs: the visitor went to the slider, or there is no solution to start from. */
  const [live, setLive] = useState(!solution);
  const latest = useRef(0);

  const scaled = useMemo(() => {
    const n = structuredClone(network);
    for (const l of n.loads) {
      l.p_mw *= scale;
      if (l.q_mvar !== undefined) l.q_mvar *= scale;
    }
    return n;
  }, [network, scale]);

  useEffect(() => {
    if (!live) return;
    const id = ++latest.current;
    solve({ network: scaled, method: "ac" }, { library: true })
      .then((r) => {
        if (id !== latest.current) return; // a newer solve superseded this one
        setResult(r.result);
        setMs(r.ms);
        setError(null);
      })
      .catch((e: Error) => id === latest.current && setError(`Engine unavailable: ${e.message}`));
  }, [live, scaled]);

  const ok = result?.status === "converged";
  const buses = new Map(result?.buses?.map((b) => [b.id, b]) ?? []);
  const gens = new Set(network.generators.filter((g) => g.in_service !== false).map((g) => g.bus));
  const loads = new Set(network.loads.filter((l) => l.in_service !== false && l.p_mw > 0).map((l) => l.bus));
  const vmin = ok && result?.buses ? result.buses.reduce((a, b) => (b.vm_pu < a.vm_pu ? b : a)) : null;
  const maxLoading = ok && result?.branches ? Math.max(...result.branches.map((b) => b.loading_percent ?? 0)) : null;

  return (
    <figure className="live-net" aria-labelledby="live-net-caption">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={ok ? `IEEE 14-bus network solved at ${Math.round(scale * 100)}% load; lowest voltage ${vmin?.vm_pu.toFixed(3)} pu at bus ${vmin?.id}.` : "IEEE 14-bus network"}>
        {network.branches.map((br, i) => {
          const r = result?.branches?.[i];
          const [x1, y1] = px(br.from);
          const [x2, y2] = px(br.to);
          const flow = ok && r ? r.p_from_mw : 0;
          const w = ok && r ? 1.2 + Math.min(5, Math.abs(flow) / 25) : 1.2;
          // Flow markers run from the sending end: reverse the path when power flows to -> from.
          const d = flow >= 0 ? `M${x1},${y1} L${x2},${y2}` : `M${x2},${y2} L${x1},${y1}`;
          const speed = Math.max(0.8, 6 - Math.abs(flow) / 15);
          return (
            <g key={i}>
              <path d={`M${x1},${y1} L${x2},${y2}`} stroke={ok && r ? loadingColour(r.loading_percent) : "var(--rule-strong)"} strokeWidth={w} fill="none" />
              {ok && Math.abs(flow) > 1 && <path key={ms} d={d} className="flow" style={{ animationDuration: `${speed}s`, animationIterationCount: MOVES / speed }} />}
              {br.kind === "transformer" && <circle cx={(x1 + x2) / 2} cy={(y1 + y2) / 2} r={5} fill="var(--paper)" stroke="var(--ink)" strokeWidth={1.2} />}
            </g>
          );
        })}
        {Object.keys(IEEE_14).map((k) => {
          const id = Number(k);
          const [x, y] = px(id);
          const b = buses.get(id);
          const low = b && b.vm_pu < 0.95;
          return (
            <g key={id}>
              {gens.has(id) && (
                <g>
                  <line x1={x} y1={y - 3} x2={x} y2={y - 16} stroke="var(--ink)" strokeWidth={1.2} />
                  <circle cx={x} cy={y - 23} r={7} fill="var(--paper)" stroke="var(--ink)" strokeWidth={1.2} />
                  <path d={`M${x - 4},${y - 23} q2,-4 4,0 t4,0`} fill="none" stroke="var(--ink)" strokeWidth={1} />
                </g>
              )}
              {loads.has(id) && <path d={`M${x},${y + 3} v11 l-3,-4 m3,4 l3,-4`} fill="none" stroke="var(--ink-3)" strokeWidth={1.1} />}
              <rect x={x - 13} y={y - 3} width={26} height={6} fill={id === 1 ? "var(--signal)" : "var(--ink)"} stroke="var(--ink)" strokeWidth={1} />
              <text x={x - 15} y={y + 16} className="bus-id" textAnchor="end">
                {id}
              </text>
              {b && ok && (
                <text x={x + 14} y={y + 16} className={`bus-v${low ? " low" : ""}`}>
                  {b.vm_pu.toFixed(3)}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      <div className="live-controls">
        <label htmlFor="live-load">System load</label>
        <input id="live-load" type="range" min={0.5} max={2.2} step={0.01} value={scale} onPointerEnter={() => setLive(true)} onFocus={() => setLive(true)} onChange={(e) => setScale(Number(e.target.value))} aria-valuetext={`${Math.round(scale * 100)} percent of the case load`} />
        <output htmlFor="live-load">{Math.round(scale * 100)}%</output>
      </div>
      <dl className="live-readout" aria-live="polite">
        {error ? (
          <div className="live-error">{error}</div>
        ) : !result ? (
          <div>Solving…</div>
        ) : ok ? (
          <>
            <div>
              <dt>Total load</dt>
              <dd>{result.summary?.load_mw.toFixed(0)} MW</dd>
            </div>
            <div>
              <dt>Lowest voltage</dt>
              <dd className={vmin && vmin.vm_pu < 0.95 ? "low" : undefined}>
                {vmin?.vm_pu.toFixed(3)} pu, bus {vmin?.id}
              </dd>
            </div>
            <div>
              <dt>Heaviest line</dt>
              <dd>{maxLoading?.toFixed(0)}% of rating</dd>
            </div>
            <div>
              <dt>Newton-Raphson</dt>
              <dd>
                {ms === null ? "runs here if you move the load" : `${result.convergence?.iterations} iterations in ${ms.toFixed(1)} ms`}
              </dd>
            </div>
          </>
        ) : (
          <div className="live-error">
            No solution at {Math.round(scale * 100)}% load: the Newton-Raphson iteration did not converge ({result.status.replace("_", " ")}). Either no operating point
            exists at this load (beyond the network&apos;s maximum loadability), or the iteration could not reach it from its flat start.
          </div>
        )}
      </dl>
      <figcaption id="live-net-caption">
        IEEE 14-bus test system (PGLib-OPF, CC BY 4.0) with the generator set points of textbooks, solved with AC power flow by the OpenFlux engine, which runs in your browser when you move the load. Bus labels show voltage magnitude in per unit;
        line width follows active power, colour follows loading. The yellow bus is the slack bus.
      </figcaption>
    </figure>
  );
}
