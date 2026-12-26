"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { balanceGeneration, solve } from "@/engine/client";
import { embedCode } from "@/engine/embed";
import { LOAD_SCALE } from "@/engine/current";
import type { Placing } from "@/engine/placing";
import type { NetworkDoc, PowerFlowResult } from "@/engine/types";
import { CopyCode } from "./CopyCode";
import { fmt, powerDigits } from "./format";
import { NetworkKey } from "./NetworkSketch";

/** As many as a link to the workbench takes. */
const MAX_OUTAGES = 10;

export interface PlayProps {
  /** A network of the library. */
  caseId?: string;
  /** Or one of somebody's own, with the part of an address that holds it. It stays in the browser. */
  own?: { network: NetworkDoc; fragment: string };
  title: string;
  placing: Placing;
  /** Solve with its generation balanced, as the file has no solution. */
  balance: boolean;
  outages?: number[];
  load?: number;
  /** On somebody else's page: with a link back, without the code for embedding. */
  embedded?: boolean;
  /** Address of this site, for the code that embeds the network. */
  site: string;
}

/**
 * A network to play with: a click takes a line out, a slider scales the load, and
 * the engine in the browser solves it again. For up to a few hundred buses.
 */
export function NetworkPlay({ caseId, own, title, placing, balance, outages = [], load = 1, embedded = false, site }: PlayProps) {
  const id = useId();
  const [net, setNet] = useState<NetworkDoc | null>(own?.network ?? null);
  const [out, setOut] = useState<number[]>(outages);
  const [scale, setScale] = useState(load);
  const [result, setResult] = useState<PowerFlowResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(0);

  useEffect(() => {
    if (!caseId) return;
    const stop = new AbortController();
    fetch(`/cases/${caseId}.json`, { signal: stop.signal })
      .then((r) => (r.ok ? (r.json() as Promise<NetworkDoc>) : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((n) => (balance ? balanceGeneration(n) : n))
      .then((n) => !stop.signal.aborted && setNet(n))
      .catch((e: Error) => !stop.signal.aborted && setError(`The network could not be loaded: ${e.message}`));
    return () => stop.abort();
  }, [caseId, balance]);

  useEffect(() => {
    if (!net) return;
    const n = structuredClone(net);
    for (const l of n.loads) {
      l.p_mw *= scale;
      if (l.q_mvar !== undefined) l.q_mvar *= scale;
    }
    for (const k of out) if (n.branches[k - 1]) n.branches[k - 1].in_service = false;
    const turn = ++latest.current;
    solve({ network: n, method: "ac" }, { library: !!caseId })
      .then((r) => {
        // A newer change overtook this one.
        if (turn !== latest.current) return;
        setResult(r.result);
        setError(null);
      })
      .catch((e: Error) => turn === latest.current && setError(`The engine did not run: ${e.message}`));
  }, [net, out, scale, caseId]);

  const at = useMemo(() => new Map(placing.buses.map((b) => [b.id, b])), [placing]);
  const limits = useMemo(() => new Map(net?.buses.map((b) => [b.id, [b.vm_min_pu ?? 0, b.vm_max_pu ?? Infinity]])), [net]);
  const solved = result?.status === "converged" ? result : null;
  const voltages = new Map(solved?.buses?.filter((b) => b.vm_pu > 0).map((b) => [b.id, b.vm_pu]));
  const outside = (bus: number) => {
    const v = voltages.get(bus);
    const [low, high] = limits.get(bus) ?? [0, Infinity];
    return v !== undefined && (v < low - 1e-6 || v > high + 1e-6);
  };
  const isOut = (k: number) => out.includes(k) || !placing.branches[k - 1].on;
  const name = (k: number) => `${placing.branches[k - 1].from}–${placing.branches[k - 1].to}`;
  const toggle = (k: number) => {
    if (!placing.branches[k - 1].on) return;
    setOut((o) => (o.includes(k) ? o.filter((x) => x !== k) : o.length < MAX_OUTAGES ? [...o, k] : o));
  };

  let lowest: { bus: number; v: number } | null = null;
  for (const [bus, v] of voltages) if (!lowest || v < lowest.v) lowest = { bus, v };
  let heaviest: { k: number; pct: number } | null = null;
  solved?.branches?.forEach((b, i) => {
    if (b.loading_percent != null && (!heaviest || b.loading_percent > heaviest.pct)) heaviest = { k: i + 1, pct: b.loading_percent };
  });
  const busiest = heaviest as { k: number; pct: number } | null;
  const changed = out.length > 0 || scale !== 1;

  const state = [out.length > 0 && `out=${out.join(",")}`, scale !== 1 && `load=${scale}`].filter(Boolean);
  const workbench = `/engineer/grid?${[caseId && `case=${caseId}`, ...state, balance && "balance=1"].filter(Boolean).join("&")}${own ? `#${own.fragment}` : ""}`;
  const frame = embedCode({ site, caseId, fragment: own?.fragment, title, query: state.join("&") });
  const small = placing.buses.length <= 40;
  const { dot } = placing;

  return (
    <figure className="network-sketch network-play" aria-label={`${title}, interactive`}>
      <svg viewBox={placing.viewBox} role="img" aria-label={`Diagram of the ${title}, arranged by a computer rather than by location. Buses are dots.`}>
        {placing.branches.map((b, i) => {
          const [p, q] = [at.get(b.from)!, at.get(b.to)!];
          const d = `M${p.x} ${p.y}L${q.x} ${q.y}`;
          const pct = solved?.branches?.[i]?.loading_percent;
          const kind = isOut(i + 1) ? "out" : (pct ?? 0) > 100 ? "over" : b.transformer ? "transformer" : "line";
          return (
            <g key={i} className="branch" onClick={() => toggle(i + 1)}>
              <title>{`${b.transformer ? "Transformer" : "Line"} ${i + 1}, ${name(i + 1)}${isOut(i + 1) ? ": out of service" : pct != null ? `: ${fmt(pct, 0)} % of its rating` : ""}`}</title>
              <path className={kind} d={d} strokeWidth={kind === "over" ? dot / 2.4 : b.transformer ? dot / 4 : dot / 5} strokeDasharray={kind === "out" ? `${dot / 2} ${dot / 1.5}` : undefined} />
              <path className="hit" d={d} strokeWidth={Math.max(18, dot)} />
            </g>
          );
        })}
        {placing.buses.map((b) => {
          const v = voltages.get(b.id);
          return (
            <g key={b.id}>
              <title>{`Bus ${b.id}${v !== undefined ? `: ${fmt(v, 3)} pu` : ""}`}</title>
              <circle className={outside(b.id) ? "outside" : b.generator ? "generator" : "bus"} cx={b.x} cy={b.y} r={(b.generator ? 0.75 : 0.5) * dot} />
              {small && (
                <text x={b.x} y={b.y - dot}>
                  {b.id}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      <figcaption>
        <NetworkKey />
        <span className="key over">overloaded, or voltage outside its limits</span>
      </figcaption>

      <div className="play-controls">
        <label htmlFor={`${id}load`}>Load</label>
        <input
          id={`${id}load`}
          type="range"
          min={LOAD_SCALE.min}
          max={LOAD_SCALE.max}
          step={0.01}
          value={scale}
          onChange={(e) => setScale(Number(e.target.value))}
          aria-valuetext={`${Math.round(scale * 100)} percent`}
        />
        <output htmlFor={`${id}load`}>{Math.round(scale * 100)} %</output>
        <select aria-label="Take a line out or put it back" value="" onChange={(e) => toggle(Number(e.target.value))}>
          <option value="">{out.length ? `Out: ${out.map(name).join(", ")}` : "Click a line to take it out, or choose"}</option>
          {placing.branches.map(
            (b, i) =>
              b.on && (
                <option key={i} value={i + 1} disabled={!out.includes(i + 1) && out.length >= MAX_OUTAGES}>
                  {`${out.includes(i + 1) ? "Put back" : "Take out"} ${i + 1}: ${name(i + 1)}`}
                </option>
              ),
          )}
        </select>
        <button
          type="button"
          disabled={!changed}
          onClick={() => {
            setOut([]);
            setScale(1);
          }}
        >
          Reset
        </button>
      </div>

      <dl className="live-readout" aria-live="polite">
        {error ? (
          <div className="live-error">{error}</div>
        ) : !result ? (
          <div>Solving…</div>
        ) : solved ? (
          <>
            <div>
              <dt>Load</dt>
              <dd>{fmt(solved.summary?.load_mw, powerDigits(solved.summary?.load_mw))} MW</dd>
            </div>
            <div>
              <dt>Losses</dt>
              <dd>{fmt(solved.summary?.branch_losses_mw, powerDigits(solved.summary?.load_mw) + 1)} MW</dd>
            </div>
            <div>
              <dt>Lowest voltage</dt>
              <dd>{lowest ? `${fmt(lowest.v, 3)} pu, bus ${lowest.bus}` : "–"}</dd>
            </div>
            <div>
              <dt>Heaviest branch</dt>
              <dd className={busiest && busiest.pct > 100 ? "low" : undefined}>{busiest ? `${fmt(busiest.pct, 0)} %, ${name(busiest.k)}` : "no ratings"}</dd>
            </div>
          </>
        ) : (
          <div className="live-error">
            {result.status === "not_converged" || result.status === "diverged"
              ? "No solution found: the network probably cannot carry this load. Lower it, or put a line back."
              : (result.validation?.find((v) => v.severity === "error")?.message ?? result.error?.message ?? "The network could not be solved.")}
          </div>
        )}
      </dl>

      {embedded ? (
        <p className="play-foot">
          <a href={workbench} target="_blank" rel="noopener">
            Open in OpenFlux
          </a>
          <span>
            {title}. AC power flow, solved in your browser.{" "}
            {caseId && <a href={`/engineer/networks/${caseId}`} target="_blank" rel="noopener">Data and licence</a>}
          </span>
        </p>
      ) : (
        <details className="play-embed">
          <summary>Put this on your own page</summary>
          <p>Paste this where your page or course system accepts HTML. It shows the network as you set it above, needs no account and sets no cookies.</p>
          <CopyCode label="the code">{frame}</CopyCode>
        </details>
      )}
    </figure>
  );
}
