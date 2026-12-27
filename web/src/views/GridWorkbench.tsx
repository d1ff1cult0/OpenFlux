"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Fragment, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type Ref } from "react";
import { select } from "d3-selection";
import { zoom as d3zoom, zoomIdentity, zoomTransform, type ZoomTransform } from "d3-zoom";
import { Announce } from "@/components/Announce";
import { Changes } from "@/components/Changes";
import { Chart } from "@/components/Chart";
import { recordsTable } from "@/components/chartTable";
import { DataTable, fmt } from "@/components/DataTable";
import { powerDigits } from "@/components/format";
import { BeyondLimits } from "@/components/BeyondLimits";
import { Caution } from "@/components/Caution";
import { DiagnosisNotice } from "@/components/DiagnosisNotice";
import { DispatchNotice } from "@/components/DispatchNotice";
import { MissingNetwork } from "@/components/MissingNetwork";
import { ExportMenu } from "@/components/ExportMenu";
import { StandardType } from "@/components/StandardType";
import { useKeptFocus } from "@/components/useKeptFocus";
import { Ends } from "@/components/Ends";
import { ImportNotes } from "@/components/ImportNotes";
import { creditText, finishSvg, svgToPng } from "@/components/chartImage";
import { drawNetwork, LEGEND_HEIGHT, legendSvg, SvgPen, type ColorMode, type DrawFigure, type Scene, type Selection } from "@/components/networkDrawing";
import { addBranch, addBus, addShunt, comparable, fits, isExample, makeSlack, newNetwork, placeNew, removeBus, removeGenerator } from "@/engine/build";
import { addFittingGenerator, addFittingLoad, applyChanges, changesOf, gridQuery, parseGridQuery, scaleLoads, type GridLink } from "@/engine/gridLink";
import { setRating } from "@/engine/lab";
import { current, DEFAULT_CASE, isChanged, keep, kept, LOAD_SCALE, MAX_LINK, refQuery, remember, type NetworkRef } from "@/engine/current";
import { layoutNetwork, type Layout } from "@/engine/layout";
import { balanceGeneration, download, matpowerCase, NETWORK_FILES, psseCase, readNetworkFile, solve, type EngineLocation } from "@/engine/client";
import { latexTables } from "@/engine/latex";
import { MAX_BUSES as STEPS_BUSES } from "@/engine/steps";
import { MAX_BUSES as MATRIX_BUSES } from "@/engine/ybus";
import { branchNames, busNames, endNames, withVoltages } from "@/engine/names";
import { LOAD_MODELS, modelOf, setModel, SHARES, type LoadModel } from "@/engine/loads";
import { applyOriginal, besidesOriginal, ORIGINAL_CASES } from "@/engine/originalCases";
import { packNetwork, packPlaces, placesIn, SHARED, unpackNetwork, unpackPlaces } from "@/engine/sharedNetwork";
import type { BranchResult, BusResult, CaseInfo, NetworkDoc, PowerFlowResult } from "@/engine/types";


/* ───────────── network canvas ───────────── */

/** Networks up to this many buses are shown as a whole after a bus is added. */
const SMALL = 60;

/** Height kept free above the diagram, for the line about the selection. */
const TOP = 60;

/** Up to this many buses, the mouse moves any bus; in a denser diagram only the selected one, so that panning stays easy. */
const LOOSE = 300;

function NetworkCanvas({
  net,
  layout: placed,
  arranged,
  onArrange,
  result,
  baseline,
  colorMode,
  selection,
  onSelect,
  values,
  onSwitch,
  onAddBus,
  onDetails,
  onMove,
  figure,
}: {
  net: NetworkDoc;
  layout: Layout;
  /** Changes when the whole network gets new places, and not when a bus is added. */
  arranged: number;
  onArrange: () => void;
  result: PowerFlowResult | null;
  baseline: PowerFlowResult | null;
  colorMode: ColorMode;
  selection: Selection;
  onSelect: (s: Selection) => void;
  values: boolean;
  /** Takes a branch out of service, or puts it back. */
  onSwitch: (branch: number) => void;
  onAddBus: (next: number) => void;
  /** Shows the values of what is selected; null if a wide screen shows them already. */
  onDetails: (() => void) | null;
  /** Gives a bus another place in the diagram. */
  onMove: (bus: number, to: { x: number; y: number }) => void;
  /** Receives a function that draws what is in view as SVG elements. */
  figure: Ref<DrawFigure>;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [transform, setTransform] = useState<ZoomTransform>(zoomIdentity);
  const [hover, setHover] = useState<string | null>(null);
  /** The bus that is held, from where, and whether it has moved: a click may shake a little. */
  const held = useRef<{ bus: number; pointer: number; x: number; y: number; at: { x: number; y: number }; to: { x: number; y: number } | null } | null>(null);
  const [moving, setMoving] = useState<{ bus: number; to: { x: number; y: number } } | null>(null);
  const layout = useMemo(() => (moving ? new Map(placed).set(moving.bus, moving.to) : placed), [placed, moving]);
  const overlay = useRef<HTMLDivElement>(null);
  /** The last choice made in the diagram itself, which is in view already. */
  const picked = useRef<Selection>(null);
  const zoomRef = useRef<ReturnType<typeof d3zoom<HTMLCanvasElement, unknown>> | null>(null);

  const busRes = useMemo(() => new Map((result?.buses ?? []).map((b) => [b.id, b])), [result]);
  const baseRes = useMemo(() => new Map((baseline?.buses ?? []).map((b) => [b.id, b])), [baseline]);
  const names = useMemo(() => busNames(net), [net]);
  const genBuses = useMemo(() => new Set(net.generators.filter((g) => g.in_service !== false).map((g) => g.bus)), [net]);
  const loadBuses = useMemo(() => new Set(net.loads.filter((l) => l.in_service !== false && l.p_mw > 0).map((l) => l.bus)), [net]);

  // zoom/pan behaviour
  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const z = d3zoom<HTMLCanvasElement, unknown>()
      .scaleExtent([0.05, 40])
      // The usual filter, and not while a bus is held: pointerdown comes before the events that d3 uses.
      .filter((e) => !held.current && (!e.ctrlKey || e.type === "wheel") && !e.button)
      .on("zoom", (e) => setTransform(e.transform));
    zoomRef.current = z;
    select(el).call(z).on("dblclick.zoom", null);
    return () => {
      select(el).on(".zoom", null);
    };
  }, []);

  /** Shows the whole network, between the line about the selection and the legend. */
  const fit = useCallback(() => {
    const el = canvas.current;
    if (!el || !zoomRef.current) return;
    // The layout also has the places of buses that were removed, for Undo.
    const places = net.buses.flatMap((b) => layout.get(b.id) ?? []);
    const xs = places.map((p) => p.x);
    const ys = places.map((p) => p.y);
    if (!xs.length) return;
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const w = el.clientWidth;
    const h = Math.max(el.clientHeight / 2, el.clientHeight - (overlay.current?.offsetHeight ?? 0) - TOP - 10);
    const margin = 16;
    // The number and voltage of a bus are to the right of it; in a large network they show only after zooming in.
    const labels = net.buses.length <= SMALL ? 30 : 0;
    const k = Math.min((w - 2 * margin - labels) / Math.max(x1 - x0, 1), (h - 2 * margin) / Math.max(y1 - y0, 1), 6);
    const t = zoomIdentity.translate((w - labels) / 2 - (k * (x0 + x1)) / 2, TOP + h / 2 - (k * (y0 + y1)) / 2).scale(k);
    select(el).call(zoomRef.current.transform, t);
  }, [layout, net]);
  const fitted = useRef<number | null>(null);
  useEffect(() => {
    // A small network that someone draws stays in view as a whole; in a large one the view stays where it is.
    if (fitted.current !== arranged || net.buses.length <= SMALL) fit();
    fitted.current = arranged;
    // Not after other edits, or when a bus is moved.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [net.buses.length, arranged]);

  // A bus or branch chosen in a table or list: move the diagram if it is out of view.
  useEffect(() => {
    const el = canvas.current;
    if (!el || !zoomRef.current || !selection || selection === picked.current) return;
    const branch = selection.type === "branch" ? net.branches[selection.index] : null;
    const ends = (branch ? [branch.from, branch.to] : selection.type === "bus" ? [selection.id] : []).flatMap((id) => layout.get(id) ?? []);
    if (!ends.length) return;
    const x = ends.reduce((sum, p) => sum + p.x, 0) / ends.length;
    const y = ends.reduce((sum, p) => sum + p.y, 0) / ends.length;
    const now = zoomTransform(el);
    const [sx, sy] = now.apply([x, y]);
    if (sx > 20 && sy > 20 && sx < el.clientWidth - 20 && sy < el.clientHeight - 20 - (overlay.current?.offsetHeight ?? 0)) return;
    select(el).call(zoomRef.current.translateTo, x, y);
    // Only the choice counts: panning away from it afterwards is up to the user.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selection]);

  const scene = useMemo<Scene>(
    () => ({ net, layout, result, busRes, baseRes, colorMode, selection, transform, genBuses, loadBuses, values }),
    [net, layout, result, baseRes, busRes, colorMode, selection, transform, genBuses, loadBuses, values],
  );
  useImperativeHandle(figure, () => () => {
    const el = canvas.current!;
    const pen = new SvgPen();
    drawNetwork(pen, { ...scene, selection: null }, el.clientWidth, el.clientHeight);
    return { width: el.clientWidth, height: el.clientHeight + LEGEND_HEIGHT, drawing: pen.toString() + legendSvg(colorMode, el.clientHeight) };
  }, [scene, colorMode]);

  const draw = useCallback(() => {
    const el = canvas.current;
    if (!el) return;
    const dpr = window.devicePixelRatio || 1;
    const w = el.clientWidth;
    const h = el.clientHeight;
    if (el.width !== w * dpr || el.height !== h * dpr) {
      el.width = w * dpr;
      el.height = h * dpr;
    }
    const ctx = el.getContext("2d")!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    drawNetwork(ctx, scene, w, h);
  }, [scene]);

  useEffect(() => {
    draw();
    const ro = new ResizeObserver(draw);
    if (canvas.current) ro.observe(canvas.current);
    return () => ro.disconnect();
  }, [draw]);

  const pick = useCallback(
    (cx: number, cy: number): Selection => {
      const { x: tx, y: ty, k } = transform;
      const x = (cx - tx) / k;
      const y = (cy - ty) / k;
      let best: Selection = null;
      let bestD = (8 / k) ** 2;
      for (const b of net.buses) {
        const p = layout.get(b.id);
        if (!p) continue;
        const d = (p.x - x) ** 2 + (p.y - y) ** 2;
        if (d < bestD) {
          bestD = d;
          best = { type: "bus", id: b.id };
        }
      }
      if (best) return best;
      bestD = (5 / k) ** 2;
      net.branches.forEach((br, i) => {
        const a = layout.get(br.from);
        const c = layout.get(br.to);
        if (!a || !c) return;
        const dx = c.x - a.x;
        const dy = c.y - a.y;
        const len = dx * dx + dy * dy || 1;
        const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / len));
        const d = (a.x + t * dx - x) ** 2 + (a.y + t * dy - y) ** 2;
        if (d < bestD) {
          bestD = d;
          best = { type: "branch", index: i };
        }
      });
      return best;
    },
    [net, layout, transform],
  );

  /** The bus that a drag from here moves. A finger has to select it first, so that it can pan and zoom anywhere. */
  const holds = (cx: number, cy: number, touch: boolean): number | null => {
    const near = pick(cx, cy);
    if (near?.type === "bus" && !touch && net.buses.length <= LOOSE) return near.id;
    const p = selection?.type === "bus" && layout.get(selection.id);
    if (!p) return null;
    const [x, y] = transform.apply([p.x, p.y]);
    return Math.hypot(x - cx, y - cy) < (touch ? 24 : 8) ? selection.id : null;
  };
  const release = (keep: boolean) => {
    const h = held.current;
    held.current = null;
    setMoving(null);
    if (keep && h?.to) onMove(h.bus, h.to);
  };

  const describe = (s: Selection): string | null => {
    if (!s) return null;
    if (s.type === "bus") {
      const r = busRes.get(s.id);
      return `Bus ${s.id}${names.has(s.id) ? ` ${names.get(s.id)}` : ""}${r ? ` · ${r.vm_pu.toFixed(4)} pu ∠ ${r.va_deg.toFixed(2)}°` : ""}`;
    }
    const b = net.branches[s.index];
    const r = result?.branches?.[s.index];
    const ends = endNames(names, b.from, b.to);
    return `Branch ${s.index + 1} (${b.from}–${b.to})${ends ? ` ${ends}` : ""}${b.in_service === false ? " · out of service" : r ? ` · ${fmt(r.p_from_mw, 2)} MW${r.loading_percent != null ? ` · ${fmt(r.loading_percent, 0)}%` : ""}` : ""}`;
  };

  const chosen = describe(selection);

  /** What the mouse does in the diagram; the tables choose buses and branches. */
  const onKey = (e: React.KeyboardEvent<HTMLCanvasElement>) => {
    const z = zoomRef.current;
    if (!z || e.ctrlKey || e.metaKey || e.altKey) return;
    const el = select(e.currentTarget);
    const way = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    const bus = selection?.type === "bus" ? layout.get(selection.id) : undefined;
    if (way && e.shiftKey) {
      if (bus && selection?.type === "bus") onMove(selection.id, { x: bus.x + (way[0] * 10) / transform.k, y: bus.y + (way[1] * 10) / transform.k });
    } else if (way) el.call(z.translateBy, (-way[0] * 50) / transform.k, (-way[1] * 50) / transform.k);
    else if (e.key === "+" || e.key === "=") el.call(z.scaleBy, 1.25);
    else if (e.key === "-") el.call(z.scaleBy, 0.8);
    else if (e.key === "0") fit();
    else return;
    e.preventDefault();
  };

  return (
    <>
      <canvas
        ref={canvas}
        role="application"
        tabIndex={0}
        aria-label={`Network diagram with ${net.buses.length} buses and ${net.branches.length} branches`}
        aria-describedby="diagram-keys"
        onKeyDown={onKey}
        style={{ cursor: moving ? "grabbing" : hover ? "pointer" : "grab" }}
        onPointerDown={(e) => {
          if (e.button || !e.isPrimary) return;
          const rect = e.currentTarget.getBoundingClientRect();
          const bus = holds(e.clientX - rect.left, e.clientY - rect.top, e.pointerType === "touch");
          if (bus === null) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          held.current = { bus, pointer: e.pointerId, x: e.clientX, y: e.clientY, at: layout.get(bus)!, to: null };
        }}
        onPointerMove={(e) => {
          const h = held.current;
          if (h?.pointer !== e.pointerId) return;
          const [dx, dy] = [e.clientX - h.x, e.clientY - h.y];
          if (!h.to && Math.hypot(dx, dy) < 4) return;
          h.to = { x: h.at.x + dx / transform.k, y: h.at.y + dy / transform.k };
          setMoving({ bus: h.bus, to: h.to });
        }}
        onPointerUp={(e) => held.current?.pointer === e.pointerId && release(true)}
        onPointerCancel={(e) => held.current?.pointer === e.pointerId && release(false)}
        onClick={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          picked.current = pick(e.clientX - rect.left, e.clientY - rect.top);
          onSelect(picked.current);
        }}
        onMouseMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          setHover(describe(pick(e.clientX - rect.left, e.clientY - rect.top)));
        }}
        onMouseLeave={() => setHover(null)}
      />
      <div className="canvas-top">
        {chosen && selection && (
          <div className="canvas-note">
            <span className="mono">{chosen}</span>
            {selection.type === "branch" && <SwitchButton out={net.branches[selection.index].in_service === false} onClick={() => onSwitch(selection.index)} />}
            {selection.type === "bus" && <button className="add-bus" onClick={() => onAddBus(selection.id)} title="A new bus with a line from this one">Add connected bus</button>}
            <a className={onDetails ? "btn" : "btn details"} href="#inspector-views" onClick={onDetails ?? undefined}>Details</a>
          </div>
        )}
        {hover && hover !== chosen && <div className="canvas-note mono">{hover}</div>}
      </div>
      <div className="canvas-overlay" ref={overlay}>
        <Legend mode={colorMode} />
        <div className="canvas-help">
          <span className="with-mouse">Scroll to zoom · drag to pan, or to move a bus · click to select</span>
          <span className="with-finger">Pinch to zoom · tap to select</span>
          <span className="with-keys" id="diagram-keys">
            Arrow keys move the view, + and − zoom, 0 shows all, Shift and an arrow moves the chosen bus. Choose one in the Buses or Branches tab, which has every value.
          </span>
          <button className="ghost" onClick={fit}>fit</button>
          <button className="ghost" onClick={onArrange} title="Give all buses a new place, for example after adding some">arrange</button>
        </div>
      </div>
    </>
  );
}

function SwitchButton({ out, onClick }: { out: boolean; onClick: () => void }) {
  return <button onClick={onClick}>{out ? "Put back in service" : "Take out of service"}</button>;
}

function Legend({ mode }: { mode: ColorMode }) {
  const grad =
    mode === "voltage"
      ? "linear-gradient(90deg, rgb(179,38,30), rgb(150,150,142), rgb(13,94,166))"
      : "linear-gradient(90deg, rgb(179,38,30), rgb(150,150,142), rgb(13,94,166))";
  return (
    <div style={{ display: "flex", gap: 14, flexWrap: "wrap", alignItems: "center" }}>
      {mode === "kind" ? (
        <span>
          <Sw c="#1b1d1f" sq /> slack <Sw c="#0d5ea6" sq /> generator <Sw c="#d9853b" /> load <Sw c="#a9a9a1" /> other
        </span>
      ) : (
        <span className="legend-scale">
          <span className="mono">{mode === "voltage" ? "0.94" : "−0.03"}</span>
          <span className="bar" style={{ background: grad }} />
          <span className="mono">{mode === "voltage" ? "1.06 pu" : "+0.03 pu ΔV"}</span>
        </span>
      )}
      <span>
        loading <Ln c="#a9a9a1" /> &lt;70% <Ln c="#c9a227" /> 70–90 <Ln c="#d9772b" /> 90–100 <Ln c="#b3261e" w={3} /> &gt;100% <Ln c="#b9b9b2" dash /> out
      </span>
    </div>
  );
}
const Sw = ({ c, sq }: { c: string; sq?: boolean }) => (
  <span style={{ display: "inline-block", width: 8, height: 8, background: c, borderRadius: sq ? 0 : "50%", margin: "0 3px 0 6px", verticalAlign: "middle" }} />
);
const Ln = ({ c, w = 2, dash }: { c: string; w?: number; dash?: boolean }) => (
  <span style={{ display: "inline-block", width: 14, height: 0, borderTop: `${w}px ${dash ? "dashed" : "solid"} ${c}`, margin: "0 3px 0 6px", verticalAlign: "middle" }} />
);

/* ───────────── inspector ───────────── */

/** Changes which buses and branches there are; `f` returns what is selected afterwards. */
type Build = (f: (n: NetworkDoc) => Selection) => void;

type InspectorTab = "inspect" | "buses" | "branches" | "run";
const INSPECTOR_TABS: readonly (readonly [InspectorTab, string])[] = [
  ["inspect", "Selection"],
  ["buses", "Buses"],
  ["branches", "Branches"],
  ["run", "Solver"],
];

/** A number, or empty for no limit. */
function LimitField({ value, onCommit, label, unit }: { value: number | null; onCommit: (v: number | null) => void; label: string; unit: string }) {
  const [draft, setDraft] = useState<string | null>(null);
  const text = draft ?? (value === null ? "" : String(+value.toFixed(6)));
  const commit = () => {
    const v = text.trim() === "" ? null : Number(text);
    setDraft(null);
    if (v !== value && (v === null || Number.isFinite(v))) onCommit(v);
  };
  return (
    <>
      <dt>
        {label}
        <span style={{ color: "var(--text-3)" }}> {unit}</span>
      </dt>
      <dd>
        <input
          type="number"
          value={text}
          placeholder="no limit"
          aria-label={label}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => e.key === "Enter" && commit()}
        />
      </dd>
    </>
  );
}

function NumField({ value, onCommit, step = 1, label, unit }: { value: number; onCommit: (v: number) => void; step?: number; label: string; unit?: string }) {
  const [draft, setDraft] = useState<string | null>(null);
  // The b of a cable can be less than a millionth.
  const text = draft ?? String(+(Math.abs(value) < 1e-3 && Math.abs(value) > 1e-12 ? value.toPrecision(4) : value.toFixed(6)));
  const commit = () => {
    const v = Number(text);
    setDraft(null);
    // What is shown is rounded: leaving the field without typing must not change the value.
    if (draft !== null && Number.isFinite(v) && v !== value) onCommit(v);
  };
  return (
    <>
      <dt>
        {label}
        {unit && <span style={{ color: "var(--text-3)" }}> {unit}</span>}
      </dt>
      <dd>
        <input
          type="number"
          step={step}
          value={text}
          aria-label={label}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => e.key === "Enter" && commit()}
        />
      </dd>
    </>
  );
}

function TextField({ value, onCommit, label }: { value: string; onCommit: (v: string) => void; label: string }) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    setDraft(null);
    if (draft !== null && draft.trim() !== value) onCommit(draft.trim());
  };
  return (
    <>
      <dt>{label}</dt>
      <dd>
        <input
          type="text"
          value={draft ?? value}
          maxLength={60}
          aria-label={label}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => e.key === "Enter" && commit()}
        />
      </dd>
    </>
  );
}

function Prop({ k, v, cls }: { k: string; v: React.ReactNode; cls?: string }) {
  return (
    <>
      <dt>{k}</dt>
      <dd className={cls} style={cls === "bad" ? { color: "var(--bad)" } : undefined}>
        {v}
      </dd>
    </>
  );
}

function BusInspector({ net, id, result, baseline, edit, build, onAddBus, onSelect }: { net: NetworkDoc; id: number; result: PowerFlowResult | null; baseline: PowerFlowResult | null; edit: (f: (n: NetworkDoc) => void) => void; build: Build; onAddBus: (id: number) => void; onSelect: (s: Selection) => void }) {
  const [other, setOther] = useState("");
  const at = net.buses.findIndex((b) => b.id === id);
  const bus = net.buses[at];
  if (!bus) return null;
  const shunts = net.shunts.map((s, i) => ({ s, i })).filter(({ s }) => s.bus === id);
  const connect = net.buses.some((b) => b.id !== id && String(b.id) === other) ? Number(other) : null;
  const r = result?.buses?.find((b) => b.id === id);
  const base = baseline?.buses?.find((b) => b.id === id);
  const loads = net.loads.map((l, i) => ({ l, i })).filter(({ l }) => l.bus === id);
  const gens = net.generators.map((g, i) => ({ g, i })).filter(({ g }) => g.bus === id);
  const genRes = result?.generators ?? [];
  const examples = net.branches.flatMap((b, i) => ((b.from === id || b.to === id) && isExample(b) ? [{ b, i }] : []));
  const lowHigh = r && ((bus.vm_min_pu != null && r.vm_pu < bus.vm_min_pu) || (bus.vm_max_pu != null && r.vm_pu > bus.vm_max_pu));
  return (
    <>
      <section>
        <h3>Bus {bus.id}{bus.name ? ` · ${bus.name}` : ""}</h3>
        <dl className="props">
          {gens.length > 0 && (bus.kind === "pv" || bus.kind === "pq") ? (
            <>
              <dt>
                <label htmlFor="bus-kind">Voltage control</label>
              </dt>
              <dd title="Wind and solar plants often run at a fixed power factor and do not hold the voltage of their bus.">
                <select id="bus-kind" value={bus.kind} onChange={(e) => edit((n) => void (n.buses[at].kind = e.target.value as "pq" | "pv"))}>
                  <option value="pv">held by generator (PV)</option>
                  <option value="pq">not held, fixed Q (PQ)</option>
                </select>
              </dd>
            </>
          ) : (
            <Prop k="Type" v={bus.kind.toUpperCase()} />
          )}
          {r && (
            <>
              <Prop k="Voltage" v={`${r.vm_pu.toFixed(5)} pu`} cls={lowHigh ? "bad" : undefined} />
              <Prop k="Angle" v={`${r.va_deg.toFixed(3)}°`} />
              <Prop k="P injection" v={`${fmt(r.p_injection_mw, 2)} MW`} />
              <Prop k="Q injection" v={`${fmt(r.q_injection_mvar, 2)} MVAr`} />
              {base && <Prop k="ΔV vs baseline" v={`${(r.vm_pu - base.vm_pu >= 0 ? "+" : "") + (r.vm_pu - base.vm_pu).toFixed(5)} pu`} />}
            </>
          )}
        </dl>
      </section>
      {loads.map(({ l, i }) => (
        <section key={`l${i}`}>
          <h3>Load {i + 1}</h3>
          <dl className="props">
            <NumField label="P" unit="MW" value={l.p_mw} onCommit={(v) => edit((n) => void (n.loads[i].p_mw = v))} />
            <NumField label="Q" unit="MVAr" value={l.q_mvar ?? 0} onCommit={(v) => edit((n) => void (n.loads[i].q_mvar = v))} />
            <dt>
              <label htmlFor={`load-model-${i}`}>Model</label>
            </dt>
            <dd>
              <select id={`load-model-${i}`} value={modelOf(l)} onChange={(e) => edit((n) => setModel(n.loads[i], e.target.value as LoadModel))}>
                {Object.entries(LOAD_MODELS).map(([value, name]) => (
                  <option key={value} value={value}>
                    {name}
                  </option>
                ))}
              </select>
            </dd>
            {modelOf(l) === "mixed" && (
              <>
                {SHARES.map(({ of, impedance, current }) => (
                  <Fragment key={of}>
                    <NumField label={`${of}: impedance`} unit="%" value={l[impedance] ?? 0} onCommit={(v) => edit((n) => void (n.loads[i][impedance] = v))} />
                    <NumField label={`${of}: current`} unit="%" value={l[current] ?? 0} onCommit={(v) => edit((n) => void (n.loads[i][current] = v))} />
                    <Prop k={`${of}: power`} v={`${fmt(100 - (l[impedance] ?? 0) - (l[current] ?? 0), 1)} %`} />
                  </Fragment>
                ))}
              </>
            )}
            <dt>In service</dt>
            <dd>
              <input type="checkbox" aria-label={`Load ${i + 1} in service`} checked={l.in_service !== false} onChange={(e) => edit((n) => void (n.loads[i].in_service = e.target.checked))} />
            </dd>
          </dl>
          <button aria-label={`Remove load ${i + 1}`} onClick={() => edit((n) => void n.loads.splice(i, 1))}>Remove</button>
        </section>
      ))}
      {gens.map(({ g, i }) => {
        const gr = genRes.find((x) => x.index === i + 1);
        return (
          <section key={`g${i}`}>
            <h3>Generator {i + 1}</h3>
            <dl className="props">
              <NumField label="P setpoint" unit="MW" value={g.p_mw ?? 0} onCommit={(v) => edit((n) => void (n.generators[i].p_mw = v))} />
              {bus.kind === "pq" ? (
                <NumField label="Q setpoint" unit="MVAr" value={g.q_mvar ?? 0} onCommit={(v) => edit((n) => void (n.generators[i].q_mvar = v))} />
              ) : (
                <NumField label="V setpoint" unit="pu" step={0.005} value={g.vm_setpoint_pu ?? 1} onCommit={(v) => edit((n) => void (n.generators[i].vm_setpoint_pu = v))} />
              )}
              {([["Lowest Q", "MVAr", "q_min_mvar"], ["Highest Q", "MVAr", "q_max_mvar"], ["Highest P", "MW", "p_max_mw"]] as const).map(([label, unit, field]) => (
                <LimitField key={field} label={label} unit={unit} value={g[field] ?? null} onCommit={(v) => edit((n) => void (n.generators[i][field] = v))} />
              ))}
              <dt>In service</dt>
              <dd>
                <input type="checkbox" aria-label={`Generator ${i + 1} in service`} checked={g.in_service !== false} onChange={(e) => edit((n) => void (n.generators[i].in_service = e.target.checked))} />
              </dd>
              {gr && (
                <>
                  <Prop k="P output" v={`${fmt(gr.p_mw, 2)} MW`} />
                  <Prop k="Q output" v={`${fmt(gr.q_mvar, 2)} MVAr`} cls={(g.q_max_mvar != null && gr.q_mvar > g.q_max_mvar + 1e-4) || (g.q_min_mvar != null && gr.q_mvar < g.q_min_mvar - 1e-4) ? "bad" : undefined} />
                </>
              )}
            </dl>
            {(bus.kind !== "slack" || gens.length > 1) && (
              <button aria-label={`Remove generator ${i + 1}`} onClick={() => edit((n) => removeGenerator(n, i))}>Remove</button>
            )}
          </section>
        );
      })}
      {shunts.map(({ s, i }) => (
        <section key={`s${i}`}>
          <h3>Shunt {i + 1}</h3>
          <dl className="props">
            <NumField label="Reactive power at 1 pu" unit="MVAr" value={s.b_mvar ?? 0} onCommit={(v) => edit((n) => void (n.shunts[i].b_mvar = v))} />
          </dl>
          <button aria-label={`Remove shunt ${i + 1}`} onClick={() => edit((n) => void n.shunts.splice(i, 1))}>Remove</button>
        </section>
      ))}
      <section className="build">
        <h3>Build</h3>
        <div>
          <button className="add-bus-here" onClick={() => onAddBus(id)}>Add connected bus</button>
          <button onClick={() => edit((n) => addFittingLoad(n, id))}>Add load</button>
          <button onClick={() => edit((n) => addFittingGenerator(n, id))}>Add generator</button>
          <button onClick={() => edit((n) => addShunt(n, id))} title="A capacitor, or a reactor with a negative value">Add shunt</button>
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (connect === null) return;
            build((n) => {
              addBranch(n, id, connect);
              return { type: "branch", index: n.branches.length - 1 };
            });
          }}
        >
          <label>
            Line to bus <input type="number" min={1} value={other} onChange={(e) => setOther(e.target.value)} />
          </label>
          <button disabled={connect === null}>Connect</button>
        </form>
        {examples.length > 0 && (
          <div>
            <span>Still with example values:</span>
            {examples.map(({ b, i }) => (
              <button key={i} onClick={() => onSelect({ type: "branch", index: i })} title="Fill in a standard line, cable or transformer">
                Branch {b.from}–{b.to}
              </button>
            ))}
          </div>
        )}
        <div>
          {bus.kind !== "slack" && gens.length > 0 && (
            <button onClick={() => edit((n) => makeSlack(n, id))} title="The generator here then covers what the others leave, instead of the one that does now">Make slack bus</button>
          )}
          {bus.kind !== "slack" && (
            <button
              onClick={() =>
                build((n) => {
                  removeBus(n, id);
                  return null;
                })
              }
              title="Removes the bus and everything connected to it"
            >
              Remove bus
            </button>
          )}
        </div>
      </section>
      <section>
        <h3>Data of the bus</h3>
        <dl className="props">
          <TextField label="Name" value={bus.name ?? ""} onCommit={(v) => edit((n) => void (v ? (n.buses[at].name = v) : delete n.buses[at].name))} />
          <NumField label="Base voltage" unit="kV" value={bus.base_kv} onCommit={(v) => v > 0 && edit((n) => void (n.buses[at].base_kv = v))} />
          <NumField label="Lowest voltage" unit="pu" step={0.01} value={bus.vm_min_pu ?? 0} onCommit={(v) => edit((n) => void (n.buses[at].vm_min_pu = v > 0 ? v : null))} />
          <NumField label="Highest voltage" unit="pu" step={0.01} value={bus.vm_max_pu ?? 0} onCommit={(v) => edit((n) => void (n.buses[at].vm_max_pu = v > 0 ? v : null))} />
        </dl>
      </section>
    </>
  );
}

function BranchInspector({ net, index, result, baseline, edit, build }: { net: NetworkDoc; index: number; result: PowerFlowResult | null; baseline: PowerFlowResult | null; edit: (f: (n: NetworkDoc) => void) => void; build: Build }) {
  const b = net.branches[index];
  if (!b) return null;
  const r = result?.branches?.[index];
  const before = baseline !== result ? baseline?.branches?.[index]?.loading_percent : null;
  const ends = endNames(busNames({ buses: net.buses.filter((x) => x.id === b.from || x.id === b.to) }), b.from, b.to);
  return (
    <section>
      <h3>
        Branch {index + 1} · {b.kind === "transformer" ? "transformer" : "line"} {b.from} → {b.to}
      </h3>
      {ends && <p style={{ margin: "0 0 6px", color: "var(--text-2)" }}>{ends}</p>}
      <StandardType key={`${index} ${b.from} ${b.to}`} net={net} branch={b} edit={(f) => edit((n) => f(n.branches[index]))} />
      <dl className="props">
        <dt>In service</dt>
        <dd>
          <input type="checkbox" aria-label={`Branch ${index + 1} in service`} checked={b.in_service !== false} onChange={(e) => edit((n) => void (n.branches[index].in_service = e.target.checked))} />
        </dd>
        <NumField label="R" unit="pu" step={0.001} value={b.r_pu} onCommit={(v) => edit((n) => void (n.branches[index].r_pu = v))} />
        <NumField label="X" unit="pu" step={0.001} value={b.x_pu} onCommit={(v) => edit((n) => void (n.branches[index].x_pu = v))} />
        <NumField label="B" unit="pu" step={0.001} value={b.b_pu ?? 0} onCommit={(v) => edit((n) => void (n.branches[index].b_pu = v))} />
        {b.kind === "transformer" && <NumField label="Tap ratio" step={0.005} value={b.tap_ratio ?? 1} onCommit={(v) => v > 0 && edit((n) => void (n.branches[index].tap_ratio = v))} />}
        {(b.kind === "transformer" || !!b.phase_shift_deg) && <NumField label="Phase shift" unit="°" value={b.phase_shift_deg ?? 0} onCommit={(v) => edit((n) => void (n.branches[index].phase_shift_deg = v))} />}
        <NumField label="Rating A" unit="MVA" value={b.rate_a_mva ?? 0} onCommit={(v) => edit((n) => setRating(n.branches[index], v > 0 ? v : null))} />
        {b.rate_b_mva != null && b.rate_b_mva !== b.rate_a_mva && <NumField label="Rating B" unit="MVA" value={b.rate_b_mva} onCommit={(v) => edit((n) => void (n.branches[index].rate_b_mva = v > 0 ? v : null))} />}
        {b.rate_c_mva != null && b.rate_c_mva !== b.rate_a_mva && <NumField label="Rating C" unit="MVA" value={b.rate_c_mva} onCommit={(v) => edit((n) => void (n.branches[index].rate_c_mva = v > 0 ? v : null))} />}
        {r && (
          <>
            <Prop k="P from → to" v={`${fmt(r.p_from_mw, 2)} MW`} />
            <Prop k="Q from" v={`${fmt(r.q_from_mvar, 2)} MVAr`} />
            <Prop k="Losses" v={`${fmt(r.p_loss_mw, 3)} MW`} />
            <Prop k="Loading" v={!r.in_service ? "out of service" : r.loading_percent == null ? "no rating" : `${fmt(r.loading_percent, 1)} %`} cls={(r.loading_percent ?? 0) > 100 ? "bad" : undefined} />
            {before != null && Math.abs(before - (r.loading_percent ?? 0)) >= 0.05 && <Prop k="Loading in the baseline" v={`${fmt(before, 1)} %`} />}
          </>
        )}
      </dl>
      <p style={{ margin: "8px 0", color: "var(--text-2)" }}>
        Values in ohm or from a datasheet? The <Link href="/engineer/per-unit">per-unit calculator</Link> converts them.
      </p>
      <button
        aria-label={`Remove branch ${index + 1}`}
        onClick={() =>
          build((n) => {
            n.branches.splice(index, 1);
            return null;
          })
        }
      >
        Remove
      </button>
    </section>
  );
}

/* ───────────── main view ───────────── */

/** Rows listed in the inspector; the filter reaches the others, and the CSV file has them all. */
const ROWS = 500;

const clone = (n: NetworkDoc): NetworkDoc => structuredClone(n);

/** Edits that can be undone. */
const UNDO = 50;

/** What `caseId` is for a network that the tab keeps (engine/current.ts). */
const KEPT = "kept:network";
/** What `caseId` is for a network that was made here, or came in a link. */
const OWN = "own:network";

/** The network with what was changed since it was opened. */
interface Work {
  net: NetworkDoc | null;
  /** The states before each edit, oldest first. */
  past: NetworkDoc[];
  edits: number;
}

/** On a phone the messages are below the diagram, out of sight of somebody who has just chosen a file. */
const intoView = (message: HTMLElement | null) => message?.scrollIntoView({ block: "nearest" });

export function GridWorkbenchView({ lesson }: { lesson?: { href: string; title: string } }) {
  // Not from the server: for the Back button it has the address before edits changed it.
  const address = useSearchParams();
  const [link] = useState(() => parseGridQuery((name) => address.get(name) ?? undefined));
  const { caseId: initialCase, from, balance } = link;
  const [cases, setCases] = useState<CaseInfo[]>([]);
  /** Goes up when the network has to be read from the address again. */
  const [visit, setVisit] = useState(0);
  const [caseId, setCaseId] = useState(from ? KEPT : (initialCase ?? DEFAULT_CASE));
  const [original, setOriginal] = useState<NetworkDoc | null>(null);
  /** The network that `original` and `net` belong to: `caseId` changes before its network is there. */
  const [loaded, setLoaded] = useState<string | null>(null);
  const [{ net, past, edits }, setWork] = useState<Work>({ net: null, past: [], edits: 0 });
  /** It was opened with the set points of the original IEEE case, which are the first of the edits. */
  const [textbook, setTextbook] = useState(false);
  /** The changes that somebody made here. */
  const ownEdits = edits - (textbook ? 1 : 0);
  const [layout, setLayout] = useState<Layout>(new Map());
  const [arranged, setArranged] = useState(0);
  /** Who gave the buses their places: the program, what was opened, or someone who moved a bus or pressed "arrange". */
  const [placing, setPlacing] = useState<"program" | "opened" | "moved" | "arranged">("program");
  const [solved, setResult] = useState<PowerFlowResult | null>(null);
  const [compared, setBaseline] = useState<PowerFlowResult | null>(null);
  // Not those of a network with other buses or branches, whose positions mean something else.
  const result = useMemo(() => (solved && net && fits(solved, net) ? solved : null), [solved, net]);
  const baseline = useMemo(() => (compared && net && comparable(compared, net) ? compared : null), [compared, net]);
  const [allControls, setAllControls] = useState(false);
  const [method, setMethod] = useState<"ac" | "dc">(link.method ?? "ac");
  const [qLimits, setQLimits] = useState(!!link.qLimits);
  const [colorMode, setColorMode] = useState<ColorMode>("voltage");
  const [values, setValues] = useState(true);
  const drawFigure = useRef<DrawFigure>(null);
  const [chosen, setSelection] = useState<Selection>(null);
  // Undo can take away what was chosen.
  const selection = chosen && net && (chosen.type === "bus" ? net.buses.some((b) => b.id === chosen.id) : chosen.index < net.branches.length) ? chosen : null;
  const [tab, setTab] = useState<InspectorTab>("inspect");
  const [solveInfo, setSolveInfo] = useState<{ ms: number; where: EngineLocation } | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** The address names a network that this tab does not have. */
  const [missing, setMissing] = useState(false);
  /** The network in the link that was opened cannot be read. */
  const [damaged, setDamaged] = useState(false);
  const [importNotes, setImportNotes] = useState<string[]>([]);
  const [linkNote, setLinkNote] = useState("");
  const [solvedFor, setSolvedFor] = useState<{ net: NetworkDoc; method: string } | null>(null);
  const [loadScale, setLoadScale] = useState(1);
  /** What is typed in the box for the load, until it loses the focus. */
  const [loadText, setLoadText] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const header = useRef<HTMLElement>(null);
  /** How high the results at the top of the inspector were; the next network keeps that place free until it is solved. */
  const [headerHeight, setHeaderHeight] = useState(0);

  useEffect(() => {
    fetch("/cases/index.json")
      .then((r) => r.json())
      .then((d) => setCases(d.cases))
      .catch((e) => setError(`case index: ${e.message}`));
  }, []);

  const arranging = useRef<AbortController | null>(null);
  useEffect(() => () => arranging.current?.abort(), []);

  /** Gives every bus of `n` a place, or the one in `places`. */
  const arrange = useCallback((n: NetworkDoc, places?: Layout | null) => {
    arranging.current?.abort();
    const stop = (arranging.current = new AbortController());
    const show = (l: Layout) => {
      setLayout(l);
      setArranged((k) => k + 1);
    };
    const positions = places && n.buses.every((b) => places.has(b.id)) ? places : layoutNetwork(n, stop.signal);
    if (positions instanceof Promise) {
      setLayout(new Map());
      void positions.then((l) => !stop.signal.aborted && show(l));
    } else show(positions);
  }, []);

  /** Shows the network `id`, or `edited` with `doc` as what Reset goes back to; `at` is where the buses are drawn. */
  const loadNetwork = useCallback((id: string, doc: NetworkDoc, edited?: NetworkDoc, at?: Layout | null, asPublished = false) => {
    setLoaded(id);
    setTextbook(asPublished);
    setOriginal(doc);
    setWork({ net: clone(edited ?? doc), past: [], edits: edited ? 1 : 0 });
    arrange(edited ?? doc, at);
    setPlacing(at ? "opened" : "program");
    setSelection(null);
    setBaseline(null);
    setResult(null);
    setSolvedFor(null);
    setLoadScale(1);
    setImportNotes([]);
    setLinkNote("");
    setError(null);
  }, [arrange, setSelection]);

  const router = useRouter();
  /** The link asks for the set points of the original case: the network starts with them. */
  const besides = balance ? null : besidesOriginal(initialCase, link.set);
  const published = besides !== null;
  // The other changes of a link are made once the case itself is solved, so that it is the baseline.
  const [later] = useState<GridLink>(besides !== null ? { ...link, set: besides || undefined } : link);
  const pending = useRef<GridLink | null>(later.outages || isChanged(later) ? later : null);
  /** The edits that a kept network came with. */
  const openedEdits = useRef(0);
  /** Without a network in the address, the one that was open last in this tab. */
  const resume = useRef(!from && !initialCase);
  /** The workbench opened its usual network by itself, and nothing was done with it yet: other tools need not follow. */
  const unasked = useRef(false);
  useEffect(() => {
    const { hash } = window.location;
    if (hash.startsWith(SHARED) && !caseId.includes(":")) {
      resume.current = false;
      let stale = false;
      unpackNetwork(hash)
        // The engine reads it like a file, which checks it.
        .then((text) => readNetworkFile(new File([text!], "network.json")))
        .then(({ network }) => {
          if (stale) return;
          setCaseId(OWN);
          loadNetwork(OWN, network, undefined, unpackPlaces(placesIn(hash), network));
        })
        .catch(() => {
          if (stale) return;
          setDamaged(true);
          window.history.replaceState(null, "", window.location.pathname);
          setVisit((k) => k + 1);
        });
      return () => {
        stale = true;
      };
    }
    if (resume.current) {
      const last = current();
      if (last) {
        router.replace(`/engineer/grid?${refQuery(last, "load")}${last.at ? `#at=${last.at}` : ""}`);
        return;
      }
      resume.current = false;
      unasked.current = true;
    }
    if (caseId === KEPT) {
      Promise.resolve()
        .then(() => kept(from!))
        .catch(() => null)
        .then((k) => {
          if (k) {
            openedEdits.current = k.original ? 1 : 0;
            loadNetwork(KEPT, k.original ?? k.network, k.original && k.network, unpackPlaces(k.places, k.network));
            setImportNotes(k.notes);
            return;
          }
          pending.current = null;
          window.history.replaceState(null, "", window.location.pathname);
          setMissing(true);
          setCaseId(DEFAULT_CASE);
        });
      return;
    }
    if (caseId.includes(":")) return;
    // A slow answer for a case that is no longer selected must not replace the network.
    const stale = new AbortController();
    fetch(`/cases/${encodeURIComponent(caseId)}.json`, { signal: stale.signal })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`no case named ${caseId} in the library`))))
      .then(async (doc: NetworkDoc) => {
        // A link from the Simulation lab may ask for the network that was screened there.
        const balanced = balance && caseId === initialCase ? await balanceGeneration(doc).catch(() => undefined) : undefined;
        // The case that opens by itself has the voltages of textbooks, also when it is chosen in the list.
        const asPublished = caseId === initialCase ? published : caseId === DEFAULT_CASE;
        const start = asPublished ? clone(doc) : balanced;
        if (asPublished) applyOriginal(start!, caseId);
        if (!stale.signal.aborted) loadNetwork(caseId, doc, start, unpackPlaces(placesIn(hash), doc), asPublished);
      })
      .catch((e) => {
        if (!stale.signal.aborted) setError(`case ${caseId}: ${e.message}`);
      });
    return () => stale.abort();
  }, [caseId, loadNetwork, initialCase, balance, published, from, router, visit]);

  /** Effective network = edited network with load scaling applied. */
  const effective = useMemo(() => {
    if (!net) return null;
    if (loadScale === 1) return net;
    const n = clone(net);
    scaleLoads(n, loadScale);
    return n;
  }, [net, loadScale]);

  // Solve whenever the effective network or method changes (debounced).
  useEffect(() => {
    if (!effective) return;
    let cancelled = false;
    const t = setTimeout(() => {
      solve({ network: effective, method, options: { enforce_q_limits: method === "ac" && qLimits } }, { library: !loaded!.includes(":") })
        .then(({ result, ms, where }) => {
          if (cancelled) return;
          setResult(result);
          setSolveInfo({ ms, where });
          setError(null);
          setBaseline((b) => (b && comparable(b, effective) ? b : result.status === "converged" ? result : null));
        })
        .catch((e) => !cancelled && setError(e.message))
        .finally(() => !cancelled && setSolvedFor({ net: effective, method }));
    }, 60);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [effective, method, qLimits, loaded]);

  const edit = useCallback((f: (n: NetworkDoc) => void) => {
    setWork((w) => {
      if (!w.net) return w;
      const next = clone(w.net);
      f(next);
      return { net: next, past: [...w.past.slice(1 - UNDO), w.net], edits: w.edits + 1 };
    });
    setLinkNote("");
  }, []);

  const build: Build = (f) => {
    if (!net) return;
    const next = clone(net);
    const select = f(next);
    edit((n) => Object.assign(n, next));
    setLayout(placeNew(layout, next));
    setSelection(select);
  };

  const onMove = (bus: number, to: { x: number; y: number }) => {
    setLayout(new Map(layout).set(bus, to));
    setPlacing("moved");
    setLinkNote("");
  };

  const onAddBus = (next: number) => build((n) => ({ type: "bus", id: addBus(n, next) }));

  const undo = useCallback(() => {
    if (!past.length) return;
    setWork({ net: past.at(-1)!, past: past.slice(0, -1), edits: edits - 1 });
    // The baseline may be from set points that this takes back.
    if (ownEdits === 1 && loadScale === 1) setBaseline(null);
    setLinkNote("");
  }, [past, edits, ownEdits, loadScale]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const field = e.target instanceof HTMLElement && e.target.closest("input:not([type=checkbox]):not([type=range]), textarea, [contenteditable]");
      if (field || e.shiftKey || !(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== "z") return;
      e.preventDefault();
      undo();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [undo]);

  /** Other set points to start from: what follows is compared with them. */
  const startFrom = (f: (n: NetworkDoc) => void) => {
    edit(f);
    setBaseline(null);
  };

  const onSwitch = (branch: number) => edit((n) => void (n.branches[branch].in_service = n.branches[branch].in_service === false));

  useEffect(() => {
    if (!result || !net || !pending.current) return;
    const { outages = [], add, set, loadScale: scale } = pending.current;
    pending.current = null;
    if (scale) setLoadScale(scale);
    if (!outages.length && !add && !set) return;
    const changed = clone(net);
    for (const k of outages) if (changed.branches[k - 1]) changed.branches[k - 1].in_service = false;
    const unfit = applyChanges(changed, { add, set });
    edit((n) => Object.assign(n, changed));
    if (unfit) setLinkNote(`${unfit} change(s) of this link do not fit this network`);
    const branch = outages[0] ?? Number(/^b(\d+)/.exec(set ?? "")?.[1]);
    if (changed.branches[branch - 1]) setSelection({ type: "branch", index: branch - 1 });
  }, [result, net, edit]);

  /** The id under which the tab keeps this network, once it does. */
  const keptAs = useRef<string | null>(null);
  /** This network as a reference that other tools and the address can use; null if it is too large to keep. */
  const reference = useCallback((): NetworkRef | null => {
    if (!original || !net) return null;
    const changes = loaded!.includes(":") ? null : changesOf(original, net);
    const places = packPlaces(layout, net);
    if (changes) {
      const own = (placing === "opened" || placing === "moved") && places && places.length < MAX_LINK;
      return { caseId: loaded!, ...changes, loadScale, at: own ? places : undefined };
    }
    if (loaded === KEPT && (placing === "program" || placing === "opened") && !past.length && edits === openedEdits.current) return { from, loadScale };
    try {
      keptAs.current = keep({ network: net, notes: importNotes, original: edits ? original : undefined, places }, keptAs.current ?? undefined);
      return { from: keptAs.current, loadScale };
    } catch {
      return null;
    }
  }, [original, net, loaded, loadScale, importNotes, edits, past, from, layout, placing]);

  // The address follows what is shown, so that Back and other tools find it again.
  const followed = useRef(false);
  /**
   * Saves the last change, if that still has to happen, and puts it in the address. An address that
   * changes during a navigation stops it, so a click does this before a link is followed.
   */
  const unsaved = useRef<((inAddress: boolean) => void) | null>(null);
  useEffect(() => {
    const save = () => unsaved.current?.(true);
    document.addEventListener("click", save, true);
    return () => {
      document.removeEventListener("click", save, true);
      unsaved.current?.(false);
    };
  }, []);
  useEffect(() => {
    if (!net || loaded !== caseId || pending.current) return;
    // An address that was opened stays as it is until something changes.
    const follow = followed.current || loaded.startsWith("upload:") || loaded === OWN;
    followed.current = true;
    unsaved.current = (inAddress) => {
      clearTimeout(t);
      unsaved.current = null;
      const ref = reference();
      if (!ref) return;
      if (ref.caseId !== DEFAULT_CASE || isChanged({ ...ref, set: undefined }) || besidesOriginal(DEFAULT_CASE, ref.set) !== "" || ref.at) unasked.current = false;
      if (!unasked.current) remember(ref);
      if (follow && inAddress) {
        const lesson = new URLSearchParams(window.location.search).get("lesson");
        window.history.replaceState(null, "", `/engineer/grid?${gridQuery({ ...ref, method, qLimits })}${lesson ? `&lesson=${lesson}` : ""}${ref.at ? `#at=${ref.at}` : ""}`);
      }
    };
    const t = setTimeout(() => unsaved.current?.(true), 250);
    return () => clearTimeout(t);
  }, [net, loaded, caseId, reference, method, qLimits]);

  const copyLink = async () => {
    const ref = reference();
    const link = (address: string) => new URL(address, window.location.href).href;
    let url: string;
    if (ref?.caseId) {
      url = link(`/engineer/grid?${gridQuery({ ...ref, method, qLimits })}${ref.at ? `#at=${ref.at}` : ""}`);
      window.history.replaceState(null, "", url);
    } else {
      const packed = await packNetwork(effective!, packPlaces(layout, effective!)).catch(() => null);
      if (!packed) {
        setLinkNote("Too large for a link; use Export");
        return;
      }
      const settings = [method === "dc" && "method=dc", qLimits && "qlimits=1"].filter(Boolean).join("&");
      url = link(`/engineer/grid${settings && `?${settings}`}#${packed}`);
    }
    try {
      await navigator.clipboard.writeText(url);
      setLinkNote(ref?.caseId ? "Link copied" : "Link copied, with the network in it");
    } catch {
      setLinkNote(ref?.caseId ? "The link is in the address bar" : "Copying is blocked; use Export");
    }
  };

  const showMatrix = async (page: "y-bus" | "ptdf-lodf" | "newton-raphson") => {
    const packed = await packNetwork(effective!).catch(() => null);
    if (packed) router.push(`/engineer/${page}#${packed}`);
  };

  /** The outage screening of the Simulation lab, on the network as it is now. */
  const screen = () => {
    const ref = reference();
    if (!ref) {
      setError("This network is too large to hand over; export it and use Import in the Simulation lab.");
      return;
    }
    remember(ref);
    router.push(`/engineer/lab?${refQuery(ref, "scale")}&experiment=n-1&method=${method}${method === "ac" && qLimits ? "&qlimits=1" : ""}&run=1`);
  };

  /** Before another network: this one keeps its place in the tab, and the address no longer names it. */
  const leave = () => {
    if (resume.current) {
      // The last network of this tab is still on its way. The new address stops that, and the default
      // case, which the list already shows, has to load as well.
      resume.current = false;
      setVisit((k) => k + 1);
    }
    keptAs.current = null;
    pending.current = null;
    setMissing(false);
    setDamaged(false);
    window.history.replaceState(null, "", window.location.pathname);
  };

  // A shared link that is opened where the workbench already is changes only the end of the address.
  useEffect(() => {
    const onHash = () => {
      if (!window.location.hash.startsWith(SHARED)) return;
      keptAs.current = null;
      pending.current = null;
      setMissing(false);
      setDamaged(false);
      setCaseId(DEFAULT_CASE);
      setVisit((k) => k + 1);
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  const startNew = () => {
    leave();
    setCaseId(OWN);
    loadNetwork(OWN, newNetwork());
    setSelection({ type: "bus", id: 2 });
    setTab("inspect");
  };

  const onUpload = async (file: File) => {
    try {
      const { network, notes, layout: drawn } = await readNetworkFile(file);
      leave();
      setCaseId(`upload:${file.name}`);
      loadNetwork(`upload:${file.name}`, network, undefined, drawn);
      setImportNotes(notes);
    } catch (e) {
      setError(`import ${file.name}: ${(e as Error).message}`);
    }
  };

  const onBalance = async () => {
    if (!effective) return;
    try {
      const balanced = await balanceGeneration(effective);
      startFrom((n) => n.generators.forEach((g, i) => (g.p_mw = balanced.generators[i].p_mw)));
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const busy = !!effective && (solvedFor?.net !== effective || solvedFor?.method !== method);
  const failed = !busy && method === "ac" && !!result && result.status !== "converged";
  /** The power flow to find the reason for, if it has no solution. */
  const unsolved = useMemo(() => (failed && effective ? { network: effective, method: "ac" as const, options: { enforce_q_limits: qLimits } } : null), [failed, effective, qLimits]);
  const s = result?.summary;
  const changed = (ownEdits > 0 || loadScale !== 1) && !!baseline && result !== baseline;
  const was = changed ? baseline.summary : null;
  useEffect(() => {
    if (!result || busy || !header.current) return;
    const el = header.current;
    const size = new ResizeObserver(() => setHeaderHeight(el.offsetHeight));
    size.observe(el);
    return () => size.disconnect();
  }, [busy, result]);
  /** Another network is there and not solved yet: what is said about it comes together with its results, in one step. */
  const between = busy && !solvedFor && headerHeight > 0;
  /** The network that is shown: after a choice in the list, the last one until the new one is there. */
  const shown = loaded ?? caseId;
  const info = cases.find((c) => c.id === shown);
  const overloaded = (result?.branches ?? []).filter((b) => (b.loading_percent ?? 0) > (net?.branches[b.index - 1]?.max_loading_percent ?? 100));
  const limits = useMemo(() => new Map(net?.buses.map((b) => [b.id, b])), [net]);
  const vViol = useMemo(
    () =>
      (result?.buses ?? []).filter((b) => {
        const bus = limits.get(b.id);
        return bus && b.kind !== "isolated" && ((bus.vm_min_pu != null && b.vm_pu < bus.vm_min_pu - 1e-9) || (bus.vm_max_pu != null && b.vm_pu > bus.vm_max_pu + 1e-9));
      }),
    [result, limits],
  );
  const violated = useMemo(() => new Set(vViol), [vViol]);
  /** The buses with the lowest and the highest voltage. */
  const extremes = useMemo(() => {
    const live = (result?.buses ?? []).filter((b) => b.kind !== "isolated");
    const pick = (better: (a: BusResult, b: BusResult) => boolean) => live.reduce<BusResult | null>((m, b) => (!m || better(b, m) ? b : m), null);
    return [pick((a, b) => a.vm_pu < b.vm_pu), pick((a, b) => a.vm_pu > b.vm_pu)];
  }, [result]);
  const names = useMemo(() => busNames(net), [net]);
  const branches = useMemo(() => branchNames(net), [net]);

  const exportExperiment = () => {
    if (!net || !result) return;
    download(`${net.name ?? "network"}-experiment.json`, {
      format: "openflux.experiment/v0",
      created_at: new Date().toISOString(),
      description: `Power flow on ${net.name ?? shown} with ${edits} edit(s), load scale ${loadScale}`,
      case: info ? { id: info.id, source: info.source, license: info.license } : { id: shown, import_notes: importNotes },
      request: { network: effective, method },
      result,
    });
  };

  const source = info ? `${info.name}, ${info.source} (${info.license})${edits || loadScale !== 1 ? ", changed" : ""}` : undefined;
  const saveDiagram = async (format: "svg" | "png") => {
    const figure = drawFigure.current?.();
    if (!figure || !net) return;
    const { svg, height } = finishSvg(`<svg>${figure.drawing}</svg>`, figure.width, figure.height, `Network diagram of ${net.name || "a network"}`, creditText(source));
    const name = `${net.name || "network"}-diagram`;
    if (format === "svg") download(`${name}.svg`, svg, "image/svg+xml");
    else download(`${name}.png`, await svgToPng(svg, figure.width, height), "image/png");
  };
  // Other programs start from the voltages in the file, so the solved ones go in if there are any.
  const solvedNetwork = effective && !busy && method === "ac" && result?.status === "converged" ? withVoltages(effective, result.buses ?? []) : effective;
  const exportMatpower = async () => {
    if (!solvedNetwork) return;
    const changes = [textbook && "set points of the original IEEE case", ownEdits > 0 && `${ownEdits} edit(s)`, loadScale !== 1 && `loads scaled to ${(loadScale * 100).toFixed(0)}%`].filter(Boolean);
    const comment = [info && `Source: ${info.source}`, info && `Licence: ${info.license}`, changes.length > 0 && `Changed in OpenFlux: ${changes.join(", ")}`, ...importNotes.map((n) => `Import: ${n}`)];
    try {
      const { name, text } = await matpowerCase(solvedNetwork, comment.filter(Boolean).join("\n"));
      download(`${name}.m`, text, "text/plain");
    } catch (e) {
      setError(`export: ${(e as Error).message}`);
    }
  };
  const exportPsse = async () => {
    if (!solvedNetwork) return;
    try {
      const { text } = await psseCase(solvedNetwork, info ? `${info.source}, ${info.license}` : "");
      download(`${solvedNetwork.name || "network"}.raw`, text, "text/plain");
    } catch (e) {
      setError(`export: ${(e as Error).message}`);
    }
  };

  const convOption = useMemo(
    () =>
      result?.convergence && {
        grid: { left: 52, right: 10, top: 10, bottom: 26 },
        tooltip: { trigger: "axis" },
        xAxis: { type: "category", data: result.convergence.mismatch_history_pu.map((_, i) => i), name: "iteration", nameLocation: "middle", nameGap: 20 },
        yAxis: { type: "log", name: "‖F‖∞ pu", axisLabel: { formatter: (v: number) => v.toExponential(0) } },
        series: [
          { type: "line", symbol: "circle", symbolSize: 5, data: result.convergence.mismatch_history_pu, color: "#0d5ea6",
            markLine: { symbol: "none", silent: true, label: { formatter: "tolerance", position: "insideEndTop", fontSize: 10 }, lineStyle: { color: "#2d7a4a", type: "dashed" }, data: [{ yAxis: result.convergence.tolerance_pu }] } },
        ],
      },
    [result],
  );

  /** For a screen reader: what the last change led to. */
  const outcome = !result
    ? ""
    : s && result.status === "converged"
      ? `${net?.name || "Network"} solved. Load ${fmt(s.load_mw, powerDigits(s.load_mw))} MW, losses ${fmt(s.branch_losses_mw, powerDigits(s.load_mw) + 1)} MW${method === "ac" && extremes[0] ? `, lowest voltage ${fmt(s.vm_min_pu, 3)} at bus ${extremes[0].id}` : ""}, ${overloaded.length} overloaded${vViol.length ? `, ${vViol.length} voltages outside their limits` : ""}.`
      : ""; // The notice about it is an alert.
  const focus = useKeptFocus();

  return (
    <div className="workbench-page" {...focus}>
      <Announce>{outcome}</Announce>
      <Announce>{selection ? `${selection.type === "bus" ? `Bus ${selection.id}` : `Branch ${selection.index + 1}`} selected.` : ""}</Announce>
      <h1 className="sr-only">Grid workbench: online load flow calculator</h1>
      {lesson && (
        <p className="lesson-return">
          Opened from the lesson <Link href={lesson.href}>{lesson.title}</Link>. Changes here stay in the workbench.
        </p>
      )}
      <div className="toolbar workbench-toolbar" data-all={allControls || undefined} style={{ borderTop: 0, gap: 12 }}>
        <div className="tool-group">
          <label htmlFor="case">Network</label>
          <select
            id="case"
            value={caseId}
            className="case-select"
            onChange={(e) => {
              leave();
              followed.current = true;
              unasked.current = false;
              setCaseId(e.target.value);
            }}
          >
            {caseId.startsWith("upload:") && <option value={caseId}>{caseId.slice(7)} (imported)</option>}
            {(caseId === KEPT || caseId === OWN) && <option value={caseId}>{net?.name ?? "Network"}</option>}
            {cases.map((c) => (
              <option key={c.id} value={c.id}>
                {c.description ?? c.name} · {c.buses} buses
              </option>
            ))}
          </select>
          <button onClick={startNew} title="Start a network of your own, from two buses with a line">
            New
          </button>
          <button onClick={() => fileInput.current?.click()} title="Import a MATPOWER .m case, a PSS/E .raw file, a pandapower .json net, a file in the IEEE Common Data Format or an OpenFlux .json file. Files stay in your browser.">
            Import…
          </button>
          <input ref={fileInput} type="file" accept={NETWORK_FILES} hidden aria-label="Import a network file"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void onUpload(f);
              e.target.value = "";
            }}
          />
          {/* On a phone only: the diagram should not start below two screens of controls. */}
          <button className="all-controls" aria-expanded={allControls} onClick={() => setAllControls(!allControls)}>
            {allControls ? "Fewer controls" : "More controls"}
          </button>
        </div>
        <div className="sep" />
        <div className="tool-group folds">
          <label>Method</label>
          <div className="segmented" role="group" aria-label="Power-flow method">
            <button aria-pressed={method === "ac"} onClick={() => setMethod("ac")}>AC</button>
            <button aria-pressed={method === "dc"} onClick={() => setMethod("dc")}>DC</button>
          </div>
          <label style={{ display: "inline-flex", alignItems: "center", gap: 4 }} title="Enforce generator reactive limits: a generator that reaches a limit is held there and its bus switches from PV to PQ (MATPOWER ENFORCE_Q_LIMS). AC only.">
            <input type="checkbox" checked={qLimits} disabled={method !== "ac"} onChange={(e) => setQLimits(e.target.checked)} /> Q limits
          </label>
        </div>
        <div className="tool-group folds">
          <label>Colour</label>
          <div className="segmented" role="group" aria-label="Bus colouring">
            <button aria-pressed={colorMode === "voltage"} onClick={() => setColorMode("voltage")}>Voltage</button>
            <button aria-pressed={colorMode === "delta"} onClick={() => setColorMode("delta")} title="Voltage change against the baseline">ΔV</button>
            <button aria-pressed={colorMode === "kind"} onClick={() => setColorMode("kind")}>Type</button>
          </div>
          <label style={{ display: "inline-flex", alignItems: "center", gap: 4 }} title="Active power, loading and voltage in the diagram, wherever there is room; zoom in for more">
            <input type="checkbox" checked={values} onChange={(e) => setValues(e.target.checked)} /> Values
          </label>
        </div>
        <div className="tool-group">
          <label htmlFor="scale">Load</label>
          <input id="scale" type="range" min={LOAD_SCALE.min} max={LOAD_SCALE.max} step={0.01} value={loadScale} onChange={(e) => {
            setLoadScale(Number(e.target.value));
            setLinkNote("");
          }} className="load-slider" />
          <input type="number" className="load-percent mono" aria-label="Load in percent" min={Math.round(100 * LOAD_SCALE.min)} max={Math.round(100 * LOAD_SCALE.max)} step={1} value={loadText ?? Math.round(100 * loadScale)} onChange={(e) => {
            setLoadText(e.target.value);
            const scale = Number(e.target.value) / 100;
            if (scale >= LOAD_SCALE.min && scale <= LOAD_SCALE.max) {
              setLoadScale(scale);
              setLinkNote("");
            }
          }} onBlur={() => setLoadText(null)} />
          <span>%</span>
        </div>
        <div className="tool-group folds actions">
          <button onClick={screen} disabled={result?.status !== "converged"} title="Take every branch out of service in turn, in the Simulation lab, starting from the network as shown">
            Screen outages
          </button>
          <button onClick={() => result?.status === "converged" && setBaseline(result)} disabled={result?.status !== "converged"} title="Use the current result as the comparison baseline">
            Set baseline
          </button>
          <button onClick={undo} disabled={!past.length} title="Take back the last change (Ctrl+Z)">
            Undo
          </button>
          <button onClick={() => {
              if (!original) return;
              const start = textbook ? clone(original) : undefined;
              if (start) applyOriginal(start, loaded!);
              loadNetwork(loaded!, original, start, layout, textbook);
              setPlacing(placing);
            }} disabled={!ownEdits && loadScale === 1} title="Take back all changes">
            Reset
          </button>
          <button onClick={() => void copyLink()} disabled={!net} title={info ? "A link that opens this case with your changes" : "A link with the network itself in it, if it is not too large. The network is not sent to this website; whoever has the link can open it."}>
            Copy link
          </button>
          <span role="status" style={{ fontSize: "var(--fs-xs)", color: "var(--text-2)" }}>{linkNote}</span>
          <ExportMenu
            items={[
              { label: "Experiment (.json)", detail: "Network, settings and results in one reproducible file", run: exportExperiment, disabled: !result },
              { label: "MATPOWER case (.m)", detail: "The network as shown with its solved voltages, for MATPOWER, pandapower and others", run: () => void exportMatpower(), disabled: !effective },
              { label: "PSS/E file (.raw)", detail: "The network as shown with its solved voltages, version 33", run: () => void exportPsse(), disabled: !effective },
              { label: "OpenFlux network (.json)", detail: "The network as shown, for the openflux command and Python", run: () => effective && download(`${effective.name || "network"}.json`, effective), disabled: !effective },
              {
                label: "Results for LaTeX (.tex)",
                detail: "Tables of the buses and branches; their tabs have CSV files",
                run: () => net && result && download(`${net.name || "network"}-results.tex`, latexTables(net, result, method, source), "text/plain"),
                disabled: busy || result?.status !== "converged",
              },
              { label: "Diagram (.svg)", detail: "What is in view, as a vector drawing for a paper or report", run: () => void saveDiagram("svg"), disabled: !layout.size },
              { label: "Diagram (.png)", detail: "The same as an image, for slides", run: () => void saveDiagram("png"), disabled: !layout.size },
            ]}
          />
        </div>
      </div>
      <div className="workbench">
        <div className="canvas-area" id="diagram">
          {(busy || (loaded !== null && loaded !== caseId && !error)) && <div className="loading-bar" style={{ position: "absolute", top: 0, left: 0, right: 0, zIndex: 2 }} />}
          {net && layout.size > 0 ? (
            <NetworkCanvas figure={drawFigure} net={net} layout={layout} arranged={arranged} onMove={onMove} onArrange={() => { arrange(net); setPlacing("arranged"); }} result={result} baseline={baseline} colorMode={colorMode} values={values} onSwitch={onSwitch} onAddBus={onAddBus} onDetails={tab === "inspect" ? null : () => setTab("inspect")} selection={selection} onSelect={(sel) => { setSelection(sel); if (sel) setTab("inspect"); }} />
          ) : (
            <div className="placeholder" style={{ height: "100%" }}>{net ? `Arranging ${net.buses.length.toLocaleString("en-GB")} buses. The results are already there.` : "Loading network…"}</div>
          )}
        </div>
        <aside className="inspector" aria-label="Inspector">
          <section ref={header} style={{ paddingBottom: 8, boxSizing: "border-box", minHeight: busy && !result ? headerHeight : undefined }}>
            <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
              <strong style={{ fontSize: 15 }}>{info?.description ?? net?.name ?? "–"}</strong>
              {result && (
                <span className="status" style={{ color: result.status === "converged" ? "var(--ok)" : "var(--bad)", marginLeft: "auto" }}>
                  {result.status.replace("_", " ")}
                </span>
              )}
            </div>
            {missing && <MissingNetwork />}
            {damaged && <div className="notice bad" role="alert" style={{ marginTop: 6 }}>The network in this link cannot be read. Part of the link may be missing.</div>}
            {error && <div key={error} ref={intoView} className="notice bad" role="alert" style={{ marginTop: 6, scrollMarginBottom: 16 }}>{error}</div>}
            {/* Dashes until there is a result: never the numbers of the network before. */}
            {(s || !result) && (
              <div className="readings results">
                <div className="reading"><span className="k">Load</span><span className="v">{fmt(s?.load_mw, powerDigits(s?.load_mw))}<small>MW</small></span>{was && <span className="was">was {fmt(was.load_mw, powerDigits(was.load_mw))}</span>}</div>
                <div className="reading"><span className="k">Losses</span><span className="v">{fmt(s?.branch_losses_mw, powerDigits(s?.load_mw) + 1)}<small>MW</small></span>{was && <span className="was">was {fmt(was.branch_losses_mw, powerDigits(was.load_mw) + 1)}</span>}</div>
                <div className="reading"><span className="k">Overloads</span><span className="v" style={{ color: overloaded.length ? "var(--bad)" : undefined }}>{result ? overloaded.length : "–"}</span>{was && <span className="was">was {(baseline?.branches ?? []).filter((b) => (b.loading_percent ?? 0) > 100).length}</span>}</div>
                {method === "ac" && ([["V min", "vm_min_pu", extremes[0]], ["V max", "vm_max_pu", extremes[1]]] as const).map(([label, field, bus]) => (
                  <div key={field} className="reading"><span className="k">{label}</span><span className="v" style={{ color: bus && violated.has(bus) ? "var(--bad)" : undefined }}>{fmt(s?.[field], 3)}<small>{bus ? `bus ${bus.id}` : ""}</small></span>{was && <span className="was">was {fmt(was[field], 3)}</span>}</div>
                ))}
              </div>
            )}
            {(result ? solveInfo && result.convergence : method === "ac") && (
              <div style={{ color: "var(--text-2)", fontSize: 12, marginTop: 4 }} className="mono">
                {result?.convergence && solveInfo ? `${result.convergence.iterations} it · ‖F‖ ${result.convergence.max_mismatch_pu.toExponential(1)} · ${solveInfo.ms.toFixed(1)} ms ${solveInfo.where === "browser" ? "in your browser" : "on the server"}` : "\u00a0"}
              </div>
            )}
            {textbook && <div style={{ fontSize: 12, color: "var(--text-2)", marginTop: 4 }}>With the generator set points of the original IEEE case, as in textbooks</div>}
            {(ownEdits > 0 || loadScale !== 1) && <div style={{ fontSize: 11, color: "var(--warn)", marginTop: 4 }}>Modified: {[ownEdits > 0 && `${ownEdits} edit(s)`, loadScale !== 1 && `loads × ${loadScale.toFixed(2)}`].filter(Boolean).join(", ")}</div>}
            <BeyondLimits net={effective} result={result} onEnforce={method === "ac" && !qLimits ? () => setQLimits(true) : undefined} />
            <ImportNotes notes={importNotes} />
            {result && result.status !== "converged" && result.error && <div className="notice bad" role="alert" style={{ marginTop: 6 }}>{String(result.error.message).replace(/\d+\.\d{4,}/g, (x) => Number(x).toFixed(3))}</div>}
            {unsolved && (
              <DiagnosisNotice
                request={unsolved}
                remedies={{
                  start: ({ start }) => edit((n) => n.buses.forEach((b) => Object.assign(b, start?.find((v) => v.id === b.id)))),
                  balance: () => void onBalance(),
                  ignore_reactive_limits: () => setQLimits(false),
                }}
                onShow={(at) => {
                  setSelection("bus" in at ? { type: "bus", id: at.bus } : { type: "branch", index: at.branch - 1 });
                  setTab("inspect");
                }}
              />
            )}
            {/* The reasons found above say it too. */}
            <DispatchNotice net={unsolved || between ? null : effective} open={!!result && result.status !== "converged"}>
              <button onClick={onBalance} title="Raises or lowers every generator in proportion to the room it has left within its limits, until they cover the load and the losses">Balance generation</button>
            </DispatchNotice>
            {ORIGINAL_CASES[shown] && !edits && !between && (
              <Caution
                plain
                title="Not the textbook case"
                action={
                  <button disabled={!net} onClick={() => startFrom((n) => applyOriginal(n, shown))} title="Generator voltages and outputs as published, to compare with a textbook">
                    Use the original set points
                  </button>
                }
              >
                The generators have the set points of the Power Grid Library (PGLib), not those of the original IEEE case, so the voltages differ from those in a textbook.
              </Caution>
            )}
            {info && !between && (
              <details className="about-network">
                <summary>About this network</summary>
                <p>
                  {net?.name ?? info.name}: {info.source} · {info.license}
                </p>
                {textbook && (
                  <p>
                    PGLib has other generator voltages and outputs: <a href={`/engineer/grid?case=${shown}`}>open it with those</a>.
                  </p>
                )}
                {info.tags.includes("pglib") && <p>PGLib cases are optimal-power-flow benchmarks; the stored dispatch is not an OPF solution, so overloads at base case are expected.</p>}
              </details>
            )}
          </section>
          {/* WAI-ARIA tabs: one tab stop, arrow keys (and Home/End) move between tabs. */}
          <div className="inspector-views" id="inspector-views">
          <div
            className="segmented"
            role="tablist"
            aria-label="Inspector views"
            onKeyDown={(e) => {
              const i = INSPECTOR_TABS.findIndex(([t]) => t === tab);
              const n = INSPECTOR_TABS.length;
              const next =
                e.key === "ArrowRight" ? (i + 1) % n : e.key === "ArrowLeft" ? (i - 1 + n) % n : e.key === "Home" ? 0 : e.key === "End" ? n - 1 : -1;
              if (next < 0) return;
              e.preventDefault();
              const t = INSPECTOR_TABS[next][0];
              setTab(t);
              document.getElementById(`inspector-tab-${t}`)?.focus();
            }}
          >
            {INSPECTOR_TABS.map(([t, label]) => (
              <button
                key={t}
                id={`inspector-tab-${t}`}
                role="tab"
                aria-selected={tab === t}
                aria-controls="inspector-panel"
                tabIndex={tab === t ? 0 : -1}
                onClick={() => setTab(t)}
              >
                {label}
              </button>
            ))}
          </div>
          <a className="to-diagram" href="#diagram">Diagram</a>
          </div>
          <div id="inspector-panel" role="tabpanel" aria-labelledby={`inspector-tab-${tab}`}>
          {tab === "inspect" && net && (
            <>
              {!selection && (
                <section>
                  <p style={{ color: "var(--text-2)", margin: 0 }}>
                    Click a bus or branch in the diagram, or choose one in the Buses or Branches tab, to inspect and edit it. Every change is re-solved immediately by the Rust engine running in your browser.
                    Try taking a heavily loaded branch out of service, or raising the load slider until a voltage leaves its limits. New starts a network of your own.
                  </p>
                  <p style={{ color: "var(--text-2)", margin: "8px 0 0" }}>
                    An exercise in per unit is quicker to type in as a table: <Link href="/engineer/newton-raphson">Load flow, step by step</Link> shows every matrix, and opens it here.
                  </p>
                  <p style={{ color: "var(--text-2)", margin: "8px 0 0" }}>
                    The model and the equations behind the results are explained in the course{" "}
                    <Link href="/learn/power-flow-fundamentals">Power flow fundamentals</Link>.
                  </p>
                  {overloaded.length > 0 && (
                    <>
                      <h3 style={{ marginTop: 12 }}>Overloaded branches</h3>
                      {overloaded.slice(0, 12).map((b) => (
                        <button key={b.index} className="ghost" style={{ display: "block" }} onClick={() => setSelection({ type: "branch", index: b.index - 1 })}>
                          {branches[b.index - 1]}{endNames(names, b.from, b.to) && ` (${endNames(names, b.from, b.to)})`}: <span style={{ color: "var(--bad)" }}>{fmt(b.loading_percent, 0)}%</span>
                        </button>
                      ))}
                    </>
                  )}
                  {vViol.length > 0 && (
                    <>
                      <h3 style={{ marginTop: 12 }}>Voltage violations</h3>
                      {vViol.slice(0, 12).map((b) => (
                        <button key={b.id} className="ghost" style={{ display: "block" }} onClick={() => setSelection({ type: "bus", id: b.id })}>
                          bus {b.id}{names.has(b.id) && ` (${names.get(b.id)})`}: <span style={{ color: "var(--bad)" }}>{b.vm_pu.toFixed(4)} pu</span>
                        </button>
                      ))}
                    </>
                  )}
                </section>
              )}
              {selection?.type === "bus" && <BusInspector key={selection.id} net={net} id={selection.id} result={result} baseline={baseline} edit={edit} build={build} onAddBus={onAddBus} onSelect={setSelection} />}
              {selection?.type === "branch" && <BranchInspector net={net} index={selection.index} result={result} baseline={baseline} edit={edit} build={build} />}
              {changed && result?.status === "converged" && <Changes before={baseline} now={result} onSelect={setSelection} />}
            </>
          )}
          {tab === "buses" && result?.buses && (
            <section>
              <DataTable<BusResult>
                rows={result.buses}
                rowKey={(r) => String(r.id)}
                filterPlaceholder="Filter buses"
                csv={{ file: `${net?.name || "network"}-buses.csv`, table: () => recordsTable((result.buses ?? []).map((b) => (names.size ? { ...b, name: names.get(b.id) ?? null } : b))) }}
                maxHeight={9999}
                maxRows={ROWS}
                selectedKey={selection?.type === "bus" ? String(selection.id) : null}
                onRowClick={(r) => setSelection({ type: "bus", id: r.id })}
                rowLabel={(r) => `Select bus ${r.id}`}
                columns={[
                  { key: "id", label: "Bus", value: (r) => r.id, align: "r" },
                  ...(names.size ? [{ key: "name", label: "Name", value: (r: BusResult) => names.get(r.id) ?? null }] : []),
                  { key: "kind", label: "Type", value: (r) => r.kind },
                  { key: "vm", label: "V pu", value: (r) => r.vm_pu, align: "r", format: (v) => (v as number).toFixed(4), className: (r) => (violated.has(r) ? "bad" : undefined) },
                  { key: "va", label: "θ °", value: (r) => r.va_deg, align: "r", format: (v) => (v as number).toFixed(2) },
                  { key: "p", label: "P MW", value: (r) => r.p_injection_mw, align: "r", format: (v) => fmt(v as number, powerDigits(result.summary?.load_mw) + 1) },
                ]}
              />
            </section>
          )}
          {tab === "branches" && result?.branches && (
            <section>
              {selection?.type === "branch" && net?.branches[selection.index] && (
                <p className="row-actions">
                  Branch {selection.index + 1} ({net.branches[selection.index].from}–{net.branches[selection.index].to}) <SwitchButton out={net.branches[selection.index].in_service === false} onClick={() => onSwitch(selection.index)} />
                </p>
              )}
              <DataTable<BranchResult>
                rows={result.branches}
                rowKey={(r) => String(r.index)}
                filterPlaceholder="Filter branches"
                csv={{ file: `${net?.name || "network"}-branches.csv`, table: () => recordsTable((result.branches ?? []).map((b) => (names.size ? { ...b, from_name: names.get(b.from) ?? null, to_name: names.get(b.to) ?? null } : b))) }}
                initialSort={{ key: "load", dir: "desc" }}
                maxHeight={9999}
                maxRows={ROWS}
                selectedKey={selection?.type === "branch" ? String(selection.index + 1) : null}
                onRowClick={(r) => setSelection({ type: "branch", index: r.index - 1 })}
                rowLabel={(r) => `Select branch ${r.index} (${r.from}–${r.to})`}
                columns={[
                  { key: "idx", label: "#", value: (r) => r.index, align: "r" },
                  { key: "ft", label: "From–to", value: (r) => [`${r.from}–${r.to}`, endNames(names, r.from, r.to)].filter(Boolean).join(" "), format: (_, r) => <Ends short={`${r.from}–${r.to}`} names={endNames(names, r.from, r.to)} /> },
                  { key: "p", label: "P MW", value: (r) => r.p_from_mw, align: "r", format: (v) => fmt(v as number, powerDigits(result.summary?.load_mw) + 1) },
                  { key: "load", label: "Load %", value: (r) => r.loading_percent, align: "r", format: (v) => fmt(v as number | null, 0), className: (r) => ((r.loading_percent ?? 0) > 100 ? "bad" : (r.loading_percent ?? 0) > 90 ? "warn" : undefined) },
                ]}
              />
            </section>
          )}
          {tab === "run" && (
            <section>
              <h3>Convergence</h3>
              {convOption ? <Chart option={convOption} height={180} ariaLabel="Newton–Raphson mismatch per iteration" /> : <p style={{ color: "var(--text-3)" }}>DC power flow is a single linear solve.</p>}
              <p style={{ fontSize: 13, color: "var(--text-2)" }}>
                {convOption ? (
                  <>
                    Why the mismatch falls this fast: <Link href="/learn/power-flow-fundamentals/power-flow#newton-raphson">Newton-Raphson</Link> in the power-flow lesson.
                  </>
                ) : (
                  <>
                    What is left out: <Link href="/learn/power-flow-fundamentals/power-flow#the-dc-approximation">the DC approximation</Link> in the power-flow lesson.
                  </>
                )}
              </p>
              {effective && effective.buses.length <= MATRIX_BUSES && (
                <p>
                  <button onClick={() => void showMatrix("y-bus")} title="The bus admittance matrix, and what every element is made of">Admittance matrix</button>{" "}
                  <button onClick={() => void showMatrix("ptdf-lodf")} title="How transfers and outages divide over the lines, from the linear power flow">PTDF and LODF</button>
                  {effective.buses.length <= STEPS_BUSES && (
                    <>
                      {" "}
                      <button onClick={() => void showMatrix("newton-raphson")} title="Every mismatch, Jacobian and correction, from a flat start">Every step</button>
                    </>
                  )}
                </p>
              )}
              <h3 style={{ marginTop: 12 }}>Reproducibility record</h3>
              <pre className="mono" style={{ fontSize: 11, whiteSpace: "pre-wrap", margin: 0, color: "var(--text-2)" }}>{JSON.stringify(result?.reproducibility ?? {}, null, 1)}</pre>
              {(result?.notices?.length ?? 0) > 0 && (
                <>
                  <h3 style={{ marginTop: 12 }}>Notices ({result!.notices!.length})</h3>
                  <ul style={{ paddingLeft: 16, margin: 0, fontSize: 12, color: "var(--text-2)" }}>
                    {result!.notices!.slice(0, 30).map((n, i) => <li key={i}>{n.message}</li>)}
                  </ul>
                </>
              )}
              {(result?.validation?.length ?? 0) > 0 && (
                <>
                  <h3 style={{ marginTop: 12 }}>Model warnings</h3>
                  <ul style={{ paddingLeft: 16, margin: 0, fontSize: 12, color: "var(--text-2)" }}>
                    {result!.validation!.slice(0, 30).map((n, i) => <li key={i}>{n.message}</li>)}
                  </ul>
                </>
              )}
            </section>
          )}
          </div>
        </aside>
      </div>
    </div>
  );
}
