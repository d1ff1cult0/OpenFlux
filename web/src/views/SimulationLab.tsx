"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { Chart } from "@/components/Chart";
import { DataTable, fmt } from "@/components/DataTable";
import { Figure, Placeholder } from "@/components/Figure";
import { PageHead } from "@/components/Shell";
import { download, engineVersion, solve, solveContinuation, solveMany } from "@/engine/client";
import type { CaseInfo, ContinuationResult, LoadingDirection, NetworkDoc, PowerFlowRequest, PowerFlowResult } from "@/engine/types";
import { MaximumLoading } from "./MaximumLoading";

type Kind = "n1" | "sweep" | "maxload";

interface ContingencyRow {
  branch: number;
  from: number;
  to: number;
  status: string;
  iterations: number | null;
  maxLoading: number | null;
  worstBranch: string | null;
  overloads: number;
  /** Overloads that are not present in the base case, or worsened by > 5 percentage points. */
  newOverloads: number;
  vmMin: number | null;
  vViolations: number;
  newVViolations: number;
  severity: number;
}

interface BaseState {
  loading: Map<number, number>;
  violated: Set<number>;
}
interface SweepRow {
  scale: number;
  status: string;
  loadMw: number | null;
  vmMin: number | null;
  vmMinBus: number | null;
  losses: number | null;
  overloads: number;
  iterations: number | null;
}

function violatedBuses(net: NetworkDoc, r: PowerFlowResult): Set<number> {
  const lim = new Map(net.buses.map((b) => [b.id, b]));
  return new Set(
    (r.buses ?? [])
      .filter((b) => {
        const x = lim.get(b.id);
        return x && ((x.vm_min_pu != null && b.vm_pu < x.vm_min_pu - 1e-9) || (x.vm_max_pu != null && b.vm_pu > x.vm_max_pu + 1e-9));
      })
      .map((b) => b.id),
  );
}

function baseState(net: NetworkDoc, r: PowerFlowResult): BaseState {
  return { loading: new Map((r.branches ?? []).map((b) => [b.index, b.loading_percent ?? 0])), violated: violatedBuses(net, r) };
}

function summarizeContingency(net: NetworkDoc, i: number, r: PowerFlowResult, base: BaseState): ContingencyRow {
  const br = net.branches[i];
  const ok = r.status === "converged";
  let worst: { l: number; name: string } | null = null;
  for (const b of r.branches ?? []) {
    if (b.loading_percent != null && (!worst || b.loading_percent > worst.l)) worst = { l: b.loading_percent, name: `${b.from}–${b.to}` };
  }
  const over = (r.branches ?? []).filter((b) => (b.loading_percent ?? 0) > 100);
  const overloads = over.length;
  const newOverloads = over.filter((b) => {
    const was = base.loading.get(b.index) ?? 0;
    return was <= 100 || (b.loading_percent ?? 0) > was + 5;
  }).length;
  const vset = ok ? violatedBuses(net, r) : new Set<number>();
  const vv = vset.size;
  const newVV = [...vset].filter((id) => !base.violated.has(id)).length;
  return {
    branch: i + 1,
    from: br.from,
    to: br.to,
    status: r.status,
    iterations: r.convergence?.iterations ?? null,
    maxLoading: ok ? (worst?.l ?? null) : null,
    worstBranch: ok ? (worst?.name ?? null) : null,
    overloads,
    newOverloads,
    vmMin: ok ? (r.summary?.vm_min_pu ?? null) : null,
    vViolations: vv,
    newVViolations: newVV,
    // No solution ranks first; then new violations, then the worst loading.
    severity: ok ? newOverloads * 1000 + newVV * 500 + (worst?.l ?? 0) : 1e9,
  };
}

export function SimulationLabView() {
  const [cases, setCases] = useState<CaseInfo[]>([]);
  const [caseId, setCaseId] = useState("pglib_case118_ieee");
  const [net, setNet] = useState<NetworkDoc | null>(null);
  const [kind, setKind] = useState<Kind>("n1");
  const [method, setMethod] = useState<"ac" | "dc">("ac");
  const [step, setStep] = useState(0.05);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [n1, setN1] = useState<ContingencyRow[] | null>(null);
  const [base, setBase] = useState<PowerFlowResult | null>(null);
  const [sweep, setSweep] = useState<SweepRow[] | null>(null);
  const [direction, setDirection] = useState<LoadingDirection>("load_and_generation");
  const [curve, setCurve] = useState<ContinuationResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [runMeta, setRunMeta] = useState<{ started: string; ms: number; engine: string } | null>(null);
  const cancel = useRef(false);

  useEffect(() => {
    fetch("/cases/index.json").then((r) => r.json()).then((d) => setCases(d.cases));
  }, []);
  const chooseCase = (id: string) => {
    if (id === caseId) return;
    setError(null);
    setCaseId(id);
    setNet(null);
    setN1(null);
    setSweep(null);
    setCurve(null);
    setBase(null);
    setProgress(null);
  };
  useEffect(() => {
    // A slow answer for a case that is no longer selected must not replace the network.
    const stale = new AbortController();
    fetch(`/cases/${caseId}.json`, { signal: stale.signal })
      .then((r) => r.json())
      .then(setNet)
      .catch((e) => {
        if (!stale.signal.aborted) setError(e.message);
      });
    return () => stale.abort();
  }, [caseId]);

  const info = cases.find((c) => c.id === caseId);
  const running = progress !== null && progress.done < progress.total;

  const run = async () => {
    if (!net) return;
    cancel.current = false;
    setError(null);
    const t0 = performance.now();
    const started = new Date().toISOString();
    const engine = await engineVersion().catch(() => "unknown");
    try {
      if (kind === "maxload") {
        setCurve(null);
        setProgress({ done: 0, total: 1 });
        const { result } = await solveContinuation({ network: net, direction });
        if (result.status !== "converged") throw new Error(`no maximum loading found (${result.status.replaceAll("_", " ")}): ${result.error?.message ?? "no details"}`);
        setCurve(result);
      } else if (kind === "n1") {
        setN1(null);
        const b = await solve({ network: net, method });
        setBase(b.result);
        if (b.result.status !== "converged") throw new Error(`base case does not converge (${b.result.status}); contingency screening needs a solved base case`);
        const bs = baseState(net, b.result);
        const idx = net.branches.map((br, i) => (br.in_service !== false ? i : -1)).filter((i) => i >= 0);
        const rows: ContingencyRow[] = [];
        setProgress({ done: 0, total: idx.length });
        const BATCH = net.buses.length > 1000 ? 8 : 40;
        for (let k = 0; k < idx.length && !cancel.current; k += BATCH) {
          const chunk = idx.slice(k, k + BATCH);
          const reqs: PowerFlowRequest[] = chunk.map((i) => {
            const n = structuredClone(net);
            n.branches[i].in_service = false;
            return { network: n, method };
          });
          const { result } = await solveMany(reqs);
          result.forEach((r, j) => rows.push(summarizeContingency(net, chunk[j], r, bs)));
          setProgress({ done: Math.min(idx.length, k + BATCH), total: idx.length });
          setN1([...rows]);
        }
      } else {
        setSweep(null);
        const rows: SweepRow[] = [];
        const maxSteps = Math.ceil(3 / step);
        setProgress({ done: 0, total: maxSteps });
        let prev: PowerFlowResult | null = null;
        for (let s = 0; s <= maxSteps && !cancel.current; s++) {
          const scale = +(1 + s * step).toFixed(4);
          const n = structuredClone(net);
          for (const l of n.loads) {
            l.p_mw *= scale;
            if (l.q_mvar !== undefined) l.q_mvar *= scale;
          }
          // Scale dispatchable generation with load so the slack does not absorb everything.
          for (const g of n.generators) if (g.p_mw !== undefined) g.p_mw *= scale;
          const { result: r } = await solve({ network: n, method });
          const ok = r.status === "converged";
          let vminBus: number | null = null;
          if (ok) vminBus = (r.buses ?? []).reduce((m, b) => (m === null || b.vm_pu < m.vm_pu ? b : m), null as null | { id: number; vm_pu: number })?.id ?? null;
          rows.push({
            scale,
            status: r.status,
            loadMw: r.summary?.load_mw ?? null,
            vmMin: ok ? (r.summary?.vm_min_pu ?? null) : null,
            vmMinBus: vminBus,
            losses: ok ? (r.summary?.branch_losses_mw ?? null) : null,
            overloads: ok ? (r.summary?.overloaded_branches ?? 0) : 0,
            iterations: r.convergence?.iterations ?? null,
          });
          setSweep([...rows]);
          setProgress({ done: s + 1, total: maxSteps });
          if (!ok) break;
          prev = r;
        }
        setBase(prev);
        setProgress({ done: maxSteps, total: maxSteps });
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setProgress((p) => (p ? { done: p.total, total: p.total } : p));
      setRunMeta({ started, ms: performance.now() - t0, engine });
    }
  };

  const exportExperiment = () => {
    if (!net) return;
    const reproducibility = kind === "maxload" ? curve?.reproducibility : base?.reproducibility;
    download(`openflux-${{ n1: "n-1", sweep: "loadability", maxload: "maximum-loading" }[kind]}-${caseId}.json`, {
      format: "openflux.experiment/v0",
      experiment: { n1: "n-1-branch-contingency-screening", sweep: "load-scaling-sweep", maxload: "maximum-loading" }[kind],
      created_at: runMeta?.started,
      engine: { name: "openflux", version: runMeta?.engine, runtime: "wasm32 (browser)" },
      case: info ? { id: info.id, name: info.name, source: info.source, license: info.license } : { id: caseId },
      network_hash: reproducibility?.network_hash,
      parameters:
        kind === "maxload"
          ? { method: curve?.method, direction: curve?.direction, solver_options: reproducibility?.options }
          : kind === "n1"
            ? { method, outages: "each in-service branch, one at a time", solver_options: reproducibility?.options }
            : { method, step, scaling: "all loads (P and Q) and generator P setpoints scaled by the same factor", solver_options: reproducibility?.options },
      results: kind === "maxload" ? { summary: curve?.summary, buses: curve?.buses, curve: curve?.curve } : kind === "n1" ? n1 : sweep,
      runtime_ms: runMeta?.ms,
      reproduce: "Load the case in the OpenFlux Simulation Lab with the same parameters, or replay with the openflux CLI.",
    });
  };

  const n1Option = useMemo(() => {
    if (!n1?.length) return null;
    const top = [...n1].sort((a, b) => b.severity - a.severity).slice(0, 25);
    return {
      grid: { left: 70, right: 20, top: 10, bottom: 30 },
      tooltip: { trigger: "axis", axisPointer: { type: "shadow" } },
      xAxis: { type: "value", name: "max branch loading (%)", nameLocation: "middle", nameGap: 22 },
      yAxis: { type: "category", data: top.map((r) => `${r.from}–${r.to}`), inverse: true, axisLabel: { fontFamily: "IBM Plex Mono", fontSize: 10 } },
      series: [
        {
          type: "bar",
          barWidth: "65%",
          data: top.map((r) => ({
            value: r.status === "converged" ? r.maxLoading : 0,
            itemStyle: { color: r.status !== "converged" ? "#5b5f66" : (r.maxLoading ?? 0) > 100 ? "#b3261e" : (r.maxLoading ?? 0) > 90 ? "#d9772b" : "#a9a9a1" },
            label: r.status !== "converged" ? { show: true, position: "insideLeft", formatter: r.status.replace("_", " "), color: "#fff", fontSize: 10 } : undefined,
          })),
          markLine: { symbol: "none", silent: true, label: { show: false }, lineStyle: { color: "#b3261e", type: "dashed" }, data: [{ xAxis: 100 }] },
        },
      ],
    };
  }, [n1]);

  const sweepOption = useMemo(() => {
    if (!sweep?.length) return null;
    const ok = sweep.filter((r) => r.status === "converged");
    return {
      grid: { left: 60, right: 60, top: 34, bottom: 40 },
      legend: { top: 0, left: 0 },
      tooltip: { trigger: "axis" },
      xAxis: { type: "value", name: "total load (MW)", nameLocation: "middle", nameGap: 26, scale: true },
      yAxis: [
        { type: "value", name: "min voltage (pu)", scale: true, nameLocation: "middle", nameGap: 44 },
        { type: "value", name: "losses (MW)", scale: true, nameLocation: "middle", nameGap: 44, splitLine: { show: false } },
      ],
      series: [
        { name: "lowest bus voltage", type: "line", symbol: "circle", symbolSize: 5, color: "#0d5ea6", data: ok.map((r) => [r.loadMw, r.vmMin]) },
        { name: "branch losses", type: "line", yAxisIndex: 1, symbol: "none", color: "#d9853b", lineStyle: { type: "dashed" }, data: ok.map((r) => [r.loadMw, r.losses]) },
      ],
    };
  }, [sweep]);

  const n1Stats = n1 && {
    total: n1.length,
    secure: n1.filter((r) => r.status === "converged" && r.newOverloads === 0 && r.newVViolations === 0).length,
    failed: n1.filter((r) => r.status !== "converged").length,
  };
  const lastOk = sweep?.filter((r) => r.status === "converged").at(-1);

  return (
    <>
      <PageHead
        title="Simulation lab"
        lead={
          <>
            Experiments on a network, computed in your browser by the OpenFlux engine and exported as a self-describing, reproducible JSON record. The power-flow
            equations behind them are explained in the lesson <Link href="/learn/power-flow-fundamentals/power-flow">Power flow</Link>.
          </>
        }
      />
      <div className="toolbar">
        <div className="tool-group">
          <label htmlFor="lab-case">Network</label>
          <select id="lab-case" value={caseId} onChange={(e) => chooseCase(e.target.value)} disabled={running} style={{ maxWidth: 300 }}>
            {cases.map((c) => (
              <option key={c.id} value={c.id}>
                {c.description ?? c.name} · {c.buses} buses
              </option>
            ))}
          </select>
        </div>
        <div className="sep" />
        <div className="tool-group">
          <label>Experiment</label>
          <div className="segmented" role="group" aria-label="Experiment">
            <button aria-pressed={kind === "n1"} onClick={() => setKind("n1")} disabled={running}>N-1 contingencies</button>
            <button aria-pressed={kind === "sweep"} onClick={() => setKind("sweep")} disabled={running}>Load scaling</button>
            <button aria-pressed={kind === "maxload"} onClick={() => setKind("maxload")} disabled={running}>Maximum loading</button>
          </div>
        </div>
        {kind === "maxload" ? (
          <div className="tool-group">
            <label>What grows</label>
            <div className="segmented" role="group" aria-label="What grows">
              <button aria-pressed={direction === "load_and_generation"} onClick={() => setDirection("load_and_generation")} disabled={running}>Load and generation</button>
              <button aria-pressed={direction === "load_only"} onClick={() => setDirection("load_only")} disabled={running}>Load only</button>
            </div>
          </div>
        ) : (
          <div className="tool-group">
            <label>Method</label>
            <div className="segmented" role="group" aria-label="Method">
              <button aria-pressed={method === "ac"} onClick={() => setMethod("ac")} disabled={running}>AC</button>
              <button aria-pressed={method === "dc"} onClick={() => setMethod("dc")} disabled={running}>DC</button>
            </div>
          </div>
        )}
        {kind === "sweep" && (
          <div className="tool-group">
            <label htmlFor="step">Step</label>
            <input id="step" type="number" min={0.005} max={0.5} step={0.005} value={step} onChange={(e) => setStep(Math.max(0.005, Number(e.target.value)))} disabled={running} />
          </div>
        )}
        <div className="tool-group" style={{ marginLeft: "auto" }}>
          {running && kind !== "maxload" ? (
            <button onClick={() => (cancel.current = true)}>Cancel</button>
          ) : (
            <button className="primary" onClick={run} disabled={!net || running}>Run experiment</button>
          )}
          <button onClick={exportExperiment} disabled={running || !(kind === "maxload" ? curve : kind === "n1" ? n1?.length : sweep?.length)}>Export</button>
        </div>
      </div>
      <div className="content">
        {error && <div className="notice bad" role="alert">{error}</div>}
        <span className="sr-only" role="status">
          {running ? "Running experiment" : progress && runMeta ? `Experiment finished: ${progress.done} of ${progress.total} runs completed.` : ""}
        </span>
        {progress && (
          <div style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 12, color: "var(--text-2)" }}>
            <div
              role="progressbar"
              aria-label="Experiment progress"
              aria-valuemin={0}
              aria-valuemax={progress.total}
              aria-valuenow={progress.done}
              style={{ flex: 1, height: 4, background: "var(--rule)" }}
            >
              <div style={{ width: `${(100 * progress.done) / Math.max(1, progress.total)}%`, height: 4, background: "var(--accent)" }} />
            </div>
            <span className="mono">
              {progress.done}/{progress.total}
              {runMeta && !running ? ` · ${(runMeta.ms / 1000).toFixed(2)} s · engine ${runMeta.engine} (WASM)` : ""}
            </span>
          </div>
        )}
        {kind === "n1" && (
          <>
            <div className="grid cols-main-side" style={{ gridTemplateColumns: "minmax(0,1fr) minmax(0,1fr)" }}>
              <Figure
                title="N-1 branch contingency screening"
                sub="each in-service branch taken out of service in turn"
                foot={<span>A contingency counts as secure when the power flow converges and causes no new violations relative to the base case: no branch above rating A that was within rating before (or worsened by more than 5 percentage points) and no new voltage-limit violation. &ldquo;Invalid network&rdquo; usually means the outage islands part of the grid without a slack bus. No remedial actions are modelled; generator Q limits are not enforced.</span>}
              >
                {n1Stats ? (
                  <div className="readings">
                    <div className="reading"><span className="k">Contingencies</span><span className="v">{n1Stats.total}</span></div>
                    <div className="reading"><span className="k">Secure</span><span className="v" style={{ color: "var(--ok)" }}>{n1Stats.secure}</span></div>
                    <div className="reading"><span className="k">Insecure</span><span className="v" style={{ color: "var(--bad)" }}>{n1Stats.total - n1Stats.secure - n1Stats.failed}</span></div>
                    <div className="reading"><span className="k">No solution</span><span className="v">{n1Stats.failed}</span></div>
                    {base?.summary && <div className="reading"><span className="k">Base-case overloads</span><span className="v">{base.summary.overloaded_branches}</span></div>}
                  </div>
                ) : (
                  <Placeholder>Choose a network and run the experiment. The IEEE 118-bus case takes about a second.</Placeholder>
                )}
                {n1Option && <Chart option={n1Option} height={460} ariaLabel="Worst contingencies ranked by maximum branch loading" table={false} />}
              </Figure>
              <Figure title="Contingency results" sub="sorted by severity">
                {n1 ? (
                  <DataTable<ContingencyRow>
                    rows={n1}
                    rowKey={(r) => String(r.branch)}
                    initialSort={{ key: "sev", dir: "desc" }}
                    filterPlaceholder="Filter"
                    maxHeight={560}
                    columns={[
                      { key: "br", label: "Outage", value: (r) => `${r.from}–${r.to}`, title: "branch taken out of service" },
                      { key: "st", label: "Status", value: (r) => r.status, format: (v) => <span className="status" style={{ color: v === "converged" ? "var(--ok)" : "var(--bad)" }}>{String(v).replace("_", " ")}</span> },
                      { key: "ml", label: "Max load %", align: "r", value: (r) => r.maxLoading, format: (v) => fmt(v as number | null, 0), className: (r) => ((r.maxLoading ?? 0) > 100 ? "bad" : undefined) },
                      { key: "wb", label: "on branch", value: (r) => r.worstBranch },
                      { key: "nov", label: "New overloads", align: "r", value: (r) => r.newOverloads, className: (r) => (r.newOverloads ? "bad" : undefined) },
                      { key: "ov", label: "All", align: "r", value: (r) => r.overloads },
                      { key: "vm", label: "V min", align: "r", value: (r) => r.vmMin, format: (v) => (v === null ? "–" : (v as number).toFixed(3)) },
                      { key: "vv", label: "New V viol.", align: "r", value: (r) => r.newVViolations, className: (r) => (r.newVViolations ? "bad" : undefined) },
                      { key: "sev", label: "Severity", align: "r", value: (r) => r.severity, format: (v) => ((v as number) >= 1e9 ? "∞" : fmt(v as number, 0)) },
                    ]}
                  />
                ) : (
                  <Placeholder>No results yet</Placeholder>
                )}
              </Figure>
            </div>
          </>
        )}
        {kind === "maxload" && <MaximumLoading net={net} result={curve} />}
        {kind === "sweep" && (
          <div className="grid cols-main-side" style={{ gridTemplateColumns: "minmax(0,1.3fr) minmax(0,1fr)" }}>
            <Figure
              title="Load scaling: voltage versus total load"
              sub="loads and generator setpoints scaled together"
              foot={<span>The sweep stops at the first scale where Newton–Raphson fails. Plain Newton–Raphson cannot pass the nose of the PV curve, so the last converged point is a lower bound on loadability; the &ldquo;Maximum loading&rdquo; experiment finds the limit itself.</span>}
            >
              {lastOk && (
                <div className="readings">
                  <div className="reading"><span className="k">Last converged scale</span><span className="v">{lastOk.scale.toFixed(3)}</span></div>
                  <div className="reading"><span className="k">Load</span><span className="v">{fmt(lastOk.loadMw, 0)}<small>MW</small></span></div>
                  <div className="reading"><span className="k">Lowest voltage</span><span className="v">{lastOk.vmMin?.toFixed(3)}<small>pu at bus {lastOk.vmMinBus}</small></span></div>
                </div>
              )}
              {sweepOption ? <Chart option={sweepOption} height={380} ariaLabel="Minimum voltage and losses versus total load" table={false} /> : <Placeholder>Run the experiment to trace the curve.</Placeholder>}
            </Figure>
            <Figure title="Sweep steps">
              {sweep ? (
                <DataTable<SweepRow>
                  rows={sweep}
                  rowKey={(r) => String(r.scale)}
                  initialSort={{ key: "s", dir: "asc" }}
                  maxHeight={480}
                  columns={[
                    { key: "s", label: "Scale", align: "r", value: (r) => r.scale, format: (v) => (v as number).toFixed(3) },
                    { key: "st", label: "Status", value: (r) => r.status, format: (v) => <span className="status" style={{ color: v === "converged" ? "var(--ok)" : "var(--bad)" }}>{String(v).replace("_", " ")}</span> },
                    { key: "l", label: "Load MW", align: "r", value: (r) => r.loadMw, format: (v) => fmt(v as number | null, 0) },
                    { key: "v", label: "V min", align: "r", value: (r) => r.vmMin, format: (v) => (v === null ? "–" : (v as number).toFixed(4)) },
                    { key: "o", label: "Overloads", align: "r", value: (r) => r.overloads },
                    { key: "i", label: "Iter.", align: "r", value: (r) => r.iterations },
                  ]}
                />
              ) : (
                <Placeholder>No results yet</Placeholder>
              )}
            </Figure>
          </div>
        )}
      </div>
    </>
  );
}
