"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { Chart } from "@/components/Chart";
import { loadEcharts } from "@/components/loadEcharts";
import { useKeptFocus } from "@/components/useKeptFocus";
import { DataTable, fmt } from "@/components/DataTable";
import { Figure } from "@/components/Figure";
import { DispatchNotice } from "@/components/DispatchNotice";
import { ImportNotes } from "@/components/ImportNotes";
import { MissingNetwork } from "@/components/MissingNetwork";
import { PageHead } from "@/components/Shell";
import { balanceGeneration, connectionCapacity, download, engineVersion, NETWORK_FILES, readNetworkFile, readText, screenOutages, solve, solveContinuation, solveSeries } from "@/engine/client";
import { packPlaces } from "@/engine/sharedNetwork";
import { connectable, effort, MAX_EFFORT } from "@/engine/capacity";
import { COUNTRIES, countryName, fetchCountryLoad, monthName, pastMonths, type CountryMonth } from "@/engine/countryLoad";
import { current, LAB_CASE, isChanged, keep, kept, refQuery, remember, type NetworkRef } from "@/engine/current";
import { setPoints } from "@/engine/dispatch";
import { applyChanges, scaleLoads } from "@/engine/gridLink";
import { EXPERIMENTS, labQuery, OVERLOAD, parseLabQuery, ratingsOf, unrated, type Connect, type Experiment } from "@/engine/lab";
import { besidesOriginal, ORIGINAL_CASES } from "@/engine/originalCases";
import { bySeverity, ELEMENTS, isQuick, outageList, pairCount, summarize, type Elements } from "@/engine/screening";
import type { CapacityResult, CapacityRow, CaseInfo, ContinuationResult, LoadingDirection, NetworkDoc, NetworkLimits, OutageRow, PowerFlowResult, Rating, Reproducibility, SeriesRequest } from "@/engine/types";
import { bySeverity as byStepSeverity, exampleYear, finished, join, stepCount, summarize as summarizeSeries, type Profile, type SeriesRun } from "@/engine/series";
import { LoadProfile } from "./LoadProfile";
import { BeforeRun } from "./BeforeRun";
import { MaximumLoading } from "./MaximumLoading";
import { ConnectionCapacity } from "./ConnectionCapacity";
import { OutageScreening } from "./OutageScreening";

/** Pairs grow with the square of the network; beyond this many a browser tab is the wrong tool. */
const MAX_PAIRS = 100_000;

interface Screening {
  base: NetworkLimits;
  rows: OutageRow[];
  reproducibility?: Reproducibility;
  /** What was screened. */
  network: NetworkDoc;
  method: "ac" | "dc";
  overload: number;
  rating: Rating;
  elements: Elements;
  qLimits: boolean;
}

/** What `caseId` is for a network that the tab keeps (engine/current.ts). */
const KEPT = "upload:kept";

/** Shows the results of a long study every half second: sooner, the rows would only jump. `end` shows the rest, also after Cancel. */
function pace() {
  let last = performance.now();
  let waiting: (() => void) | null = null;
  return {
    show(results: () => void) {
      waiting = results;
      if (performance.now() - last > 500) this.end();
    },
    end() {
      waiting?.();
      waiting = null;
      last = performance.now();
    },
  };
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

/** The address can hold a complete experiment. `run=1` starts it (engine/lab.ts), and `run=quick` only if it takes a moment. */
const SECURITY: [string, string] = ["/learn/power-flow-fundamentals/security", "security and voltage collapse"];
const PV_CURVE: [string, string] = ["/learn/guides/pv-curve", "PV curves in Python"];
/** The theory of each experiment, and the same in Python. */
const READING: Record<Experiment, [string, string][]> = {
  "n-1": [SECURITY, ["/learn/guides/n-1-python", "N-1 analysis in Python"]],
  "n-2": [SECURITY, ["/learn/guides/n-1-python", "outages in Python"]],
  capacity: [["/learn/guides/hosting-capacity", "hosting capacity"], ["/learn/guides/connection-capacity", "connection capacity"]],
  "load-scaling": [SECURITY, PV_CURVE],
  "maximum-loading": [SECURITY, ["/engineer/pv-curve", "the PV curve of one line, by hand"], PV_CURVE],
  "load-profile": [["/learn/power-flow-fundamentals/year-of-operation", "a year of operation"], ["/learn/guides/pandapower-time-series", "time series in Python"]],
};

export function SimulationLabView() {
  // Not from the server: for the Back button it has the address before `run` changed it.
  const address = useSearchParams();
  const [{ initial, autoRun, ifQuick, first }] = useState(() => {
    const asked = parseLabQuery((name) => address.get(name) ?? undefined);
    // Who comes here for the first time sees a finished study, with generation that covers the load.
    const first = address.size === 0;
    return { initial: first ? { ...asked, balance: true } : asked, autoRun: first || ["1", "quick"].includes(address.get("run") ?? ""), ifQuick: address.get("run") === "quick", first };
  });
  const [cases, setCases] = useState<CaseInfo[]>([]);
  const [caseId, setCaseId] = useState(initial.from ? KEPT : (initial.caseId ?? LAB_CASE));
  /** Id of the network in this tab, if it is not a library case. */
  const [from, setFrom] = useState(initial.from);
  /** What was changed about the network in the workbench. */
  const [changes, setChanges] = useState<NetworkRef>({ add: initial.add, set: initial.set, loadScale: initial.loadScale });
  const [missing, setMissing] = useState(false);
  const [net, setNet] = useState<NetworkDoc | null>(null);
  const [kind, setKind] = useState<Experiment>(initial.experiment ?? "n-1");
  const [method, setMethod] = useState<"ac" | "dc">(initial.method ?? "ac");
  const [step, setStep] = useState(initial.step ?? 0.05);
  const [overload, setOverload] = useState(initial.overload ?? 100);
  const [chosenRating, setRating] = useState<Rating>(initial.rating ?? "a");
  const ratings = useMemo(() => ratingsOf(net), [net]);
  const noRating = useMemo(() => unrated(net), [net]);
  const rating = ratings.includes(chosenRating) ? chosenRating : "a";
  const [elements, setElements] = useState<Elements>(initial.elements ?? "branches");
  const [balance, setBalance] = useState(initial.balance ?? false);
  const [qLimits, setQLimits] = useState(initial.qLimits ?? false);
  const [connect, setConnect] = useState<Connect>(initial.connect ?? "generation");
  const [secure, setSecure] = useState(initial.secure ?? false);
  const [room, setRoom] = useState<{ result: CapacityResult; network: NetworkDoc } | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  /** The first experiment waits for the engine, which takes seconds on a slow connection. */
  const [starting, setStarting] = useState(false);
  /** The experiment that the address asks for still has to begin. */
  const [awaited, setAwaited] = useState(autoRun);
  const [allControls, setAllControls] = useState(false);
  const [screening, setScreening] = useState<Record<"n-1" | "n-2", Screening | null>>({ "n-1": null, "n-2": null });
  const [base, setBase] = useState<PowerFlowResult | null>(null);
  const [sweep, setSweep] = useState<SweepRow[] | null>(null);
  const [direction, setDirection] = useState<LoadingDirection>(initial.direction ?? "load_and_generation");
  const [curve, setCurve] = useState<ContinuationResult | null>(null);
  /** An imported profile; without one the load of a country, or else the example year. */
  const [profile, setProfile] = useState<Profile | null>(null);
  const [country, setCountry] = useState<CountryMonth | null>(initial.load ?? null);
  const [follow, setFollow] = useState(initial.follow ?? true);
  const [series, setSeries] = useState<{ run: SeriesRun; request: SeriesRequest; profile: Profile } | null>(null);
  const [months] = useState(() => pastMonths(Date.now(), 24));
  const profileInput = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [importNotes, setImportNotes] = useState<string[]>([]);
  const [runMeta, setRunMeta] = useState<{ started: string; ms: number; engine: string; stopped: boolean } | null>(null);
  const [linkNote, setLinkNote] = useState<string | null>(null);
  const cancel = useRef<AbortController | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const uploaded = caseId.startsWith("upload:");
  /** What the list calls a network that is not in the library. */
  const fileName = caseId === KEPT ? `${net?.name ?? "network"}${isChanged(changes) ? " (changed)" : ""}` : caseId.slice("upload:".length);
  /** The network in an address; null for a file that is too large to keep. */
  const ref = useMemo<NetworkRef | null>(() => (uploaded ? (from ? { ...changes, from } : null) : { ...changes, caseId }), [uploaded, from, changes, caseId]);
  const query = () => labQuery({ ...(ref ?? { caseId }), experiment: kind, method, direction, step, connect, secure, overload, rating, elements, qLimits, follow, load: country, balance });

  useEffect(() => {
    fetch("/cases/index.json").then((r) => r.json()).then((d) => setCases(d.cases));
  }, []);
  const clearResults = () => {
    setScreening({ "n-1": null, "n-2": null });
    setSweep(null);
    setCurve(null);
    setRoom(null);
    setSeries(null);
    setBase(null);
    setProgress(null);
    setError(null);
  };
  /** Whether the settings are still those that a first visit starts with. */
  const greeting = useRef(first);
  /** Without a network in the address, the one that was open last in this tab. */
  const resume = useRef(!initial.from && !initial.caseId);
  const chooseCase = (id: string, doc: NetworkDoc | null = null) => {
    // The last network of this tab may still be on its way; a new address stops that.
    const resuming = resume.current;
    resume.current = false;
    if (id === caseId && !doc && !isChanged(changes) && !resuming) return;
    // The address may hold a link to an experiment on the other network.
    if (window.location.search || resuming) window.history.replaceState(null, "", window.location.pathname);
    start.current = false;
    setAwaited(false);
    // The study that a first visit starts with may still run; its balanced generation was for that one.
    cancel.current?.abort();
    if (greeting.current) setBalance(false);
    greeting.current = false;
    setMissing(false);
    setChanges({});
    setFrom(undefined);
    setError(null);
    setImportNotes([]);
    setLinkNote(null);
    setCaseId(id);
    setNet(doc);
    clearResults();
  };
  // A link that asks for it starts its experiment once the network is there.
  const start = useRef(autoRun);
  const router = useRouter();
  useEffect(() => {
    if (resume.current) {
      const last = current(LAB_CASE);
      if (last) {
        const settings = new URLSearchParams(window.location.search).toString();
        // Like a first visit, a plain link to the lab shows a finished study: of the network that is open.
        router.replace(`/engineer/lab?${refQuery(last, "scale")}&${settings || "run=quick"}`);
        return;
      }
      resume.current = false;
    }
    const change = (doc: NetworkDoc) => {
      applyChanges(doc, changes);
      if (changes.loadScale) scaleLoads(doc, changes.loadScale);
      return doc;
    };
    if (caseId === KEPT) {
      Promise.resolve()
        .then(() => kept(from!))
        .catch(() => null)
        .then((k) => {
          if (k) {
            setNet(change(k.network));
            setImportNotes(k.notes);
            return;
          }
          window.history.replaceState(null, "", window.location.pathname);
          setMissing(true);
          setChanges({});
          setFrom(undefined);
          setCaseId(LAB_CASE);
        });
      return;
    }
    if (uploaded) return;
    // A slow answer for a case that is no longer selected must not replace the network.
    const stale = new AbortController();
    fetch(`/cases/${caseId}.json`, { signal: stale.signal })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`no case named ${caseId} in the library`))))
      .then((doc: NetworkDoc) => setNet(change(doc)))
      .catch((e) => {
        if (!stale.signal.aborted) setError(e.message);
      });
    return () => stale.abort();
  }, [caseId, uploaded, from, changes, router]);
  useEffect(() => {
    if (net && ref) remember(ref);
  }, [net, ref]);

  /** Other changes to the library case: what the original set points or none make of it. */
  const change = (to: NetworkRef) => {
    clearResults();
    setLinkNote(null);
    setNet(null);
    setChanges(to);
  };

  const onUpload = async (file: File) => {
    try {
      const { network, notes, layout } = await readNetworkFile(file);
      chooseCase(`upload:${file.name}`, network);
      setImportNotes(notes);
      try {
        setFrom(keep({ network, notes, places: layout ? packPlaces(layout, network) : undefined }));
      } catch {
        // Too large to keep in the tab: it stays here only.
      }
    } catch (e) {
      setError(`import ${file.name}: ${(e as Error).message}`);
    }
  };

  const onProfile = async (file: File) => {
    try {
      const csv = await readText(file);
      if (!stepCount(csv)) throw new Error("there is no line after the header");
      clearResults();
      setLinkNote(null);
      setProfile({ name: file.name, csv, status: "imported" });
    } catch (e) {
      setError(`import ${file.name}: ${(e as Error).message}`);
    }
  };

  const info = cases.find((c) => c.id === caseId);
  const running = starting || (progress !== null && progress.done < progress.total);
  const pairs = net ? pairCount(net) : 0;
  const tooMuch = !!net && kind === "capacity" && effort(net, net.buses.length, secure) > MAX_EFFORT;
  const hasResult = kind === "capacity" ? !!room?.result.buses?.length : kind === "maximum-loading" ? curve !== null : kind === "load-profile" ? series !== null : kind === "load-scaling" ? !!sweep?.length : !!screening[kind]?.rows.length;

  const outages = kind === "n-1" || kind === "n-2";
  /** The settings that a phone hides, in words. */
  const settings = [
    (outages || kind === "load-scaling") && method.toUpperCase(),
    kind === "n-1" && (elements === "all" ? "lines, transformers and generators" : ELEMENTS[elements].toLowerCase()),
    kind === "load-scaling" && `steps of ${fmt(100 * step, step < 0.01 ? 1 : 0)} %`,
    outages && `overload above ${overload}\u00a0%`,
    (outages || (kind === "capacity" && secure)) && ratings.length > 1 && rating !== "a" && `rating ${rating.toUpperCase()}`,
    outages && method === "ac" && qLimits && "Q limits",
    balance ? "generation balanced" : "generation as it is",
  ].filter(Boolean).join(", ");

  /** An experiment runs, or is about to, and there is nothing to show yet. */
  const toCome = (awaited || running) && !hasResult && !error;

  const run = async (balanced = balance) => {
    if (!net) return;
    const control = new AbortController();
    cancel.current = control;
    setError(null);
    // The results have charts.
    loadEcharts().catch(() => {});
    // So that Back and a reload come to the same experiment.
    if (ref && !(kind === "load-profile" && profile)) window.history.replaceState(null, "", `/engineer/lab?${query()}&run=1`);
    const t0 = performance.now();
    const started = new Date().toISOString();
    setStarting(true);
    const engine = await engineVersion().catch(() => "unknown");
    setStarting(false);
    if (control.signal.aborted) return;
    setProgress({ done: 0, total: 1 });
    try {
      const network = balanced ? await balanceGeneration(net) : net;
      if (kind === "maximum-loading") {
        setCurve(null);
        setProgress({ done: 0, total: 1 });
        const { result } = await solveContinuation({ network, direction });
        if (result.status !== "converged") throw new Error(`no maximum loading found (${result.status.replaceAll("_", " ")}): ${result.error?.message ?? "no details"}`);
        setCurve(result);
        setProgress({ done: 1, total: 1 });
      } else if (kind === "capacity") {
        setRoom(null);
        const buses = connectable(network);
        const rows: CapacityRow[] = [];
        const results = pace();
        setProgress({ done: 0, total: buses.length });
        // With the loads scaled down, still up to the load of the network itself.
        const most = changes.loadScale && changes.loadScale < 1 ? setPoints(network).load / changes.loadScale : undefined;
        await connectionCapacity(
          { network, direction: connect, ...(most && { max_mw: most }), outages: secure ? "branches" : "none", outage_rating: secure ? rating : "a", buses },
          (part) => {
            rows.push(...(part.buses ?? []));
            results.show(() => setRoom({ result: { ...part, buses: [...rows] }, network }));
            setProgress({ done: rows.length, total: buses.length });
          },
          control.signal,
        );
        results.end();
      } else if (kind === "load-profile") {
        setSeries(null);
        const used = profile ?? (country ? await fetchCountryLoad(country, control.signal) : exampleYear());
        const { csv } = used;
        const request: SeriesRequest = { network, profile: csv, generation_follows_load: follow };
        const total = stepCount(csv);
        let parts: SeriesRun | null = null;
        setProgress({ done: 0, total });
        await solveSeries(
          request,
          total,
          (part) => {
            parts = join(parts, part);
            setProgress({ done: parts.steps.length, total });
          },
          control.signal,
        );
        if (parts) setSeries({ run: finished(parts), request, profile: used });
      } else if (kind === "n-1" || kind === "n-2") {
        setScreening((all) => ({ ...all, [kind]: null }));
        const outages = outageList(net, kind === "n-1" ? 1 : 2, elements);
        const rows: OutageRow[] = [];
        const results = pace();
        setProgress({ done: 0, total: outages.length });
        await screenOutages(
          { network, method, outages, overload_percent: overload, outage_rating: rating, options: { enforce_q_limits: method === "ac" && qLimits } },
          (part) => {
            rows.push(...(part.outages ?? []));
            results.show(() => setScreening((all) => ({ ...all, [kind]: { base: part.base!, rows: [...rows], reproducibility: part.reproducibility, network, method, overload, rating, elements, qLimits } })));
            setProgress({ done: rows.length, total: outages.length });
          },
          control.signal,
        );
        results.end();
      } else {
        setSweep(null);
        const rows: SweepRow[] = [];
        const maxSteps = Math.ceil(3 / step);
        setProgress({ done: 0, total: maxSteps });
        let prev: PowerFlowResult | null = null;
        for (let s = 0; s <= maxSteps && !control.signal.aborted; s++) {
          const scale = +(1 + s * step).toFixed(4);
          const n = structuredClone(network);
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
      }
    } catch (e) {
      setError((e as Error).message.replace(/\d+\.\d{4,}/g, (x) => Number(x).toFixed(3)));
      setProgress(null);
    } finally {
      // What was done: a sweep ends at the first failure, and Cancel ends the others early.
      setProgress((p) => (p?.done ? { done: p.done, total: p.done } : null));
      setRunMeta({ started, ms: performance.now() - t0, engine, stopped: control.signal.aborted });
    }
  };

  const runNow = useEffectEvent(async () => {
    if (!start.current) return;
    start.current = false;
    setAwaited(false);
    if (missing) return;
    if (ifQuick && !isQuick(net!, outageList(net!, 1, elements).length)) {
      window.history.replaceState(null, "", `/engineer/lab?${query()}`);
      return;
    }
    await run();
  });
  useEffect(() => {
    if (net) void Promise.resolve().then(() => runNow());
  }, [net]);

  const copyLink = async () => {
    const url = new URL(`/engineer/lab?${query()}&run=1`, window.location.href).href;
    window.history.replaceState(null, "", url);
    try {
      await navigator.clipboard.writeText(url);
      setLinkNote("Link copied");
    } catch {
      setLinkNote("The link is in the address bar");
    }
  };

  const exportExperiment = () => {
    if (!net) return;
    const screened = kind === "n-1" || kind === "n-2" ? screening[kind] : null;
    const reproducibility = (kind === "capacity" ? room?.result : kind === "maximum-loading" ? curve : kind === "load-profile" ? series?.run : (screened ?? base))?.reproducibility;
    // The record of a part names the outages or steps of that part; the experiment lists all of them.
    const options = { ...reproducibility?.options, outages: undefined, buses: undefined, first_step: undefined, steps: undefined };
    const used = series?.profile;
    const name = uploaded ? fileName.replace(/\.(m|raw|json)$/i, "") : caseId;
    download(`openflux-${kind}-${name}.json`, {
      format: "openflux.experiment/v0",
      experiment: EXPERIMENTS[kind].id,
      created_at: runMeta?.started,
      engine: { name: "openflux", version: runMeta?.engine, runtime: "wasm32 (browser)" },
      case: info ? { id: info.id, name: info.name, source: info.source, license: info.license } : { id: caseId, import_notes: importNotes },
      generation: balance ? "set points shared over all generators to cover load and losses (openflux balance)" : "as in the case",
      network_hash: reproducibility?.network_hash,
      parameters:
        kind === "capacity"
          ? { method: "ac", direction: connect, buses: "each in turn", outages: secure ? "each in-service branch, one at a time" : "none", ...(secure && { outage_rating: rating }), solver_options: options }
          : kind === "maximum-loading"
          ? { method: curve?.method, direction: curve?.direction, solver_options: options }
          : kind === "load-profile"
            ? { method, profile: used?.name, profile_status: used?.status, profile_source: used?.source, solver_options: options }
          : screened
            ? { method, outages: kind === "n-2" ? "each pair of in-service branches" : { branches: "each in-service branch, one at a time", generators: "each in-service generator, one at a time", all: "each in-service branch and each in-service generator, one at a time" }[screened.elements], solver_options: options }
            : { method, step, scaling: "all loads (P and Q) and generator P setpoints scaled by the same factor", solver_options: options },
      results:
        kind === "capacity"
          ? { max_considered_mw: room?.result.max_considered_mw, buses: [...(room?.result.buses ?? [])].sort((a, b) => a.max_mw - b.max_mw), outages: room?.result.outages }
          : kind === "maximum-loading"
          ? { summary: curve?.summary, buses: curve?.buses, curve: curve?.curve }
          : kind === "load-profile" && series
            ? { summary: summarizeSeries(series.run.steps), worst_step: [...series.run.steps].sort(byStepSeverity)[0], steps: series.run.steps, branches: series.run.branches, buses: series.run.buses }
          : screened
            ? { base: screened.base, summary: summarize(screened.rows), outages: [...screened.rows].sort(bySeverity) }
            : sweep,
      runtime_ms: runMeta?.ms,
      reproduce: uploaded || (kind === "load-profile" && profile)
        ? "Import the same files in the OpenFlux Simulation lab with the same parameters, or use the openflux command."
        : `Open /engineer/lab?${query()} on an OpenFlux site, or use the openflux command.`,
    });
  };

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

  const focus = useKeptFocus();
  const lastOk = sweep?.filter((r) => r.status === "converged").at(-1);

  return (
    <div className="view" {...focus}>
      <PageHead
        title="Simulation lab"
        lead="Take out every line, find what each bus can still connect, or load a network until it collapses. Every result is a link you can share and a file others can reproduce."
      />
      <div className="toolbar lab-toolbar" data-all={allControls || undefined}>
        <div className="tool-group">
          <label htmlFor="lab-case">Network</label>
          <select id="lab-case" value={caseId} onChange={(e) => chooseCase(e.target.value)} disabled={running} className="case-select">
            {uploaded && <option value={caseId}>{fileName}</option>}
            {cases.map((c) => (
              <option key={c.id} value={c.id}>
                {c.description ?? c.name} · {c.buses} buses{c.id === caseId && isChanged(changes) ? " (changed)" : ""}
              </option>
            ))}
          </select>
          <button onClick={() => fileInput.current?.click()} disabled={running} title="MATPOWER .m, PSS/E .raw, pandapower .json or OpenFlux .json; the file stays in your browser">Import…</button>
          <input
            ref={fileInput}
            type="file"
            accept={NETWORK_FILES}
            hidden
            aria-label="Import a network file"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void onUpload(f);
              e.target.value = "";
            }}
          />
        </div>
        <div className="tool-group">
          <div className="segmented experiments" role="group" aria-label="Experiment">
            {(Object.keys(EXPERIMENTS) as Experiment[]).map((k) => (
              <button
                key={k}
                aria-pressed={kind === k}
                onClick={() => setKind(k)}
                disabled={running || (k === "n-2" && pairs > MAX_PAIRS)}
                title={k === "n-2" && pairs > MAX_PAIRS ? `${fmt(pairs, 0)} pairs are too many for the browser; use openflux screen --pairs` : undefined}
              >
                {EXPERIMENTS[k].label}
              </button>
            ))}
          </div>
        </div>
        <div className="tool-break" />
        {/* On a phone only: the settings that are usually left alone, in words, so that the results start on the first screens. */}
        <div className="tool-group fold-line">
          <button aria-expanded={allControls} onClick={() => setAllControls(!allControls)}>{allControls ? "Fewer settings" : "Settings"}</button>
          {!allControls && <span>{settings}</span>}
        </div>
        {kind === "maximum-loading" ? (
          <div className="tool-group">
            <label>What grows</label>
            <div className="segmented" role="group" aria-label="What grows">
              <button aria-pressed={direction === "load_and_generation"} onClick={() => setDirection("load_and_generation")} disabled={running}>Load and generation</button>
              <button aria-pressed={direction === "load_only"} onClick={() => setDirection("load_only")} disabled={running}>Load only</button>
            </div>
          </div>
        ) : kind === "capacity" ? (
          <>
            <div className="tool-group">
              <label>What is connected</label>
              <div className="segmented" role="group" aria-label="What is connected">
                <button aria-pressed={connect === "generation"} onClick={() => { clearResults(); setConnect("generation"); }} disabled={running}>Generation</button>
                <button aria-pressed={connect === "load"} onClick={() => { clearResults(); setConnect("load"); }} disabled={running}>Load</button>
              </div>
            </div>
            <label className="tool-group" title="The limits must hold after the outage of any line or transformer too, compared with that outage without the addition.">
              <input type="checkbox" checked={secure} disabled={running} onChange={(e) => { clearResults(); setSecure(e.target.checked); }} />
              Also after every outage (N-1)
            </label>
          </>
        ) : kind === "load-profile" ? (
          <div className="tool-group">
            <label htmlFor="lab-profile">Profile</label>
            <select
              id="lab-profile"
              value={profile ? "file" : (country?.country ?? "example")}
              disabled={running}
              style={{ maxWidth: 240 }}
              onChange={(e) => {
                const code = e.target.value;
                if (code === "file") return;
                clearResults();
                setProfile(null);
                setCountry(code === "example" ? null : { country: code, month: country?.month ?? months[0] });
              }}
            >
              <option value="example">Synthetic example year</option>
              <optgroup label="Measured load of a month">
                {COUNTRIES.map((c) => (
                  <option key={c.code} value={c.code}>{countryName(c.code)}</option>
                ))}
              </optgroup>
              {profile && <option value="file">{profile.name}</option>}
            </select>
            {!profile && country && (
              <select
                aria-label="Month of the profile"
                value={country.month}
                disabled={running}
                onChange={(e) => {
                  clearResults();
                  setCountry({ ...country, month: e.target.value });
                }}
              >
                {[...new Set([country.month, ...months])].sort().reverse().map((m) => (
                  <option key={m} value={m}>{monthName(m)}</option>
                ))}
              </select>
            )}
            <button onClick={() => profileInput.current?.click()} disabled={running} title="A CSV file with a line per step; it stays in your browser">Import CSV…</button>
            <button onClick={() => download("openflux-example-year-synthetic.csv", exampleYear().csv, "text/csv")} title="The synthetic year as a CSV file, to see the format">Download example</button>
            <input
              ref={profileInput}
              type="file"
              accept=".csv,.txt,.tsv"
              hidden
              aria-label="Import a load profile"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void onProfile(f);
                e.target.value = "";
              }}
            />
            <label className="tool-group" title="Generators without a column of their own share the change in load, within their limits. Off: they keep their set points and the slack bus supplies the change.">
              <input type="checkbox" checked={follow} disabled={running} onChange={(e) => { clearResults(); setFollow(e.target.checked); }} />
              Generation follows load
            </label>
          </div>
        ) : (
          <div className="tool-group folds">
            <div className="segmented" role="group" aria-label="Method">
              <button aria-pressed={method === "ac"} onClick={() => setMethod("ac")} disabled={running}>AC</button>
              <button aria-pressed={method === "dc"} onClick={() => setMethod("dc")} disabled={running}>DC</button>
            </div>
          </div>
        )}
        {kind === "load-scaling" && (
          <div className="tool-group folds">
            <label htmlFor="step">Step</label>
            <input id="step" type="number" min={0.005} max={0.5} step={0.005} value={step} onChange={(e) => setStep(Math.max(0.005, Number(e.target.value)))} disabled={running} />
          </div>
        )}
        {kind === "n-1" && (
          <div className="tool-group folds" title="What is taken out of service in turn. The other generators take over what a lost one produced, up to their limits.">
            <label htmlFor="elements">Take out</label>
            <select
              id="elements"
              value={elements}
              disabled={running}
              onChange={(e) => {
                clearResults();
                setElements(e.target.value as Elements);
              }}
            >
              {Object.entries(ELEMENTS).map(([k, label]) => (
                <option key={k} value={k}>{label}</option>
              ))}
            </select>
          </div>
        )}
        {(kind === "n-1" || kind === "n-2") && (
          <div className="tool-group folds" title="Loading in percent of the rating. Use a higher value if branches may carry more for a short time after an outage, for example 120.">
            <label htmlFor="overload">Overload above</label>
            <input
              id="overload"
              type="number"
              min={OVERLOAD.min}
              max={OVERLOAD.max}
              step={5}
              value={overload}
              disabled={running}
              style={{ width: 70 }}
              onChange={(e) => setOverload(Number(e.target.value))}
              onBlur={() => setOverload((v) => Math.min(OVERLOAD.max, Math.max(OVERLOAD.min, v || 100)))}
            />
            <span>%</span>
          </div>
        )}
        {(kind === "n-1" || kind === "n-2" || (kind === "capacity" && secure)) && ratings.length > 1 && (
          <div className="tool-group folds" title="The rating that branches have after an outage: B is often what they can carry for a limited time. Before the outage it is A. A branch without the chosen rating keeps a lower one.">
            <label htmlFor="rating">Rating</label>
            <select
              id="rating"
              value={rating}
              disabled={running}
              onChange={(e) => {
                clearResults();
                setRating(e.target.value as Rating);
              }}
            >
              {ratings.map((r) => (
                <option key={r} value={r}>{r === "a" ? "A" : `${r.toUpperCase()} after an outage`}</option>
              ))}
            </select>
          </div>
        )}
        {(kind === "n-1" || kind === "n-2") && (
          <label className="tool-group folds" title="Holds a generator that reaches a reactive limit there, before and after the outage; its bus then no longer keeps its voltage. AC only.">
            <input
              type="checkbox"
              checked={qLimits}
              disabled={running || method !== "ac"}
              onChange={(e) => {
                clearResults();
                setQLimits(e.target.checked);
              }}
            />
            Q limits
          </label>
        )}
        <label className="tool-group folds" title="Raises or lowers every generator in proportion to the room it has left within its limits, until they cover the load and the losses. Costs play no part.">
          <input
            type="checkbox"
            checked={balance}
            disabled={running}
            onChange={(e) => {
              clearResults();
              setBalance(e.target.checked);
            }}
          />
          Balance generation
        </label>
        <div className="tool-group lab-actions">
          {running && kind !== "maximum-loading" ? (
            <button onClick={() => cancel.current?.abort()}>Cancel</button>
          ) : (
            <button className="primary" onClick={() => void run()} disabled={!net || running || tooMuch || (kind === "n-2" && pairs > MAX_PAIRS)} title={tooMuch ? "Too much for a browser on this network; use openflux capacity" : undefined}>Run experiment</button>
          )}
          <button onClick={exportExperiment} disabled={running || !hasResult}>Export</button>
          <button onClick={copyLink} disabled={uploaded || (kind === "load-profile" && !!profile)} title={uploaded || (kind === "load-profile" && profile) ? "This network or profile is only in your browser, so a link cannot contain it" : "A link that opens and runs this experiment"}>Copy link</button>
          <span role="status" style={{ fontSize: "var(--fs-xs)", color: "var(--text-2)" }}>{linkNote}</span>
        </div>
      </div>
      <div className="content lab-content">
        {missing && <MissingNetwork />}
        {error && <div className="notice bad" role="alert">{error}</div>}
        <ImportNotes notes={importNotes} />
        {!uploaded && isChanged(changes) ? (
          <p className="violations-note">
            {besidesOriginal(caseId, changes.set) === "" && !changes.add && !changes.loadScale ? "With the set points of the original IEEE case." : changes.loadScale && !changes.set && !changes.add ? `With ${fmt(100 * changes.loadScale, 0)} % of the load.` : "With the changes made in the Grid workbench."}{" "}
            <Link href={`/engineer/grid?${refQuery({ ...changes, caseId }, "load")}`}>Open in the workbench</Link>{" "}
            <button disabled={running} onClick={() => change({})}>Use the case of the library</button>
          </p>
        ) : null}
        {(kind === "n-1" || kind === "n-2" || kind === "capacity") && noRating.without > 0 && (
          <p className="notice">
            {noRating.without === noRating.of ? "This network has no line ratings, so only voltages are checked and overloads are not found." : `${noRating.without} of ${noRating.of} branches have no rating, so their loading is not checked.`}{" "}
            Give a branch its rating in the Grid workbench or in your file.
          </p>
        )}
        {!balance && (
          <DispatchNotice open net={net}>
            <button
              disabled={running}
              onClick={() => {
                clearResults();
                setBalance(true);
                void run(true);
              }}
            >
              Balance generation and run
            </button>
          </DispatchNotice>
        )}
        <span className="sr-only" role="status">
          {starting ? "Loading the calculation engine" : running ? "Running experiment" : progress && runMeta ? (runMeta.stopped ? `Experiment stopped after ${progress.done} runs.` : `Experiment finished: ${progress.done} of ${progress.total} runs completed.`) : ""}
        </span>
        {(toCome || running || (hasResult && progress && runMeta)) && (
          <div className="run-line">
            {starting ? (
              "Loading the calculation engine…"
            ) : running && progress ? (
              <>
                <div role="progressbar" aria-label="Experiment progress" aria-valuemin={0} aria-valuemax={progress.total} aria-valuenow={progress.done} style={{ flex: 1, height: 4, background: "var(--rule)" }}>
                  <div className="progress-fill" style={{ width: `${(100 * progress.done) / Math.max(1, progress.total)}%`, height: 4, background: "var(--accent)" }} />
                </div>
                <span className="mono">
                  {progress.done}/{progress.total}
                </span>
              </>
            ) : (
              hasResult && progress && runMeta && (
                <span className="mono">
                  {runMeta.stopped ? "stopped · " : ""}
                  {progress.done > 1 ? `${fmt(progress.done, 0)} runs · ` : ""}
                  {(runMeta.ms / 1000).toFixed(2)} s · engine {runMeta.engine} (WASM)
                </span>
              )
            )}
          </div>
        )}
        {toCome && <div className="result-place" />}
        {net && !hasResult && !toCome && !error && !tooMuch && <BeforeRun kind={kind} net={net} elements={elements} step={step} connect={connect} />}
        {(kind === "n-1" || kind === "n-2") && hasResult && (
          <OutageScreening key={`${caseId}|${kind}`} net={net} screened={screening[kind]?.network ?? null} method={screening[kind]?.method ?? method} overload={screening[kind]?.overload ?? overload} rating={screening[kind]?.rating ?? rating} depth={kind === "n-1" ? 1 : 2} elements={kind === "n-1" ? elements : "branches"} base={screening[kind]?.base ?? null} rows={screening[kind]?.rows ?? null} network={ref} balance={balance} qLimits={screening[kind]?.qLimits ?? qLimits} />
        )}
        {kind === "load-profile" && hasResult && <LoadProfile key={caseId} run={series?.run ?? null} request={series?.request ?? null} profile={series?.profile ?? null} />}
        {kind === "capacity" && (
          <>
            {tooMuch && <div className="notice">This network is too large for this in a browser tab. The command does it: <code>openflux capacity case.m --n-1</code></div>}
            {hasResult && <ConnectionCapacity key={`${caseId}|${connect}|${secure}|${rating}`} rating={rating} net={room?.network ?? null} result={room?.result ?? null} network={ref} balance={balance} running={running} />}
          </>
        )}
        {kind === "maximum-loading" && hasResult && <MaximumLoading net={net} result={curve} />}
        {kind === "load-scaling" && hasResult && (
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
              {sweepOption ? <Chart option={sweepOption} height={380} ariaLabel="Minimum voltage and losses versus total load" table={false} /> : null}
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
              ) : null}
            </Figure>
          </div>
        )}
        <div className="lab-more">
          {!uploaded && !isChanged(changes) && ORIGINAL_CASES[caseId] && (
            <p className="violations-note">
              This is the case of the Power Grid Library. Its generator voltages and outputs are not those of the original IEEE case, so results differ from textbooks.{" "}
              <button disabled={running} onClick={() => change({ set: ORIGINAL_CASES[caseId].set })}>Use the original set points</button>
            </p>
          )}
          <p className="violations-note">
            {READING[kind].map(([href, text], i) => (
              <span key={href}>
                {i === 0 ? "Read more: " : ", "}
                <Link href={href}>{text}</Link>
              </span>
            ))}
            .
          </p>
        </div>
      </div>
    </div>
  );
}
